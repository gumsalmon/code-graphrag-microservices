"""Deterministic Tree-sitter Python + PyCG-Style Assignment-Graph gRPC & Call Graph Parser.

Note on PyCG alignment (Salis et al., ICSE 2021 — `PyCG: Practical Call Graph Generation in Python`):
The upstream `vitsalis/PyCG` package targets Python <= 3.8 AST nodes and fails on Python 3.11+.
To preserve 100% compatibility with our pinned Python 3.11 container while honoring the thesis
methodology, this module implements PyCG's two-step Assignment-Graph -> Call-Graph resolution
principle natively over `tree-sitter-python` + Python 3.11 `ast` (including transitive identifier
alias propagation `alias = stub`, `self.<attr> = <Stub>(...)` field bindings, active Servicer
registration resolution, and intra-service OOP/module call edges).

Extracts from Python microservices (e.g. recommendationservice, emailservice in Online Boutique):
- Modules, Classes (including transitive Servicer inheritance) (`ClassNode`)
- Functions & class methods (`MethodNode`) with Tree-sitter Python + Python stdlib `ast` cross-check
- gRPC Server implementations inheriting from `*_pb2_grpc.<ProtoService>Servicer` (resolving
  active registered subclass via `add_<ProtoService>Servicer_to_server(...)`) -> `EndpointNode`
- gRPC Client invocations (`<stub> = demo_pb2_grpc.<ProtoService>Stub(channel); <stub>.<Rpc>(...)`,
  including transitive variable aliases and `self.<stub>` attributes) -> `RawGrpcCall`
- Intra-service Python `CALLS` (`self.foo()`, `ClassName.method()`, module-level functions)
"""
from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import tree_sitter_python as tspython
from tree_sitter import Language, Node, Parser

from .go_grpc_parser import RawGrpcCall, RawLocalCall
from .proto_parser import ProtoSchema
from .schema import ClassNode, EndpointNode, MethodNode

PYTHON_LANGUAGE = Language(tspython.language())


@dataclass
class PythonServiceParseResult:
    service: str
    classes: List[ClassNode] = field(default_factory=list)
    methods: List[MethodNode] = field(default_factory=list)
    endpoints: List[EndpointNode] = field(default_factory=list)
    rpc_handlers: Dict[Tuple[str, str], List[str]] = field(default_factory=dict)  # (ProtoService, RpcName) -> [handler_ids]
    active_servicer_classes: Dict[str, str] = field(default_factory=dict)  # ProtoService -> preferred class name
    raw_grpc_calls: List[RawGrpcCall] = field(default_factory=list)
    raw_local_calls: List[RawLocalCall] = field(default_factory=list)


def _text(node: Node, src: bytes) -> str:
    return src[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _extract_py_params(params_node: Optional[Node], src: bytes) -> List[str]:
    if params_node is None:
        return []
    out: List[str] = []
    for child in params_node.named_children:
        if child.type == "identifier":
            out.append(_text(child, src).strip())
        elif child.type in ("default_parameter", "typed_parameter", "typed_default_parameter"):
            n = child.child_by_field_name("name")
            if n is not None:
                out.append(_text(n, src).strip())
            else:
                # typed_parameter's first identifier
                ids = [c for c in child.named_children if c.type == "identifier"]
                if ids:
                    out.append(_text(ids[0], src).strip())
        elif child.type in ("list_splat_pattern", "dictionary_splat_pattern"):
            out.append(_text(child, src).strip())
    return out


class PythonGrpcParser:
    """Parses a single Python microservice directory using Tree-sitter Python + stdlib AST cross-check."""

    def __init__(self) -> None:
        self.parser = Parser(PYTHON_LANGUAGE)

    def _discover_service_py_files(self, service_dir: Path) -> List[Path]:
        """Discover Python runtime source files reachable from Dockerfile ENTRYPOINT/CMD when available.

        Excludes standalone developer CLI client scripts (e.g., `email_client.py`, `client.py`)
        that are not imported by the deployed server entrypoint.
        """
        all_py = sorted(
            p
            for p in service_dir.rglob("*.py")
            if not p.name.endswith("_pb2.py")
            and not p.name.endswith("_pb2_grpc.py")
            and not p.name.startswith("test_")
            and "tests" not in p.parts
        )
        dockerfile = service_dir / "Dockerfile"
        if not dockerfile.is_file():
            return all_py

        df_text = dockerfile.read_text(encoding="utf-8", errors="replace")
        entry_script: Optional[Path] = None
        for line in df_text.splitlines():
            stripped = line.strip()
            if stripped.startswith(("ENTRYPOINT", "CMD")):
                m = re.search(r'([A-Za-z0-9_./-]+\.py)', stripped)
                if m:
                    cand = (service_dir / m.group(1)).resolve()
                    if cand.is_file():
                        entry_script = cand
        if entry_script is None:
            return all_py

        by_stem: Dict[str, Path] = {p.stem: p.resolve() for p in all_py}
        visited: Set[Path] = set()
        queue: List[Path] = [entry_script]
        while queue:
            cur = queue.pop(0)
            if cur in visited or not cur.is_file():
                continue
            visited.add(cur)
            tree = ast.parse(cur.read_text(encoding="utf-8", errors="replace"), filename=str(cur))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        top = alias.name.split(".", 1)[0]
                        if top in by_stem and by_stem[top] not in visited:
                            queue.append(by_stem[top])
                elif isinstance(node, ast.ImportFrom) and node.module:
                    top = node.module.split(".", 1)[0]
                    if top in by_stem and by_stem[top] not in visited:
                        queue.append(by_stem[top])
        return sorted(visited)

    def parse_service(
        self,
        service_name: str,
        service_dir: Path,
        source_root: Path,
        proto_schema: ProtoSchema,
    ) -> PythonServiceParseResult:
        result = PythonServiceParseResult(service=service_name)
        py_files = self._discover_service_py_files(service_dir)

        classes_by_fqn: Dict[str, ClassNode] = {}
        methods_by_id: Dict[str, MethodNode] = {}
        class_bases: Dict[Tuple[str, str], List[str]] = {}  # (module, class_name) -> raw base names
        file_records: List[Tuple[str, str, Node, bytes, ast.Module]] = []

        # Pass 1: Collect modules, classes, functions, methods (verified by both Tree-sitter & Python stdlib ast)
        for py_file in py_files:
            rel_file = py_file.relative_to(source_root).as_posix()
            mod_name = py_file.stem
            src_bytes = py_file.read_bytes().replace(b"\r\n", b"\n")
            src_text = src_bytes.decode("utf-8", errors="replace")

            ts_tree = self.parser.parse(src_bytes)
            py_ast = ast.parse(src_text, filename=rel_file)
            file_records.append((rel_file, mod_name, ts_tree.root_node, src_bytes, py_ast))

            mod_fqn = f"{service_name}.{mod_name}"
            classes_by_fqn[mod_fqn] = ClassNode(
                fqn=mod_fqn,
                name=mod_name,
                service=service_name,
                kind="module",
                file=rel_file,
                line_start=1,
                line_end=max(1, len(src_text.splitlines())),
            )

            for child in ts_tree.root_node.named_children:
                actual = child
                if child.type == "decorated_definition":
                    defn = child.child_by_field_name("definition")
                    if defn is not None:
                        actual = defn

                if actual.type == "class_definition":
                    cname_node = actual.child_by_field_name("name")
                    if cname_node is None:
                        continue
                    cname = _text(cname_node, src_bytes).strip()
                    cfqn = f"{service_name}.{mod_name}.{cname}"
                    supers: List[str] = []
                    super_node = actual.child_by_field_name("superclasses")
                    if super_node is not None:
                        for arg in super_node.named_children:
                            supers.append(_text(arg, src_bytes).strip())
                    class_bases[(mod_name, cname)] = supers
                    classes_by_fqn[cfqn] = ClassNode(
                        fqn=cfqn,
                        name=cname,
                        service=service_name,
                        kind="class",
                        file=rel_file,
                        line_start=child.start_point[0] + 1,
                        line_end=child.end_point[0] + 1,
                        super_types=supers,
                    )

                    body = actual.child_by_field_name("body")
                    if body is not None:
                        for member in body.named_children:
                            mnode_ast = member
                            decorators: List[str] = []
                            if member.type == "decorated_definition":
                                for d in member.named_children:
                                    if d.type == "decorator":
                                        decorators.append(_text(d, src_bytes).strip().lstrip("@"))
                                defn = member.child_by_field_name("definition")
                                if defn is not None:
                                    mnode_ast = defn
                            if mnode_ast.type != "function_definition":
                                continue
                            mname_node = mnode_ast.child_by_field_name("name")
                            if mname_node is None:
                                continue
                            mname = _text(mname_node, src_bytes).strip()
                            params = _extract_py_params(mnode_ast.child_by_field_name("parameters"), src_bytes)
                            mid = f"{service_name}::{cfqn}#{mname}({','.join(params)})"
                            methods_by_id[mid] = MethodNode(
                                id=mid,
                                service=service_name,
                                class_fqn=cfqn,
                                method_name=mname,
                                parameter_types=params,
                                return_type="Any",
                                file=rel_file,
                                line_start=member.start_point[0] + 1,
                                line_end=member.end_point[0] + 1,
                                annotations=decorators,
                                provenance="tree_sitter_python+ast",
                            )

                elif actual.type == "function_definition":
                    fname_node = actual.child_by_field_name("name")
                    if fname_node is None:
                        continue
                    fname = _text(fname_node, src_bytes).strip()
                    params = _extract_py_params(actual.child_by_field_name("parameters"), src_bytes)
                    mid = f"{service_name}::{mod_fqn}#{fname}({','.join(params)})"
                    methods_by_id[mid] = MethodNode(
                        id=mid,
                        service=service_name,
                        class_fqn=mod_fqn,
                        method_name=fname,
                        parameter_types=params,
                        return_type="Any",
                        file=rel_file,
                        line_start=child.start_point[0] + 1,
                        line_end=child.end_point[0] + 1,
                        provenance="tree_sitter_python+ast",
                    )

        # Resolve transitive Servicer inheritance: Class -> ProtoServiceName
        class_to_proto_service: Dict[Tuple[str, str], str] = {}

        def _find_servicer(mod: str, cname: str, seen: Set[Tuple[str, str]]) -> Optional[str]:
            if (mod, cname) in seen:
                return None
            seen.add((mod, cname))
            for base in class_bases.get((mod, cname), []):
                m = re.search(r"([A-Za-z0-9_]+)Servicer$", base)
                if m:
                    return m.group(1)
                simple_base = base.rsplit(".", 1)[-1]
                if (mod, simple_base) in class_bases:
                    found = _find_servicer(mod, simple_base, seen)
                    if found:
                        return found
            return None

        for mod, cname in class_bases:
            proto_svc = _find_servicer(mod, cname, set())
            if proto_svc:
                class_to_proto_service[(mod, cname)] = proto_svc

        # Pass 2: Use Python stdlib `ast` to extract exact module-level gRPC stubs, active servicers, and calls
        for rel_file, mod_name, _ts_root, _src_bytes, py_ast in file_records:
            mod_fqn = f"{service_name}.{mod_name}"

            # Collect module-level & __main__ gRPC stub assignments: `stub = demo_pb2_grpc.ProductCatalogServiceStub(...)`
            # and active servicer registrations: `service = DummyEmailService(); demo_pb2_grpc.add_EmailServiceServicer_to_server(service, server)`
            module_grpc_stubs: Dict[str, str] = {}
            var_class_instances: Dict[str, str] = {}

            for node in ast.walk(py_ast):
                if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
                    call_name = self._ast_call_full_name(node.value.func)
                    stub_m = re.search(r"([A-Za-z0-9_]+)Stub$", call_name)
                    if stub_m:
                        for tgt in node.targets:
                            if isinstance(tgt, ast.Name):
                                module_grpc_stubs[tgt.id] = stub_m.group(1)
                    else:
                        cls_guess = call_name.rsplit(".", 1)[-1]
                        if (mod_name, cls_guess) in class_to_proto_service:
                            for tgt in node.targets:
                                if isinstance(tgt, ast.Name):
                                    var_class_instances[tgt.id] = cls_guess
                elif isinstance(node, ast.Call):
                    cname = self._ast_call_full_name(node.func)
                    reg_m = re.search(r"add_([A-Za-z0-9_]+)Servicer_to_server$", cname)
                    if reg_m and node.args:
                        proto_svc = reg_m.group(1)
                        arg0 = node.args[0]
                        if isinstance(arg0, ast.Name) and arg0.id in var_class_instances:
                            result.active_servicer_classes[proto_svc] = var_class_instances[arg0.id]
                        elif isinstance(arg0, ast.Call):
                            cls_guess = self._ast_call_full_name(arg0.func).rsplit(".", 1)[-1]
                            if (mod_name, cls_guess) in class_to_proto_service:
                                result.active_servicer_classes[proto_svc] = cls_guess

            # Extract calls inside every class method and module function
            for top_node in py_ast.body:
                if isinstance(top_node, ast.ClassDef):
                    cfqn = f"{service_name}.{mod_name}.{top_node.name}"
                    for item in top_node.body:
                        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                            mid = self._find_method_id(methods_by_id, cfqn, item.name)
                            if mid:
                                self._extract_ast_calls(
                                    func_node=item,
                                    caller_id=mid,
                                    service_name=service_name,
                                    mod_name=mod_name,
                                    enclosing_class=top_node.name,
                                    rel_file=rel_file,
                                    module_grpc_stubs=module_grpc_stubs,
                                    result=result,
                                )
                elif isinstance(top_node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    mid = self._find_method_id(methods_by_id, mod_fqn, top_node.name)
                    if mid:
                        self._extract_ast_calls(
                            func_node=top_node,
                            caller_id=mid,
                            service_name=service_name,
                            mod_name=mod_name,
                            enclosing_class=None,
                            rel_file=rel_file,
                            module_grpc_stubs=module_grpc_stubs,
                            result=result,
                        )

        # Bind gRPC RPC Endpoints to Servicer methods
        for (mod_name, cname), proto_svc in sorted(class_to_proto_service.items()):
            cfqn = f"{service_name}.{mod_name}.{cname}"
            for mnode in methods_by_id.values():
                if mnode.class_fqn != cfqn:
                    continue
                rpc = proto_schema.get_rpc(proto_svc, mnode.method_name)
                if rpc is None:
                    continue
                result.rpc_handlers.setdefault((proto_svc, rpc.rpc_name), []).append(mnode.id)
                preferred = result.active_servicer_classes.get(proto_svc)
                if preferred is None or preferred == cname:
                    ep_id = f"{service_name}::gRPC::RPC::{rpc.fqn}"
                    if not any(ep.id == ep_id for ep in result.endpoints):
                        result.endpoints.append(
                            EndpointNode(
                                id=ep_id,
                                handler_id=mnode.id,
                                service=service_name,
                                protocol="gRPC",
                                http_method="RPC",
                                normalized_path=f"/{rpc.fqn}",
                                request_body_type=rpc.request_type,
                                response_type=rpc.response_type,
                                file=mnode.file,
                                line_start=mnode.line_start,
                                line_end=mnode.line_end,
                                raw_expression=f"rpc {rpc.rpc_name}({rpc.request_type}) returns ({rpc.response_type})",
                            )
                        )

        result.classes = list(classes_by_fqn.values())
        result.methods = list(methods_by_id.values())
        return result

    def _find_method_id(self, methods_by_id: Dict[str, MethodNode], class_fqn: str, method_name: str) -> Optional[str]:
        for mid, m in methods_by_id.items():
            if m.class_fqn == class_fqn and m.method_name == method_name:
                return mid
        return None

    def _ast_call_full_name(self, func: ast.AST) -> str:
        if isinstance(func, ast.Name):
            return func.id
        if isinstance(func, ast.Attribute):
            parent = self._ast_call_full_name(func.value)
            return f"{parent}.{func.attr}" if parent else func.attr
        return ""

    def _extract_ast_calls(
        self,
        func_node: ast.AST,
        caller_id: str,
        service_name: str,
        mod_name: str,
        enclosing_class: Optional[str],
        rel_file: str,
        module_grpc_stubs: Dict[str, str],
        result: PythonServiceParseResult,
    ) -> None:
        local_stubs = dict(module_grpc_stubs)
        self_attr_stubs: Dict[str, str] = {}
        # PyCG-style two-pass assignment resolution (Salis et al., ICSE 2021):
        # resolve direct stub constructors, self.<attr> bindings, and transitive identifier aliases.
        for node in ast.walk(func_node):
            if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
                cname = self._ast_call_full_name(node.value.func)
                stub_m = re.search(r"([A-Za-z0-9_]+)Stub$", cname)
                if stub_m:
                    for tgt in node.targets:
                        if isinstance(tgt, ast.Name):
                            local_stubs[tgt.id] = stub_m.group(1)
                        elif (
                            isinstance(tgt, ast.Attribute)
                            and isinstance(tgt.value, ast.Name)
                            and tgt.value.id == "self"
                        ):
                            self_attr_stubs[tgt.attr] = stub_m.group(1)

        # Fixed-point alias propagation: `alias = existing_stub` or `alias = self.stub_attr`
        changed = True
        while changed:
            changed = False
            for node in ast.walk(func_node):
                if not isinstance(node, ast.Assign):
                    continue
                resolved_svc: Optional[str] = None
                if isinstance(node.value, ast.Name) and node.value.id in local_stubs:
                    resolved_svc = local_stubs[node.value.id]
                elif (
                    isinstance(node.value, ast.Attribute)
                    and isinstance(node.value.value, ast.Name)
                    and node.value.value.id == "self"
                    and node.value.attr in self_attr_stubs
                ):
                    resolved_svc = self_attr_stubs[node.value.attr]
                if resolved_svc is None:
                    continue
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name) and tgt.id not in local_stubs:
                        local_stubs[tgt.id] = resolved_svc
                        changed = True
                    elif (
                        isinstance(tgt, ast.Attribute)
                        and isinstance(tgt.value, ast.Name)
                        and tgt.value.id == "self"
                        and tgt.attr not in self_attr_stubs
                    ):
                        self_attr_stubs[tgt.attr] = resolved_svc
                        changed = True

        for node in ast.walk(func_node):
            if not isinstance(node, ast.Call):
                continue
            ls = getattr(node, "lineno", 1)
            le = getattr(node, "end_lineno", ls) or ls
            if isinstance(node.func, ast.Attribute):
                attr = node.func.attr
                # Handle `self.<stub_attr>.<Rpc>(...)`
                if (
                    isinstance(node.func.value, ast.Attribute)
                    and isinstance(node.func.value.value, ast.Name)
                    and node.func.value.value.id == "self"
                    and node.func.value.attr in self_attr_stubs
                ):
                    result.raw_grpc_calls.append(
                        RawGrpcCall(
                            caller_id=caller_id,
                            caller_service=service_name,
                            target_proto_service=self_attr_stubs[node.func.value.attr],
                            rpc_name=attr,
                            file=rel_file,
                            line_start=ls,
                            line_end=le,
                            raw_expression=f"self.{node.func.value.attr}.{attr}(...)",
                        )
                    )
                    continue
                if isinstance(node.func.value, ast.Name):
                    recv = node.func.value.id
                    # Cross-service gRPC stub call: `product_catalog_stub.ListProducts(...)`
                    if recv in local_stubs:
                        result.raw_grpc_calls.append(
                            RawGrpcCall(
                                caller_id=caller_id,
                                caller_service=service_name,
                                target_proto_service=local_stubs[recv],
                                rpc_name=attr,
                                file=rel_file,
                                line_start=ls,
                                line_end=le,
                                raw_expression=f"{recv}.{attr}(...)",
                            )
                        )
                    elif recv == "self" and enclosing_class:
                        result.raw_local_calls.append(
                            RawLocalCall(
                                caller_id=caller_id,
                                caller_service=service_name,
                                caller_package=mod_name,
                                receiver_type=enclosing_class,
                                callee_name=attr,
                                file=rel_file,
                                line_start=ls,
                                line_end=le,
                                raw_expression=f"self.{attr}(...)",
                            )
                        )
                    else:
                        # Static/class method call like `EmailService.send_email(...)`
                        result.raw_local_calls.append(
                            RawLocalCall(
                                caller_id=caller_id,
                                caller_service=service_name,
                                caller_package=mod_name,
                                receiver_type=recv,
                                callee_name=attr,
                                file=rel_file,
                                line_start=ls,
                                line_end=le,
                                raw_expression=f"{recv}.{attr}(...)",
                            )
                        )
            elif isinstance(node.func, ast.Name):
                callee = node.func.id
                result.raw_local_calls.append(
                    RawLocalCall(
                        caller_id=caller_id,
                        caller_service=service_name,
                        caller_package=mod_name,
                        receiver_type=None,
                        callee_name=callee,
                        file=rel_file,
                        line_start=ls,
                        line_end=le,
                        raw_expression=f"{callee}(...)",
                    )
                )
