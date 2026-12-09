"""Deterministic Tree-sitter Go gRPC & Intra-service Parser for Online Boutique.

Extracts from Go microservices:
- Struct types & package modules (`ClassNode`)
- Functions & receiver methods (`MethodNode`)
- gRPC Server implementations (via embedded `Unimplemented<ProtoService>Server` and/or
  `Register<ProtoService>Server(...)`) bound to `EndpointNode`
- gRPC Client invocations (`pb.New<ProtoService>Client(...).<Rpc>(...)` AND local stub
  variables `cl := pb.New<ProtoService>Client(...); cl.<Rpc>(...)`) -> raw RPC calls
- Intra-service Go calls (receiver method calls `fe.getProduct(...)`, package function
  calls `loadCatalog(...)`, and same-service subpackage calls `money.Sum(...)`)
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import tree_sitter_go as tsgo
from tree_sitter import Language, Node, Parser

from .proto_parser import ProtoSchema
from .schema import ClassNode, EndpointNode, MethodNode, PathParameter

GO_LANGUAGE = Language(tsgo.language())

GO_HTTP_METHOD_MAP: Dict[str, str] = {
    "http.MethodGet": "GET",
    "http.MethodPost": "POST",
    "http.MethodPut": "PUT",
    "http.MethodDelete": "DELETE",
    "http.MethodPatch": "PATCH",
    "GET": "GET",
    "POST": "POST",
    "PUT": "PUT",
    "DELETE": "DELETE",
    "PATCH": "PATCH",
}


def _normalize_http_path(path: str) -> str:
    cleaned = path.strip()
    if not cleaned:
        return "/"
    if not cleaned.startswith("/"):
        cleaned = "/" + cleaned
    cleaned = re.sub(r"/{2,}", "/", cleaned)
    if len(cleaned) > 1 and cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    return cleaned


@dataclass
class RawGrpcCall:
    caller_id: str
    caller_service: str
    target_proto_service: str
    rpc_name: str
    file: str
    line_start: int
    line_end: int
    raw_expression: str


@dataclass
class RawLocalCall:
    caller_id: str
    caller_service: str
    caller_package: str
    receiver_type: Optional[str]  # struct name or subpackage name or None (same package func)
    callee_name: str
    file: str
    line_start: int
    line_end: int
    raw_expression: str


@dataclass
class GoServiceParseResult:
    service: str
    classes: List[ClassNode] = field(default_factory=list)
    methods: List[MethodNode] = field(default_factory=list)
    endpoints: List[EndpointNode] = field(default_factory=list)
    rpc_handlers: Dict[Tuple[str, str], str] = field(default_factory=dict)  # (ProtoService, RpcName) -> handler_id
    raw_grpc_calls: List[RawGrpcCall] = field(default_factory=list)
    raw_local_calls: List[RawLocalCall] = field(default_factory=list)


def _text(node: Node, src: bytes) -> str:
    return src[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _extract_receiver_type_and_var(recv_node: Optional[Node], src: bytes) -> Tuple[Optional[str], Optional[str]]:
    """Extract (var_name, type_name) from a Go method receiver parameter list like `(fe *frontendServer)`."""
    if recv_node is None:
        return None, None
    for child in recv_node.named_children:
        if child.type == "parameter_declaration":
            name_node = child.child_by_field_name("name")
            type_node = child.child_by_field_name("type")
            var_name = _text(name_node, src).strip() if name_node else None
            if type_node is None:
                continue
            raw_t = _text(type_node, src).strip().lstrip("*")
            return var_name, raw_t
    return None, None


def _extract_param_types(params_node: Optional[Node], src: bytes) -> List[str]:
    if params_node is None:
        return []
    out: List[str] = []
    for child in params_node.named_children:
        if child.type == "parameter_declaration":
            t_node = child.child_by_field_name("type")
            if t_node is None:
                continue
            t_str = _text(t_node, src).strip()
            # Count how many names share this type (e.g. `userID, userCurrency string`)
            names = [c for c in child.named_children if c.type == "identifier"]
            count = max(1, len(names))
            out.extend([t_str] * count)
        elif child.type == "variadic_parameter_declaration":
            t_node = child.child_by_field_name("type")
            if t_node:
                out.append("..." + _text(t_node, src).strip())
    return out


class GoGrpcParser:
    """Parses a single Go microservice directory into nodes, RPC handlers, and raw calls."""

    def __init__(self) -> None:
        self.parser = Parser(GO_LANGUAGE)

    def parse_service(
        self,
        service_name: str,
        service_dir: Path,
        source_root: Path,
        proto_schema: ProtoSchema,
    ) -> GoServiceParseResult:
        result = GoServiceParseResult(service=service_name)
        go_files = sorted(
            p
            for p in service_dir.rglob("*.go")
            if not p.name.endswith("_test.go")
            and not p.name.endswith(".pb.go")
            and "genproto" not in p.parts
        )

        # Track per-package structs, embedded Unimplemented*Server -> ProtoService, and local subpackage names
        struct_to_proto_service: Dict[Tuple[str, str], str] = {}  # (pkg_rel, struct_name) -> ProtoServiceName
        registered_proto_services: Set[str] = set()
        classes_by_fqn: Dict[str, ClassNode] = {}
        methods_by_id: Dict[str, MethodNode] = {}
        file_asts: List[Tuple[str, str, Node, bytes, Dict[str, str]]] = []
        known_subpackages: Set[str] = set()

        # Pass 1: Collect packages, structs, functions, methods
        for go_file in go_files:
            rel_file = go_file.relative_to(source_root).as_posix()
            sub_dir = go_file.parent.relative_to(service_dir).as_posix()
            pkg_rel = "" if sub_dir == "." else sub_dir
            src = go_file.read_bytes().replace(b"\r\n", b"\n")
            tree = self.parser.parse(src)
            root = tree.root_node

            pkg_name = "main"
            imports: Dict[str, str] = {}
            for child in root.named_children:
                if child.type == "package_clause":
                    for sub in child.named_children:
                        if sub.type == "package_identifier":
                            pkg_name = _text(sub, src).strip()
                elif child.type == "import_declaration":
                    self._collect_imports(child, src, imports)

            if pkg_rel:
                known_subpackages.add(pkg_name)

            pkg_key = pkg_rel or pkg_name
            file_asts.append((rel_file, pkg_key, root, src, imports))

            # Ensure package module ClassNode exists for package-level functions
            pkg_cls_fqn = f"{service_name}.{pkg_key}"
            if pkg_cls_fqn not in classes_by_fqn:
                classes_by_fqn[pkg_cls_fqn] = ClassNode(
                    fqn=pkg_cls_fqn,
                    name=pkg_name,
                    service=service_name,
                    kind="module",
                    file=rel_file,
                    line_start=1,
                    line_end=max(1, len(src.splitlines())),
                )

            for child in root.named_children:
                if child.type == "type_declaration":
                    for spec in child.named_children:
                        if spec.type != "type_spec":
                            continue
                        tname_node = spec.child_by_field_name("name")
                        ttype_node = spec.child_by_field_name("type")
                        if tname_node is None or ttype_node is None or ttype_node.type != "struct_type":
                            continue
                        sname = _text(tname_node, src).strip()
                        sfqn = f"{service_name}.{pkg_key}.{sname}"
                        super_types: List[str] = []
                        struct_txt = _text(ttype_node, src)
                        for m in re.finditer(r"Unimplemented([A-Za-z0-9_]+)Server", struct_txt):
                            proto_svc = m.group(1)
                            super_types.append(f"Unimplemented{proto_svc}Server")
                            struct_to_proto_service[(pkg_key, sname)] = proto_svc
                        classes_by_fqn[sfqn] = ClassNode(
                            fqn=sfqn,
                            name=sname,
                            service=service_name,
                            kind="class",
                            file=rel_file,
                            line_start=spec.start_point[0] + 1,
                            line_end=spec.end_point[0] + 1,
                            super_types=super_types,
                        )

                elif child.type == "function_declaration":
                    fname_node = child.child_by_field_name("name")
                    if fname_node is None:
                        continue
                    fname = _text(fname_node, src).strip()
                    if fname == "init":
                        continue
                    params = _extract_param_types(child.child_by_field_name("parameters"), src)
                    ret_node = child.child_by_field_name("result")
                    ret_type = _text(ret_node, src).strip() if ret_node else "void"
                    mid = f"{service_name}::{pkg_cls_fqn}#{fname}({','.join(params)})"
                    methods_by_id[mid] = MethodNode(
                        id=mid,
                        service=service_name,
                        class_fqn=pkg_cls_fqn,
                        method_name=fname,
                        parameter_types=params,
                        return_type=ret_type,
                        file=rel_file,
                        line_start=child.start_point[0] + 1,
                        line_end=child.end_point[0] + 1,
                        provenance="tree_sitter_go",
                    )

                elif child.type == "method_declaration":
                    fname_node = child.child_by_field_name("name")
                    recv_node = child.child_by_field_name("receiver")
                    if fname_node is None:
                        continue
                    fname = _text(fname_node, src).strip()
                    _, recv_type = _extract_receiver_type_and_var(recv_node, src)
                    cls_fqn = f"{service_name}.{pkg_key}.{recv_type}" if recv_type else pkg_cls_fqn
                    if cls_fqn not in classes_by_fqn and recv_type:
                        classes_by_fqn[cls_fqn] = ClassNode(
                            fqn=cls_fqn,
                            name=recv_type,
                            service=service_name,
                            kind="class",
                            file=rel_file,
                            line_start=child.start_point[0] + 1,
                            line_end=child.end_point[0] + 1,
                        )
                    params = _extract_param_types(child.child_by_field_name("parameters"), src)
                    ret_node = child.child_by_field_name("result")
                    ret_type = _text(ret_node, src).strip() if ret_node else "void"
                    mid = f"{service_name}::{cls_fqn}#{fname}({','.join(params)})"
                    mnode = MethodNode(
                        id=mid,
                        service=service_name,
                        class_fqn=cls_fqn,
                        method_name=fname,
                        parameter_types=params,
                        return_type=ret_type,
                        file=rel_file,
                        line_start=child.start_point[0] + 1,
                        line_end=child.end_point[0] + 1,
                        provenance="tree_sitter_go",
                    )
                    methods_by_id[mid] = mnode

                    # Bind gRPC RPC Endpoint if receiver implements a ProtoService
                    if recv_type and (pkg_key, recv_type) in struct_to_proto_service:
                        proto_svc_name = struct_to_proto_service[(pkg_key, recv_type)]
                        rpc = proto_schema.get_rpc(proto_svc_name, fname)
                        if rpc is not None:
                            ep_id = f"{service_name}::gRPC::RPC::{rpc.fqn}"
                            result.endpoints.append(
                                EndpointNode(
                                    id=ep_id,
                                    handler_id=mid,
                                    service=service_name,
                                    protocol="gRPC",
                                    http_method="RPC",
                                    normalized_path=f"/{rpc.fqn}",
                                    request_body_type=rpc.request_type,
                                    response_type=rpc.response_type,
                                    file=rel_file,
                                    line_start=mnode.line_start,
                                    line_end=mnode.line_end,
                                    raw_expression=f"rpc {rpc.rpc_name}({rpc.request_type}) returns ({rpc.response_type})",
                                )
                            )
                            result.rpc_handlers[(proto_svc_name, fname)] = mid

        # Pass 2: Extract gRPC client calls, intra-service calls, and Gorilla Mux HTTP ingress routes
        methods_by_struct_and_name: Dict[Tuple[str, str, str], MethodNode] = {}
        for m in methods_by_id.values():
            parts = m.class_fqn.split(".")
            if len(parts) >= 3:
                methods_by_struct_and_name[(parts[1], parts[2], m.method_name)] = m

        for rel_file, pkg_key, root, src, imports in file_asts:
            pkg_cls_fqn = f"{service_name}.{pkg_key}"
            string_vars = self._collect_package_string_vars(root, src)
            for child in root.named_children:
                if child.type not in ("function_declaration", "method_declaration"):
                    continue
                fname_node = child.child_by_field_name("name")
                body_node = child.child_by_field_name("body")
                if fname_node is None or body_node is None:
                    continue
                fname = _text(fname_node, src).strip()
                if fname == "init":
                    continue
                params = _extract_param_types(child.child_by_field_name("parameters"), src)
                recv_var: Optional[str] = None
                recv_type: Optional[str] = None
                if child.type == "method_declaration":
                    recv_var, recv_type = _extract_receiver_type_and_var(child.child_by_field_name("receiver"), src)
                    cls_fqn = f"{service_name}.{pkg_key}.{recv_type}" if recv_type else pkg_cls_fqn
                else:
                    cls_fqn = pkg_cls_fqn
                caller_id = f"{service_name}::{cls_fqn}#{fname}({','.join(params)})"

                # Track local gRPC stub variables: `cl := pb.NewProductCatalogServiceClient(...)`
                local_grpc_stubs: Dict[str, str] = {}
                local_var_types: Dict[str, str] = {}
                if recv_var and recv_type:
                    local_var_types[recv_var] = recv_type

                self._walk_go_body(
                    node=body_node,
                    src=src,
                    rel_file=rel_file,
                    pkg_key=pkg_key,
                    caller_id=caller_id,
                    service_name=service_name,
                    local_grpc_stubs=local_grpc_stubs,
                    local_var_types=local_var_types,
                    string_vars=string_vars,
                    known_subpackages=known_subpackages,
                    registered_proto_services=registered_proto_services,
                    methods_by_struct_and_name=methods_by_struct_and_name,
                    result=result,
                )

        result.classes = list(classes_by_fqn.values())
        result.methods = list(methods_by_id.values())
        return result

    def _collect_imports(self, imp_node: Node, src: bytes, imports: Dict[str, str]) -> None:
        for child in imp_node.named_children:
            if child.type == "import_spec":
                path_node = child.child_by_field_name("path")
                name_node = child.child_by_field_name("name")
                if path_node is None:
                    continue
                path_str = _text(path_node, src).strip().strip('"')
                alias = _text(name_node, src).strip() if name_node else path_str.rsplit("/", 1)[-1]
                imports[alias] = path_str
            elif child.type == "import_spec_list":
                self._collect_imports(child, src, imports)

    def _collect_package_string_vars(self, root: Node, src: bytes) -> Dict[str, str]:
        """Collect package-level string var/const initializers (e.g. `baseUrl = ""`)."""
        string_vars: Dict[str, str] = {}
        for child in root.named_children:
            if child.type not in ("var_declaration", "const_declaration"):
                continue
            specs = [child]
            for s in child.named_children:
                if s.type in ("var_spec", "const_spec"):
                    specs.append(s)
                elif s.type in ("var_spec_list", "const_spec_list"):
                    specs.extend(s.named_children)
            for spec in specs:
                if spec.type not in ("var_spec", "const_spec"):
                    continue
                n_node = spec.child_by_field_name("name")
                v_node = spec.child_by_field_name("value")
                if n_node and v_node:
                    v_txt = _text(v_node, src).strip()
                    if len(v_txt) >= 2 and v_txt[0] == '"' and v_txt[-1] == '"':
                        string_vars[_text(n_node, src).strip()] = v_txt[1:-1]
        return string_vars

    def _eval_go_string_expr(self, expr_node: Node, src: bytes, string_vars: Dict[str, str]) -> Optional[str]:
        if expr_node.type == "interpreted_string_literal":
            txt = _text(expr_node, src).strip()
            return txt[1:-1] if len(txt) >= 2 else ""
        if expr_node.type == "identifier":
            name = _text(expr_node, src).strip()
            return string_vars.get(name)
        if expr_node.type == "binary_expression":
            op = expr_node.child_by_field_name("operator")
            left = expr_node.child_by_field_name("left")
            right = expr_node.child_by_field_name("right")
            if op and _text(op, src).strip() == "+" and left and right:
                lv = self._eval_go_string_expr(left, src, string_vars)
                rv = self._eval_go_string_expr(right, src, string_vars)
                if lv is not None and rv is not None:
                    return lv + rv
        return None

    def _walk_go_body(
        self,
        node: Node,
        src: bytes,
        rel_file: str,
        pkg_key: str,
        caller_id: str,
        service_name: str,
        local_grpc_stubs: Dict[str, str],
        local_var_types: Dict[str, str],
        string_vars: Dict[str, str],
        known_subpackages: Set[str],
        registered_proto_services: Set[str],
        methods_by_struct_and_name: Dict[Tuple[str, str, str], MethodNode],
        result: GoServiceParseResult,
    ) -> None:
        # Detect short var declarations:
        # `cl := pb.NewProductCatalogServiceClient(...)` or `svc := new(frontendServer)` or `svc := &server{}`
        if node.type == "short_var_declaration":
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            if left and right:
                l_vars = [_text(c, src).strip() for c in left.named_children]
                r_exprs = [c for c in right.named_children]
                if len(l_vars) == 1 and len(r_exprs) == 1:
                    r_txt = _text(r_exprs[0], src)
                    stub_m = re.search(r"New([A-Za-z0-9_]+)Client\s*\(", r_txt)
                    if stub_m:
                        local_grpc_stubs[l_vars[0]] = stub_m.group(1)
                    else:
                        new_m = re.match(r"^new\s*\(\s*([A-Za-z0-9_]+)\s*\)$", r_txt.strip())
                        amp_m = re.match(r"^&\s*([A-Za-z0-9_]+)\s*\{", r_txt.strip())
                        if new_m:
                            local_var_types[l_vars[0]] = new_m.group(1)
                        elif amp_m:
                            local_var_types[l_vars[0]] = amp_m.group(1)

        if node.type == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                if fn_node.type == "selector_expression":
                    operand = fn_node.child_by_field_name("operand")
                    field_node = fn_node.child_by_field_name("field")
                    if operand and field_node:
                        method_name = _text(field_node, src).strip()
                        op_text = _text(operand, src).strip()

                        # Case 0: Gorilla Mux HTTP route registration:
                        # `r.HandleFunc(baseUrl+"/cart/checkout", svc.placeOrderHandler).Methods(http.MethodPost)`
                        if method_name == "Methods" and operand.type == "call_expression":
                            hf_fn = operand.child_by_field_name("function")
                            hf_args = operand.child_by_field_name("arguments")
                            methods_args = node.child_by_field_name("arguments")
                            if hf_fn and hf_fn.type == "selector_expression" and hf_args and methods_args:
                                hf_field = hf_fn.child_by_field_name("field")
                                if hf_field and _text(hf_field, src).strip() == "HandleFunc":
                                    arg_list = [c for c in hf_args.named_children]
                                    if len(arg_list) >= 2:
                                        route_path = self._eval_go_string_expr(arg_list[0], src, string_vars)
                                        handler_expr = arg_list[1]
                                        if route_path is not None and handler_expr.type == "selector_expression":
                                            h_obj = handler_expr.child_by_field_name("operand")
                                            h_meth = handler_expr.child_by_field_name("field")
                                            if h_obj and h_meth:
                                                h_obj_name = _text(h_obj, src).strip()
                                                h_meth_name = _text(h_meth, src).strip()
                                                h_struct = local_var_types.get(h_obj_name)
                                                target_m = (
                                                    methods_by_struct_and_name.get((pkg_key, h_struct, h_meth_name))
                                                    if h_struct
                                                    else None
                                                )
                                                if target_m is not None:
                                                    norm_p = _normalize_http_path(route_path)
                                                    path_params = [
                                                        PathParameter(name=pm, type="string")
                                                        for pm in re.findall(r"\{([^}]+)\}", norm_p)
                                                    ]
                                                    for marg in methods_args.named_children:
                                                        raw_m = _text(marg, src).strip().strip('"')
                                                        http_m = GO_HTTP_METHOD_MAP.get(raw_m)
                                                        if not http_m:
                                                            continue
                                                        ep_id = f"{service_name}::REST::{http_m}::{norm_p}"
                                                        if not any(ep.id == ep_id for ep in result.endpoints):
                                                            result.endpoints.append(
                                                                EndpointNode(
                                                                    id=ep_id,
                                                                    handler_id=target_m.id,
                                                                    service=service_name,
                                                                    protocol="REST",
                                                                    http_method=http_m,
                                                                    normalized_path=norm_p,
                                                                    path_parameters=path_params,
                                                                    file=rel_file,
                                                                    line_start=node.start_point[0] + 1,
                                                                    line_end=node.end_point[0] + 1,
                                                                    raw_expression=_text(node, src).splitlines()[0].strip(),
                                                                )
                                                            )

                        # Case 1: Direct chained gRPC client call: `pb.NewCheckoutServiceClient(conn).PlaceOrder(...)`
                        if operand.type == "call_expression":
                            inner_fn = operand.child_by_field_name("function")
                            if inner_fn is not None:
                                inner_txt = _text(inner_fn, src).strip()
                                m_new = re.search(r"(?:^|\.)New([A-Za-z0-9_]+)Client$", inner_txt)
                                if m_new:
                                    result.raw_grpc_calls.append(
                                        RawGrpcCall(
                                            caller_id=caller_id,
                                            caller_service=service_name,
                                            target_proto_service=m_new.group(1),
                                            rpc_name=method_name,
                                            file=rel_file,
                                            line_start=node.start_point[0] + 1,
                                            line_end=node.end_point[0] + 1,
                                            raw_expression=_text(node, src).splitlines()[0].strip(),
                                        )
                                    )
                        # Case 2: Local gRPC stub variable: `cl.GetProduct(...)`
                        elif operand.type == "identifier" and op_text in local_grpc_stubs:
                            result.raw_grpc_calls.append(
                                RawGrpcCall(
                                    caller_id=caller_id,
                                    caller_service=service_name,
                                    target_proto_service=local_grpc_stubs[op_text],
                                    rpc_name=method_name,
                                    file=rel_file,
                                    line_start=node.start_point[0] + 1,
                                    line_end=node.end_point[0] + 1,
                                    raw_expression=_text(node, src).splitlines()[0].strip(),
                                )
                            )
                        # Case 3: Receiver method call (`fe.getProduct(...)`, `cs.prepOrderItems(...)`, `p.parseCatalog()`)
                        elif operand.type == "identifier" and op_text in local_var_types:
                            result.raw_local_calls.append(
                                RawLocalCall(
                                    caller_id=caller_id,
                                    caller_service=service_name,
                                    caller_package=pkg_key,
                                    receiver_type=local_var_types[op_text],
                                    callee_name=method_name,
                                    file=rel_file,
                                    line_start=node.start_point[0] + 1,
                                    line_end=node.end_point[0] + 1,
                                    raw_expression=_text(node, src).splitlines()[0].strip(),
                                )
                            )
                        # Case 4: Same-service subpackage call (`money.Sum(...)`, `validator.ValidationErrorResponse(...)`)
                        elif operand.type == "identifier" and op_text in known_subpackages:
                            result.raw_local_calls.append(
                                RawLocalCall(
                                    caller_id=caller_id,
                                    caller_service=service_name,
                                    caller_package=op_text,
                                    receiver_type=None,
                                    callee_name=method_name,
                                    file=rel_file,
                                    line_start=node.start_point[0] + 1,
                                    line_end=node.end_point[0] + 1,
                                    raw_expression=_text(node, src).splitlines()[0].strip(),
                                )
                            )
                        # Case 5: Record server registration `pb.RegisterXServer(...)`
                        elif re.match(r"^Register([A-Za-z0-9_]+)Server$", method_name):
                            reg_m = re.match(r"^Register([A-Za-z0-9_]+)Server$", method_name)
                            if reg_m:
                                registered_proto_services.add(reg_m.group(1))

                elif fn_node.type == "identifier":
                    callee = _text(fn_node, src).strip()
                    result.raw_local_calls.append(
                        RawLocalCall(
                            caller_id=caller_id,
                            caller_service=service_name,
                            caller_package=pkg_key,
                            receiver_type=None,
                            callee_name=callee,
                            file=rel_file,
                            line_start=node.start_point[0] + 1,
                            line_end=node.end_point[0] + 1,
                            raw_expression=_text(node, src).splitlines()[0].strip(),
                        )
                    )

        for child in node.named_children:
            self._walk_go_body(
                node=child,
                src=src,
                rel_file=rel_file,
                pkg_key=pkg_key,
                caller_id=caller_id,
                service_name=service_name,
                local_grpc_stubs=local_grpc_stubs,
                local_var_types=local_var_types,
                string_vars=string_vars,
                known_subpackages=known_subpackages,
                registered_proto_services=registered_proto_services,
                methods_by_struct_and_name=methods_by_struct_and_name,
                result=result,
            )
