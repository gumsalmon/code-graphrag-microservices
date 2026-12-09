"""Deterministic Tree-sitter Java / Spring Boot / YAML Gateway / JPA Graph Builder.

Extracts a multi-service Code Knowledge Graph from Spring Boot microservices:
- Classes, Interfaces, Java Records, Enums (including nested types) and their methods
- Spring REST endpoints (@GetMapping/@PostMapping/@PutMapping/@DeleteMapping/@PatchMapping/@RequestMapping)
  with @RequestParam (declared vs effective required, defaultValue), @PathVariable, @RequestBody
- Cross-service WebClient REST invocations (INVOKES_API) with field hostname resolution,
  path template matching, and explicit assumption/unresolved tracking
- Intra-service CALLS (fields, local vars, parameters, lambda-inferred types, unqualified calls,
  overload disambiguation, per-call ReactiveCircuitBreaker/fallback association)
- JPA @Entity / @Table DBEntity nodes and Spring Data JpaRepository ACCESSES_DB links
- Spring Cloud Gateway YAML routes (GatewayRoute + ROUTES_TO) with line provenance

No hardcoded method names or target edges; unresolved expressions are preserved explicitly.
"""
from __future__ import annotations

import argparse
import json
import re
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import tree_sitter_java as tsjava
import yaml
from tree_sitter import Language, Node, Parser

from .schema import (
    ClassNode,
    DBEntityNode,
    DependencyEdge,
    EndpointNode,
    GatewayRouteNode,
    GraphMetadata,
    KnowledgeGraph,
    MethodNode,
    PathParameter,
    QueryParameter,
    ServiceNode,
    StructuralEdge,
    UnresolvedItem,
)

JAVA_LANGUAGE = Language(tsjava.language())

SPRING_HTTP_ANNOTATIONS: Dict[str, Optional[str]] = {
    "GetMapping": "GET",
    "PostMapping": "POST",
    "PutMapping": "PUT",
    "DeleteMapping": "DELETE",
    "PatchMapping": "PATCH",
    "RequestMapping": None,
}

SPRING_DATA_CRUD_METHODS: Dict[str, Tuple[str, List[str], str]] = {
    # method_name -> (db_operation, generic_param_templates, return_type_template)
    "findById": ("READ", ["{ID}"], "Optional<{ENTITY}>"),
    "findAll": ("READ", [], "List<{ENTITY}>"),
    "findAllById": ("READ", ["Iterable<{ID}>"], "List<{ENTITY}>"),
    "getReferenceById": ("READ", ["{ID}"], "{ENTITY}"),
    "existsById": ("READ", ["{ID}"], "boolean"),
    "count": ("READ", [], "long"),
    "save": ("WRITE", ["{ENTITY}"], "{ENTITY}"),
    "saveAll": ("WRITE", ["Iterable<{ENTITY}>"], "List<{ENTITY}>"),
    "saveAndFlush": ("WRITE", ["{ENTITY}"], "{ENTITY}"),
    "delete": ("WRITE", ["{ENTITY}"], "void"),
    "deleteById": ("WRITE", ["{ID}"], "void"),
    "deleteAll": ("WRITE", [], "void"),
}

WEBCLIENT_HTTP_METHODS = frozenset({"get", "post", "put", "delete", "patch"})

STANDARD_JDK_TYPES = frozenset({
    "String", "Object", "Integer", "Long", "Boolean", "Double", "Float", "Character",
    "Byte", "Short", "List", "Set", "Map", "Collection", "Optional", "Stream", "Mono",
    "Flux", "Logger", "LoggerFactory", "Arrays", "Collections", "Objects", "Math",
    "System", "Collectors", "Function", "Predicate", "Consumer", "Supplier",
})


@dataclass
class _FieldInfo:
    name: str
    type_name: str
    type_fqn: str
    string_initializer: Optional[str] = None
    has_setter: bool = False
    column_name: Optional[str] = None


@dataclass
class _TypeContext:
    service: str
    package_name: str
    fqn: str
    simple_name: str
    kind: str
    file: str
    line_start: int
    line_end: int
    annotations: List[str] = field(default_factory=list)
    super_types: List[str] = field(default_factory=list)
    class_request_prefix: str = ""
    imports: Dict[str, str] = field(default_factory=dict)
    wildcard_imports: List[str] = field(default_factory=list)
    fields: Dict[str, _FieldInfo] = field(default_factory=dict)
    record_components: Dict[str, str] = field(default_factory=dict)
    jpa_entity_table: Optional[str] = None
    jpa_repository_entity: Optional[Tuple[str, str]] = None  # (entity_simple_or_fqn, id_type)
    ast_node: Optional[Node] = None
    source_bytes: bytes = b""


@dataclass
class _RawWebClientCall:
    caller_id: str
    service: str
    class_fqn: str
    http_method: str
    uri_node: Node
    file: str
    line_start: int
    line_end: int
    raw_expression: str
    type_ctx: _TypeContext


@dataclass
class _RawMethodCall:
    caller_id: str
    caller_service: str
    caller_class_fqn: str
    receiver_expr: Optional[str]
    receiver_type_fqn: Optional[str]
    method_name: str
    arg_count: int
    arg_types: List[Optional[str]]
    has_circuit_breaker: bool
    fallback_method: Optional[str]
    file: str
    line_start: int
    line_end: int
    raw_expression: str


def normalize_path(path: str) -> str:
    cleaned = path.strip()
    if not cleaned:
        return "/"
    if not cleaned.startswith("/"):
        cleaned = "/" + cleaned
    cleaned = re.sub(r"/{2,}", "/", cleaned)
    if len(cleaned) > 1 and cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    return cleaned


def join_paths(prefix: str, suffix: str) -> str:
    p = prefix.strip()
    s = suffix.strip()
    if not p and not s:
        return "/"
    if not p:
        return normalize_path(s)
    if not s:
        return normalize_path(p)
    return normalize_path(p.rstrip("/") + "/" + s.lstrip("/"))


def path_templates_match(client_path: str, provider_path: str) -> bool:
    """Match normalized REST paths supporting Spring {var} placeholders and '*' wildcards."""
    c_norm = normalize_path(client_path)
    p_norm = normalize_path(provider_path)
    if c_norm == p_norm:
        return True
    c_segs = [s for s in c_norm.split("/") if s]
    p_segs = [s for s in p_norm.split("/") if s]
    if len(c_segs) != len(p_segs):
        return False
    for c_seg, p_seg in zip(c_segs, p_segs):
        if c_seg == p_seg:
            continue
        if p_seg == "*" or c_seg == "*":
            continue
        if (p_seg.startswith("{") and p_seg.endswith("}")) and (
            (c_seg.startswith("{") and c_seg.endswith("}")) or c_seg != ""
        ):
            continue
        return False
    return True


def strip_generic(type_name: str) -> str:
    return type_name.split("<", 1)[0].strip()


def simple_type_name(type_name: str) -> str:
    base = strip_generic(type_name)
    return base.rsplit(".", 1)[-1]


def unwrap_generic_arg(type_name: str) -> Optional[str]:
    """Extract first generic type argument, e.g., Mono<OwnerDetails> -> OwnerDetails."""
    m = re.match(r"^[A-Za-z0-9_.$]+\s*<\s*(.+)\s*>$", type_name.strip())
    if not m:
        return None
    inner = m.group(1).strip()
    # Split top-level comma if multiple args (e.g. Map<K, V>)
    depth = 0
    for idx, ch in enumerate(inner):
        if ch == "<":
            depth += 1
        elif ch == ">":
            depth -= 1
        elif ch == "," and depth == 0:
            return inner[:idx].strip()
    return inner


def _is_type_compatible(arg_type: Optional[str], param_type: str) -> bool:
    if arg_type is None:
        return True
    a = arg_type.strip()
    p = param_type.strip()
    if a == p:
        return True
    a_simple = simple_type_name(a)
    p_simple = simple_type_name(p)
    if a_simple == p_simple or p_simple == "Object":
        return True
    if a == "null":
        return p_simple not in {"int", "long", "boolean", "double", "float", "char", "byte", "short"}
    compat_map = {
        "String": {"String", "CharSequence", "Object"},
        "int": {"int", "Integer", "long", "Long", "Number", "Object"},
        "Integer": {"int", "Integer", "long", "Long", "Number", "Object"},
        "long": {"long", "Long", "Number", "Object"},
        "boolean": {"boolean", "Boolean", "Object"},
        "Boolean": {"boolean", "Boolean", "Object"},
        "double": {"double", "Double", "Number", "Object"},
        "List": {"List", "Collection", "Iterable", "Object"},
        "Set": {"Set", "Collection", "Iterable", "Object"},
    }
    return p_simple in compat_map.get(a_simple, set())


def infer_service_from_path(rel_path: str) -> str:
    """Infer microservice name from directory convention (e.g. spring-petclinic-<svc>/...)."""
    parts = rel_path.replace("\\", "/").split("/")
    for part in parts:
        if part.startswith("spring-petclinic-"):
            return part[len("spring-petclinic-"):]
        if part.endswith("-service") or part == "api-gateway":
            return part
    return parts[0] if len(parts) > 1 else "unknown-service"


def _node_text(node: Node, source_bytes: bytes) -> str:
    return source_bytes[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _unquote_java_string(raw: str) -> Optional[str]:
    s = raw.strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        inner = s[1:-1]
        return inner.replace('\\"', '"').replace("\\\\", "\\")
    return None


def _parse_annotation(ann_node: Node, source_bytes: bytes) -> Tuple[str, Dict[str, str]]:
    """Parse Java annotation node into (simple_name, {key: raw_value})."""
    name_node = ann_node.child_by_field_name("name")
    ann_name = simple_type_name(_node_text(name_node, source_bytes)) if name_node else ""
    args: Dict[str, str] = {}
    arg_list = ann_node.child_by_field_name("arguments")
    if arg_list is None:
        return ann_name, args
    for child in arg_list.named_children:
        if child.type == "element_value_pair":
            k_node = child.child_by_field_name("key")
            v_node = child.child_by_field_name("value")
            if k_node and v_node:
                args[_node_text(k_node, source_bytes).strip()] = _node_text(v_node, source_bytes).strip()
        else:
            args["value"] = _node_text(child, source_bytes).strip()
    return ann_name, args


def _extract_annotations(node: Node, source_bytes: bytes) -> List[Tuple[str, Dict[str, str]]]:
    result: List[Tuple[str, Dict[str, str]]] = []
    for child in node.children:
        if child.type == "modifiers":
            for mod in child.named_children:
                if mod.type in ("marker_annotation", "annotation"):
                    result.append(_parse_annotation(mod, source_bytes))
    return result


def _extract_string_or_first_array_string(raw_val: str) -> Optional[str]:
    v = raw_val.strip()
    unq = _unquote_java_string(v)
    if unq is not None:
        return unq
    if v.startswith("{") and v.endswith("}"):
        inner = v[1:-1].strip()
        first = inner.split(",", 1)[0].strip()
        return _unquote_java_string(first)
    return None


def _infer_db_operation(method_name: str) -> str:
    lower = method_name.lower()
    if lower.startswith(("find", "get", "read", "query", "count", "exists", "list", "select")):
        return "READ"
    if lower.startswith(("save", "insert", "create", "update", "delete", "remove", "merge")):
        return "WRITE"
    return "UNKNOWN"


class JavaSpringGraphBuilder:
    """Builds a deterministic KnowledgeGraph across multiple Java/Spring Boot microservices."""

    def __init__(
        self,
        system: str = "spring-petclinic-microservices",
        repository: str = "https://github.com/spring-petclinic/spring-petclinic-microservices",
        commit_sha: str = "",
        config_commit_sha: Optional[str] = None,
    ) -> None:
        self.system = system
        self.repository = repository
        self.commit_sha = commit_sha
        self.config_commit_sha = config_commit_sha
        self.parser = Parser(JAVA_LANGUAGE)

    def build_from_directory(
        self,
        source_root: Path,
        service_dirs: List[str],
        yaml_files: Optional[List[Tuple[Path, str, str]]] = None,
        snapshot_kind: str = "baseline",
        patch_id: Optional[str] = None,
    ) -> KnowledgeGraph:
        """Build graph from a clean repository checkout for the specified service directories.

        yaml_files: optional list of (abs_path, rel_display_path, owning_service_name)
        """
        java_inputs: List[Tuple[Path, str, str]] = []
        service_roots: Dict[str, str] = {}
        for svc_dir in sorted(service_dirs):
            abs_dir = source_root / svc_dir
            if not abs_dir.is_dir():
                raise FileNotFoundError(f"Service directory not found: {abs_dir}")
            svc_name = infer_service_from_path(svc_dir)
            service_roots[svc_name] = svc_dir.replace("\\", "/")
            java_src = abs_dir / "src" / "main" / "java"
            if not java_src.is_dir():
                raise FileNotFoundError(f"Java source directory not found: {java_src}")
            for java_file in sorted(java_src.rglob("*.java")):
                rel = java_file.relative_to(source_root).as_posix()
                java_inputs.append((java_file, rel, svc_name))

        return self.build_from_files(
            java_files=java_inputs,
            service_roots=service_roots,
            yaml_files=yaml_files or [],
            snapshot_kind=snapshot_kind,
            patch_id=patch_id,
        )

    def build_from_files(
        self,
        java_files: List[Tuple[Path, str, str]],
        service_roots: Optional[Dict[str, str]] = None,
        yaml_files: Optional[List[Tuple[Path, str, str]]] = None,
        snapshot_kind: str = "baseline",
        patch_id: Optional[str] = None,
    ) -> KnowledgeGraph:
        """Build graph from explicit (abs_path, rel_path, service_name) tuples."""
        types_by_fqn: Dict[str, _TypeContext] = {}
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]] = {}
        methods_by_id: Dict[str, MethodNode] = {}
        methods_by_class: Dict[str, List[MethodNode]] = {}
        endpoints: List[EndpointNode] = []
        db_entities_by_class: Dict[str, DBEntityNode] = {}
        raw_webclient_calls: List[_RawWebClientCall] = []
        raw_method_calls: List[_RawMethodCall] = []
        unresolved: List[UnresolvedItem] = []
        services_seen: Set[str] = set(service_roots.keys() if service_roots else [])

        # Pass 1: Parse all Java files -> classes/interfaces/records, fields, methods, endpoints, DBEntities
        for abs_path, rel_path, service_name in sorted(java_files, key=lambda t: t[1]):
            services_seen.add(service_name)
            source_bytes = abs_path.read_bytes().replace(b"\r\n", b"\n")
            tree = self.parser.parse(source_bytes)
            root = tree.root_node

            package_name = ""
            imports: Dict[str, str] = {}
            wildcard_imports: List[str] = []
            for child in root.named_children:
                if child.type == "package_declaration":
                    pkg_text = _node_text(child, source_bytes)
                    m = re.search(r"package\s+([A-Za-z0-9_.]+)\s*;", pkg_text)
                    if m:
                        package_name = m.group(1)
                elif child.type == "import_declaration":
                    imp_text = _node_text(child, source_bytes).strip()
                    if "static " in imp_text:
                        continue
                    m = re.search(r"import\s+([A-Za-z0-9_.*]+)\s*;", imp_text)
                    if m:
                        target = m.group(1)
                        if target.endswith(".*"):
                            wildcard_imports.append(target[:-2])
                        else:
                            imports[target.rsplit(".", 1)[-1]] = target

            self._collect_types(
                parent_node=root,
                service=service_name,
                package_name=package_name,
                enclosing_fqn=None,
                rel_path=rel_path,
                imports=imports,
                wildcard_imports=wildcard_imports,
                source_bytes=source_bytes,
                types_by_fqn=types_by_fqn,
                types_by_service_and_simple=types_by_service_and_simple,
            )

        # Pass 1b: Resolve field FQNs, JPA entities/repositories, methods, and REST endpoints
        for tctx in types_by_fqn.values():
            self._extract_type_members(
                tctx=tctx,
                types_by_fqn=types_by_fqn,
                types_by_service_and_simple=types_by_service_and_simple,
                methods_by_id=methods_by_id,
                methods_by_class=methods_by_class,
                endpoints=endpoints,
                db_entities_by_class=db_entities_by_class,
            )

        # Link JPA Repository interfaces -> DBEntities & explicit repository methods -> ACCESSES_DB
        structural_edges: List[StructuralEdge] = []
        repo_to_db: Dict[str, Tuple[DBEntityNode, str, str]] = {}  # repo_fqn -> (db_entity, entity_simple, id_type)
        for tctx in types_by_fqn.values():
            if tctx.jpa_repository_entity is None:
                continue
            entity_raw, id_type = tctx.jpa_repository_entity
            entity_fqn = self._resolve_type_fqn(
                entity_raw, tctx, types_by_fqn, types_by_service_and_simple
            )
            db_ent = db_entities_by_class.get(entity_fqn)
            if db_ent is None:
                unresolved.append(
                    UnresolvedItem(
                        service=tctx.service,
                        file=tctx.file,
                        line_start=tctx.line_start,
                        line_end=tctx.line_end,
                        kind="jpa_repository",
                        expression=f"{tctx.simple_name} extends JpaRepository<{entity_raw}, {id_type}>",
                        reason=f"Target JPA @Entity class '{entity_fqn}' not found in analyzed scope",
                    )
                )
                continue
            repo_to_db[tctx.fqn] = (db_ent, simple_type_name(entity_raw), id_type)
            for mnode in methods_by_class.get(tctx.fqn, []):
                op = _infer_db_operation(mnode.method_name)
                structural_edges.append(
                    StructuralEdge(
                        source_id=mnode.id,
                        target_id=db_ent.id,
                        source_label="Method",
                        target_label="DBEntity",
                        type="ACCESSES_DB",
                        properties={
                            "operation": op,
                            "table_name": db_ent.table_name,
                            "file": mnode.file,
                            "line_start": mnode.line_start,
                            "line_end": mnode.line_end,
                        },
                    )
                )

        # Pass 2: Extract method body invocations (WebClient calls + intra-service CALLS)
        for tctx in types_by_fqn.values():
            self._extract_calls_in_type(
                tctx=tctx,
                types_by_fqn=types_by_fqn,
                types_by_service_and_simple=types_by_service_and_simple,
                methods_by_class=methods_by_class,
                raw_webclient_calls=raw_webclient_calls,
                raw_method_calls=raw_method_calls,
                unresolved=unresolved,
            )

        # Pass 3: Resolve WebClient calls -> INVOKES_API edges
        edges: List[DependencyEdge] = []
        edge_dedup: Set[Tuple[str, str, str, Optional[str], Optional[str]]] = set()

        for wc in raw_webclient_calls:
            resolved_edge = self._resolve_webclient_call(wc, endpoints, unresolved)
            if resolved_edge is not None:
                key = (
                    resolved_edge.type,
                    resolved_edge.source_id,
                    resolved_edge.target_id,
                    resolved_edge.http_method,
                    resolved_edge.normalized_path,
                )
                if key not in edge_dedup:
                    edge_dedup.add(key)
                    edges.append(resolved_edge)

        # Pass 4: Resolve intra-service method calls -> CALLS edges (including inherited JpaRepository CRUD)
        for mc in raw_method_calls:
            target_method = self._resolve_method_call(
                mc=mc,
                types_by_fqn=types_by_fqn,
                methods_by_id=methods_by_id,
                methods_by_class=methods_by_class,
                repo_to_db=repo_to_db,
                structural_edges=structural_edges,
                unresolved=unresolved,
            )
            if target_method is None:
                continue
            if target_method.id == mc.caller_id:
                continue
            key = ("CALLS", mc.caller_id, target_method.id, None, None)
            if key in edge_dedup:
                continue
            edge_dedup.add(key)
            edges.append(
                DependencyEdge(
                    source_id=mc.caller_id,
                    target_id=target_method.id,
                    type="CALLS",
                    source_service=mc.caller_service,
                    target_service=target_method.service,
                    has_circuit_breaker=mc.has_circuit_breaker,
                    fallback_method=mc.fallback_method,
                    resolution_status="resolved",
                    assumptions=(
                        ["Spring Data JpaRepository inherited CRUD method materialized from interface supertype"]
                        if target_method.is_inherited_framework
                        else []
                    ),
                    evidence={
                        "file": mc.file,
                        "line_start": mc.line_start,
                        "line_end": mc.line_end,
                        "raw_expression": mc.raw_expression,
                    },
                )
            )

        # Pass 5: Parse Spring Cloud Gateway YAML routes -> GatewayRoute + ROUTES_TO
        gateway_routes: List[GatewayRouteNode] = []
        for yml_abs, yml_rel, owning_service in yaml_files or []:
            services_seen.add(owning_service)
            parsed_routes, route_edges, route_unresolved = self._parse_gateway_yaml(
                yml_abs=yml_abs,
                yml_rel=yml_rel,
                owning_service=owning_service,
                known_services=services_seen,
            )
            gateway_routes.extend(parsed_routes)
            structural_edges.extend(route_edges)
            unresolved.extend(route_unresolved)

        # Deduplicate structural edges deterministically
        seen_struct: Set[Tuple[str, str, str, str, str]] = set()
        dedup_struct: List[StructuralEdge] = []
        for se in structural_edges:
            sk = (se.type, se.source_label, se.source_id, se.target_label, se.target_id)
            if sk not in seen_struct:
                seen_struct.add(sk)
                dedup_struct.append(se)

        service_nodes = [
            ServiceNode(
                name=svc,
                protocol="REST",
                language="java",
                root_path=(service_roots or {}).get(svc, svc),
            )
            for svc in sorted(services_seen)
        ]
        class_nodes = [
            ClassNode(
                fqn=t.fqn,
                name=t.simple_name,
                service=t.service,
                kind=t.kind,
                file=t.file,
                line_start=t.line_start,
                line_end=t.line_end,
                annotations=t.annotations,
                super_types=t.super_types,
            )
            for t in types_by_fqn.values()
        ]
        metadata = GraphMetadata(
            schema_version="code-graphrag/2.0",
            system=self.system,
            protocol="REST",
            repository=self.repository,
            commit_sha=self.commit_sha,
            config_commit_sha=self.config_commit_sha,
            snapshot_kind=snapshot_kind,
            patch_id=patch_id,
            languages=["java"],
            services=sorted(services_seen),
        )
        return KnowledgeGraph(
            metadata=metadata,
            services=service_nodes,
            classes=class_nodes,
            methods=list(methods_by_id.values()),
            endpoints=endpoints,
            gateway_routes=gateway_routes,
            db_entities=list(db_entities_by_class.values()),
            edges=edges,
            structural_edges=dedup_struct,
            unresolved=unresolved,
        )

    def _collect_types(
        self,
        parent_node: Node,
        service: str,
        package_name: str,
        enclosing_fqn: Optional[str],
        rel_path: str,
        imports: Dict[str, str],
        wildcard_imports: List[str],
        source_bytes: bytes,
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
    ) -> None:
        kind_map = {
            "class_declaration": "class",
            "interface_declaration": "interface",
            "record_declaration": "record",
            "enum_declaration": "enum",
        }
        for child in parent_node.named_children:
            if child.type not in kind_map:
                continue
            name_node = child.child_by_field_name("name")
            if name_node is None:
                continue
            simple_name = _node_text(name_node, source_bytes).strip()
            if enclosing_fqn:
                fqn = f"{enclosing_fqn}${simple_name}"
            elif package_name:
                fqn = f"{package_name}.{simple_name}"
            else:
                fqn = simple_name

            anns = _extract_annotations(child, source_bytes)
            ann_names = [a[0] for a in anns]
            class_prefix = ""
            jpa_table: Optional[str] = None
            is_entity = False
            for ann_name, ann_args in anns:
                if ann_name == "RequestMapping":
                    val = ann_args.get("value") or ann_args.get("path")
                    if val:
                        extracted = _extract_string_or_first_array_string(val)
                        if extracted:
                            class_prefix = extracted
                elif ann_name == "Entity":
                    is_entity = True
                elif ann_name == "Table":
                    tbl = ann_args.get("name")
                    if tbl:
                        jpa_table = _unquote_java_string(tbl)
            if is_entity and not jpa_table:
                jpa_table = simple_name.lower()

            super_types: List[str] = []
            jpa_repo_entity: Optional[Tuple[str, str]] = None
            for sub in child.named_children:
                if sub.type in ("superclass", "super_interfaces", "extends_interfaces"):
                    txt = _node_text(sub, source_bytes)
                    # Strip leading extends/implements
                    cleaned = re.sub(r"^\s*(extends|implements)\s+", "", txt).strip()
                    super_types.append(cleaned)
                    repo_match = re.search(
                        r"(?:JpaRepository|CrudRepository|PagingAndSortingRepository|ListCrudRepository)\s*<\s*([A-Za-z0-9_.$]+)\s*,\s*([A-Za-z0-9_.$]+)\s*>",
                        cleaned,
                    )
                    if repo_match:
                        jpa_repo_entity = (repo_match.group(1), repo_match.group(2))

            record_components: Dict[str, str] = {}
            if child.type == "record_declaration":
                params_node = child.child_by_field_name("parameters")
                if params_node:
                    for fp in params_node.named_children:
                        if fp.type == "formal_parameter":
                            t_node = fp.child_by_field_name("type")
                            n_node = fp.child_by_field_name("name")
                            if t_node and n_node:
                                record_components[_node_text(n_node, source_bytes).strip()] = _node_text(
                                    t_node, source_bytes
                                ).strip()

            tctx = _TypeContext(
                service=service,
                package_name=package_name,
                fqn=fqn,
                simple_name=simple_name,
                kind=kind_map[child.type],
                file=rel_path,
                line_start=child.start_point[0] + 1,
                line_end=child.end_point[0] + 1,
                annotations=ann_names,
                super_types=super_types,
                class_request_prefix=class_prefix,
                imports=imports,
                wildcard_imports=wildcard_imports,
                record_components=record_components,
                jpa_entity_table=jpa_table if is_entity else None,
                jpa_repository_entity=jpa_repo_entity,
                ast_node=child,
                source_bytes=source_bytes,
            )
            types_by_fqn[fqn] = tctx
            types_by_service_and_simple.setdefault((service, simple_name), []).append(tctx)

            body_node = child.child_by_field_name("body")
            if body_node is not None:
                self._collect_types(
                    parent_node=body_node,
                    service=service,
                    package_name=package_name,
                    enclosing_fqn=fqn,
                    rel_path=rel_path,
                    imports=imports,
                    wildcard_imports=wildcard_imports,
                    source_bytes=source_bytes,
                    types_by_fqn=types_by_fqn,
                    types_by_service_and_simple=types_by_service_and_simple,
                )

    def _resolve_type_fqn(
        self,
        raw_type: str,
        tctx: _TypeContext,
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
    ) -> str:
        base = strip_generic(raw_type)
        if "." in base and base in types_by_fqn:
            return base
        simple = simple_type_name(base)
        if simple in tctx.imports:
            return tctx.imports[simple]
        # Same package
        same_pkg = f"{tctx.package_name}.{simple}" if tctx.package_name else simple
        if same_pkg in types_by_fqn:
            return same_pkg
        # Nested inside same class
        nested = f"{tctx.fqn}${simple}"
        if nested in types_by_fqn:
            return nested
        # Wildcard imports
        for pkg in tctx.wildcard_imports:
            cand = f"{pkg}.{simple}"
            if cand in types_by_fqn:
                return cand
        # Unique match in same service
        cands = types_by_service_and_simple.get((tctx.service, simple), [])
        if len(cands) == 1:
            return cands[0].fqn
        return base

    def _extract_type_members(
        self,
        tctx: _TypeContext,
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
        methods_by_id: Dict[str, MethodNode],
        methods_by_class: Dict[str, List[MethodNode]],
        endpoints: List[EndpointNode],
        db_entities_by_class: Dict[str, DBEntityNode],
    ) -> None:
        if tctx.ast_node is None:
            return
        body = tctx.ast_node.child_by_field_name("body")
        if body is None:
            return

        src = tctx.source_bytes
        columns: List[str] = []

        # Collect fields
        for member in body.named_children:
            if member.type == "field_declaration":
                t_node = member.child_by_field_name("type")
                if t_node is None:
                    continue
                f_type = _node_text(t_node, src).strip()
                f_fqn = self._resolve_type_fqn(f_type, tctx, types_by_fqn, types_by_service_and_simple)
                anns = _extract_annotations(member, src)
                col_name: Optional[str] = None
                for an, aargs in anns:
                    if an == "Column" and "name" in aargs:
                        col_name = _unquote_java_string(aargs["name"])
                for decl in member.named_children:
                    if decl.type == "variable_declarator":
                        n_node = decl.child_by_field_name("name")
                        v_node = decl.child_by_field_name("value")
                        if n_node is None:
                            continue
                        fname = _node_text(n_node, src).strip()
                        str_init = _unquote_java_string(_node_text(v_node, src)) if v_node else None
                        tctx.fields[fname] = _FieldInfo(
                            name=fname,
                            type_name=f_type,
                            type_fqn=f_fqn,
                            string_initializer=str_init,
                            column_name=col_name,
                        )
                        if col_name:
                            columns.append(col_name)

        # Also register record components as accessible fields
        for comp_name, comp_type in tctx.record_components.items():
            comp_fqn = self._resolve_type_fqn(comp_type, tctx, types_by_fqn, types_by_service_and_simple)
            tctx.fields.setdefault(
                comp_name,
                _FieldInfo(name=comp_name, type_name=comp_type, type_fqn=comp_fqn),
            )

        if tctx.jpa_entity_table:
            db_entities_by_class[tctx.fqn] = DBEntityNode(
                id=f"{tctx.service}::db::{tctx.jpa_entity_table}",
                service=tctx.service,
                table_name=tctx.jpa_entity_table,
                entity_class_fqn=tctx.fqn,
                columns=sorted(set(columns)),
                file=tctx.file,
                line_start=tctx.line_start,
                line_end=tctx.line_end,
            )

        # Collect methods
        for member in body.named_children:
            if member.type != "method_declaration":
                continue
            m_name_node = member.child_by_field_name("name")
            params_node = member.child_by_field_name("parameters")
            ret_node = member.child_by_field_name("type")
            if m_name_node is None:
                continue
            m_name = _node_text(m_name_node, src).strip()
            ret_type = _node_text(ret_node, src).strip() if ret_node else "void"

            param_types: List[str] = []
            query_params: List[QueryParameter] = []
            path_params: List[PathParameter] = []
            req_body_type: Optional[str] = None

            if params_node:
                for p in params_node.named_children:
                    if p.type not in ("formal_parameter", "spread_parameter"):
                        continue
                    pt_node = p.child_by_field_name("type")
                    pn_node = p.child_by_field_name("name")
                    pt_str = _node_text(pt_node, src).strip() if pt_node else "Object"
                    if p.type == "spread_parameter":
                        pt_str = pt_str + "..."
                    pn_str = _node_text(pn_node, src).strip() if pn_node else ""
                    param_types.append(pt_str)

                    for pan, pargs in _extract_annotations(p, src):
                        if pan == "RequestParam":
                            qp_name = (
                                _unquote_java_string(pargs.get("value", ""))
                                or _unquote_java_string(pargs.get("name", ""))
                                or pn_str
                            )
                            decl_req: Optional[bool] = None
                            if "required" in pargs:
                                decl_req = pargs["required"].strip().lower() == "true"
                            def_val: Optional[str] = None
                            if "defaultValue" in pargs:
                                def_val = _unquote_java_string(pargs["defaultValue"])
                                if def_val is None:
                                    def_val = pargs["defaultValue"].strip()
                            eff_req = False if (def_val is not None or decl_req is False) else True
                            query_params.append(
                                QueryParameter(
                                    name=qp_name,
                                    type=pt_str,
                                    declared_required=decl_req,
                                    effective_required=eff_req,
                                    default_value=def_val,
                                )
                            )
                        elif pan == "PathVariable":
                            pv_name = (
                                _unquote_java_string(pargs.get("value", ""))
                                or _unquote_java_string(pargs.get("name", ""))
                                or pn_str
                            )
                            path_params.append(PathParameter(name=pv_name, type=pt_str))
                        elif pan == "RequestBody":
                            req_body_type = pt_str

            # Detect simple setters for field assumption tracking
            if m_name.startswith("set") and len(m_name) > 3 and len(param_types) == 1:
                field_guess = m_name[3].lower() + m_name[4:]
                if field_guess in tctx.fields:
                    tctx.fields[field_guess].has_setter = True

            anns = _extract_annotations(member, src)
            method_id = f"{tctx.service}::{tctx.fqn}#{m_name}({','.join(param_types)})"
            mnode = MethodNode(
                id=method_id,
                service=tctx.service,
                class_fqn=tctx.fqn,
                method_name=m_name,
                parameter_types=param_types,
                return_type=ret_type,
                file=tctx.file,
                line_start=member.start_point[0] + 1,
                line_end=member.end_point[0] + 1,
                annotations=[a[0] for a in anns],
                is_inherited_framework=False,
                provenance="ast_explicit",
            )
            methods_by_id[method_id] = mnode
            methods_by_class.setdefault(tctx.fqn, []).append(mnode)

            # Check Spring HTTP endpoint annotations
            for an, aargs in anns:
                if an not in SPRING_HTTP_ANNOTATIONS:
                    continue
                http_method = SPRING_HTTP_ANNOTATIONS[an]
                if http_method is None:
                    raw_m = aargs.get("method", "")
                    m_match = re.search(r"(GET|POST|PUT|DELETE|PATCH)", raw_m)
                    http_method = m_match.group(1) if m_match else "GET"
                sub_path = ""
                raw_p = aargs.get("value") or aargs.get("path")
                if raw_p:
                    sub_path = _extract_string_or_first_array_string(raw_p) or ""
                norm_path = join_paths(tctx.class_request_prefix, sub_path)
                ep_id = f"{tctx.service}::REST::{http_method}::{norm_path}"
                endpoints.append(
                    EndpointNode(
                        id=ep_id,
                        handler_id=method_id,
                        service=tctx.service,
                        protocol="REST",
                        http_method=http_method,
                        normalized_path=norm_path,
                        query_parameters=query_params,
                        path_parameters=path_params,
                        request_body_type=req_body_type,
                        response_type=ret_type,
                        file=tctx.file,
                        line_start=mnode.line_start,
                        line_end=mnode.line_end,
                        raw_expression=_node_text(member, src).splitlines()[0].strip(),
                    )
                )

    def _extract_calls_in_type(
        self,
        tctx: _TypeContext,
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
        methods_by_class: Dict[str, List[MethodNode]],
        raw_webclient_calls: List[_RawWebClientCall],
        raw_method_calls: List[_RawMethodCall],
        unresolved: List[UnresolvedItem],
    ) -> None:
        if tctx.ast_node is None:
            return
        body = tctx.ast_node.child_by_field_name("body")
        if body is None:
            return
        src = tctx.source_bytes

        for member in body.named_children:
            if member.type != "method_declaration":
                continue
            m_name_node = member.child_by_field_name("name")
            params_node = member.child_by_field_name("parameters")
            m_body = member.child_by_field_name("body")
            if m_name_node is None or m_body is None:
                continue
            m_name = _node_text(m_name_node, src).strip()
            param_types: List[str] = []
            local_types: Dict[str, str] = {}
            if params_node:
                for p in params_node.named_children:
                    if p.type not in ("formal_parameter", "spread_parameter"):
                        continue
                    pt = _node_text(p.child_by_field_name("type"), src).strip()
                    if p.type == "spread_parameter":
                        pt += "..."
                    pn_node = p.child_by_field_name("name")
                    param_types.append(pt)
                    if pn_node:
                        local_types[_node_text(pn_node, src).strip()] = pt

            caller_id = f"{tctx.service}::{tctx.fqn}#{m_name}({','.join(param_types)})"

            # Collect local variable declarations in this method
            self._collect_local_vars(m_body, src, local_types)

            # Walk AST for method_invocation nodes
            self._walk_invocations(
                node=m_body,
                caller_id=caller_id,
                tctx=tctx,
                local_types=local_types,
                types_by_fqn=types_by_fqn,
                types_by_service_and_simple=types_by_service_and_simple,
                methods_by_class=methods_by_class,
                raw_webclient_calls=raw_webclient_calls,
                raw_method_calls=raw_method_calls,
                unresolved=unresolved,
            )

    def _collect_local_vars(self, node: Node, src: bytes, local_types: Dict[str, str]) -> None:
        if node.type == "local_variable_declaration":
            t_node = node.child_by_field_name("type")
            if t_node is not None:
                vtype = _node_text(t_node, src).strip()
                if vtype != "var":
                    for child in node.named_children:
                        if child.type == "variable_declarator":
                            n_node = child.child_by_field_name("name")
                            if n_node:
                                local_types[_node_text(n_node, src).strip()] = vtype
        for child in node.named_children:
            self._collect_local_vars(child, src, local_types)

    def _infer_expr_type(
        self,
        expr_node: Node,
        tctx: _TypeContext,
        local_types: Dict[str, str],
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
        methods_by_class: Dict[str, List[MethodNode]],
    ) -> Optional[str]:
        src = tctx.source_bytes
        if expr_node.type == "identifier":
            name = _node_text(expr_node, src).strip()
            if name in local_types:
                return local_types[name]
            if name in tctx.fields:
                return tctx.fields[name].type_name
            return None
        if expr_node.type == "this":
            return tctx.fqn
        if expr_node.type == "string_literal":
            return "String"
        if expr_node.type == "decimal_integer_literal":
            return "int"
        if expr_node.type in ("true", "false"):
            return "boolean"
        if expr_node.type == "null_literal":
            return "null"
        if expr_node.type == "object_creation_expression":
            t_node = expr_node.child_by_field_name("type")
            return _node_text(t_node, src).strip() if t_node else None
        if expr_node.type == "field_access":
            obj = expr_node.child_by_field_name("object")
            fld = expr_node.child_by_field_name("field")
            if obj and obj.type == "this" and fld:
                fname = _node_text(fld, src).strip()
                if fname in tctx.fields:
                    return tctx.fields[fname].type_name
        if expr_node.type == "method_invocation":
            m_node = expr_node.child_by_field_name("name")
            obj_node = expr_node.child_by_field_name("object")
            if m_node is None:
                return None
            mname = _node_text(m_node, src).strip()
            recv_type = (
                self._infer_expr_type(
                    obj_node, tctx, local_types, types_by_fqn, types_by_service_and_simple, methods_by_class
                )
                if obj_node
                else tctx.fqn
            )
            if recv_type:
                recv_fqn = self._resolve_type_fqn(recv_type, tctx, types_by_fqn, types_by_service_and_simple)
                for cand in methods_by_class.get(recv_fqn, []):
                    if cand.method_name == mname:
                        return cand.return_type
                # Record accessor method (e.g. petRequest.id())
                recv_ctx = types_by_fqn.get(recv_fqn)
                if recv_ctx and mname in recv_ctx.record_components:
                    return recv_ctx.record_components[mname]
        return None

    def _detect_per_call_circuit_breaker(self, call_node: Node, src: bytes) -> Tuple[bool, Optional[str]]:
        """Check whether THIS specific call expression is directly wrapped in a ReactiveCircuitBreaker .transform(...).

        Strictly inspects the direct chained call parent of `call_node` (never sibling calls in
        the enclosing method body) to prevent false circuit-breaker attribution.
        """
        parent = call_node.parent
        # Direct fluent chain: `<call_node>.transform(it -> { ... cb.run(it, throwable -> fallback()); })`
        if parent is not None and parent.type == "method_invocation":
            parent_obj = parent.child_by_field_name("object")
            parent_name = parent.child_by_field_name("name")
            if parent_obj is not None and parent_obj.id == call_node.id and parent_name is not None:
                if _node_text(parent_name, src).strip() == "transform":
                    transform_text = _node_text(parent, src)
                    if "CircuitBreaker" in transform_text or ".run(" in transform_text:
                        fb_match = re.search(r"->\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(", transform_text)
                        # Specifically extract callback inside `.run(it, throwable -> <fallback>(...))`
                        run_match = re.search(
                            r"\.run\s*\([^,]+,\s*[A-Za-z0-9_()]+\s*->\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(",
                            transform_text,
                        )
                        fallback = run_match.group(1) if run_match else (fb_match.group(1) if fb_match else None)
                        return True, fallback
        return False, None

    def _walk_invocations(
        self,
        node: Node,
        caller_id: str,
        tctx: _TypeContext,
        local_types: Dict[str, str],
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
        methods_by_class: Dict[str, List[MethodNode]],
        raw_webclient_calls: List[_RawWebClientCall],
        raw_method_calls: List[_RawMethodCall],
        unresolved: List[UnresolvedItem],
    ) -> None:
        src = tctx.source_bytes

        # If this node is a lambda_expression inside a reactive/stream call like
        # `customersServiceClient.getOwner(ownerId).flatMap(owner -> ...)`, infer lambda param type!
        active_locals = local_types
        if node.type == "lambda_expression":
            inferred_param = self._infer_lambda_param_type(
                node, tctx, local_types, types_by_fqn, types_by_service_and_simple, methods_by_class
            )
            if inferred_param:
                active_locals = dict(local_types)
                active_locals.update(inferred_param)

        if node.type == "method_invocation":
            m_name_node = node.child_by_field_name("name")
            obj_node = node.child_by_field_name("object")
            args_node = node.child_by_field_name("arguments")
            m_name = _node_text(m_name_node, src).strip() if m_name_node else ""

            # 1) Check WebClient `.uri(...)` chain: `<webclient>.get().uri(...)`
            if m_name == "uri" and obj_node is not None and obj_node.type == "method_invocation":
                http_m_node = obj_node.child_by_field_name("name")
                http_m = _node_text(http_m_node, src).strip().lower() if http_m_node else ""
                chain_text = _node_text(obj_node, src)
                if http_m in WEBCLIENT_HTTP_METHODS and ("webClient" in chain_text or "WebClient" in chain_text):
                    uri_args = [c for c in args_node.named_children] if args_node else []
                    if uri_args:
                        raw_webclient_calls.append(
                            _RawWebClientCall(
                                caller_id=caller_id,
                                service=tctx.service,
                                class_fqn=tctx.fqn,
                                http_method=http_m.upper(),
                                uri_node=uri_args[0],
                                file=tctx.file,
                                line_start=node.start_point[0] + 1,
                                line_end=node.end_point[0] + 1,
                                raw_expression=_node_text(node, src),
                                type_ctx=tctx,
                            )
                        )

            # 2) Intra-service method invocation
            arg_nodes = [c for c in args_node.named_children] if args_node else []
            arg_types = [
                self._infer_expr_type(
                    a, tctx, active_locals, types_by_fqn, types_by_service_and_simple, methods_by_class
                )
                for a in arg_nodes
            ]
            recv_expr = _node_text(obj_node, src).strip() if obj_node else None
            recv_type_raw = (
                self._infer_expr_type(
                    obj_node, tctx, active_locals, types_by_fqn, types_by_service_and_simple, methods_by_class
                )
                if obj_node
                else tctx.fqn
            )
            recv_fqn = (
                self._resolve_type_fqn(recv_type_raw, tctx, types_by_fqn, types_by_service_and_simple)
                if recv_type_raw
                else None
            )
            if recv_fqn and recv_fqn in types_by_fqn:
                has_cb, fallback = self._detect_per_call_circuit_breaker(node, src)
                raw_method_calls.append(
                    _RawMethodCall(
                        caller_id=caller_id,
                        caller_service=tctx.service,
                        caller_class_fqn=tctx.fqn,
                        receiver_expr=recv_expr,
                        receiver_type_fqn=recv_fqn,
                        method_name=m_name,
                        arg_count=len(arg_nodes),
                        arg_types=arg_types,
                        has_circuit_breaker=has_cb,
                        fallback_method=fallback,
                        file=tctx.file,
                        line_start=node.start_point[0] + 1,
                        line_end=node.end_point[0] + 1,
                        raw_expression=_node_text(node, src),
                    )
                )

        for child in node.named_children:
            self._walk_invocations(
                node=child,
                caller_id=caller_id,
                tctx=tctx,
                local_types=active_locals,
                types_by_fqn=types_by_fqn,
                types_by_service_and_simple=types_by_service_and_simple,
                methods_by_class=methods_by_class,
                raw_webclient_calls=raw_webclient_calls,
                raw_method_calls=raw_method_calls,
                unresolved=unresolved,
            )

    def _infer_lambda_param_type(
        self,
        lambda_node: Node,
        tctx: _TypeContext,
        local_types: Dict[str, str],
        types_by_fqn: Dict[str, _TypeContext],
        types_by_service_and_simple: Dict[Tuple[str, str], List[_TypeContext]],
        methods_by_class: Dict[str, List[MethodNode]],
    ) -> Dict[str, str]:
        """Infer single-parameter lambda type from enclosing `.flatMap`/`.map`/`.forEach`/`.filter` receiver."""
        src = tctx.source_bytes
        params = lambda_node.child_by_field_name("parameters")
        if params is None or params.type != "identifier":
            return {}
        pname = _node_text(params, src).strip()
        arg_list = lambda_node.parent
        if arg_list is None or arg_list.type != "argument_list":
            return {}
        enclosing_call = arg_list.parent
        if enclosing_call is None or enclosing_call.type != "method_invocation":
            return {}
        call_name_node = enclosing_call.child_by_field_name("name")
        recv_node = enclosing_call.child_by_field_name("object")
        if call_name_node is None or recv_node is None:
            return {}
        call_name = _node_text(call_name_node, src).strip()
        if call_name not in ("flatMap", "map", "forEach", "filter", "ifPresent", "doOnNext"):
            return {}
        recv_type = self._infer_expr_type(
            recv_node, tctx, local_types, types_by_fqn, types_by_service_and_simple, methods_by_class
        )
        if not recv_type:
            return {}
        elem = unwrap_generic_arg(recv_type)
        if elem:
            return {pname: elem}
        return {}

    def _evaluate_uri_expression(
        self, uri_node: Node, tctx: _TypeContext
    ) -> Tuple[Optional[str], List[str], Optional[str]]:
        """Evaluate literal or field-concatenated URI expressions deterministically."""
        src = tctx.source_bytes
        assumptions: List[str] = []

        def eval_node(n: Node) -> Optional[str]:
            if n.type == "string_literal":
                return _unquote_java_string(_node_text(n, src))
            if n.type == "identifier":
                fname = _node_text(n, src).strip()
                finfo = tctx.fields.get(fname)
                if finfo and finfo.string_initializer is not None:
                    if finfo.has_setter:
                        assumptions.append(
                            f"Field '{fname}' resolved via default initializer '{finfo.string_initializer}'; "
                            f"setter exists and may override at runtime"
                        )
                    else:
                        assumptions.append(
                            f"Field '{fname}' resolved via default initializer '{finfo.string_initializer}'"
                        )
                    return finfo.string_initializer
                return None
            if n.type == "binary_expression":
                op_node = n.child_by_field_name("operator")
                if op_node and _node_text(op_node, src).strip() == "+":
                    left = n.child_by_field_name("left")
                    right = n.child_by_field_name("right")
                    if left and right:
                        lv = eval_node(left)
                        rv = eval_node(right)
                        if lv is not None and rv is not None:
                            return lv + rv
                return None
            if n.type == "parenthesized_expression" and n.named_children:
                return eval_node(n.named_children[0])
            return None

        resolved_uri = eval_node(uri_node)
        if resolved_uri is None:
            return None, assumptions, f"Dynamic or non-constant URI expression: {_node_text(uri_node, src)}"
        return resolved_uri, assumptions, None

    def _resolve_webclient_call(
        self,
        wc: _RawWebClientCall,
        endpoints: List[EndpointNode],
        unresolved: List[UnresolvedItem],
    ) -> Optional[DependencyEdge]:
        uri_str, assumptions, err = self._evaluate_uri_expression(wc.uri_node, wc.type_ctx)
        if err or not uri_str:
            unresolved.append(
                UnresolvedItem(
                    service=wc.service,
                    file=wc.file,
                    line_start=wc.line_start,
                    line_end=wc.line_end,
                    kind="webclient_call",
                    expression=wc.raw_expression,
                    reason=err or "Could not evaluate URI expression",
                )
            )
            return None

        parsed = urllib.parse.urlparse(uri_str)
        target_service = parsed.hostname
        if not target_service:
            unresolved.append(
                UnresolvedItem(
                    service=wc.service,
                    file=wc.file,
                    line_start=wc.line_start,
                    line_end=wc.line_end,
                    kind="webclient_call",
                    expression=wc.raw_expression,
                    reason=f"URI '{uri_str}' does not contain a resolvable target service hostname",
                )
            )
            return None

        norm_path = normalize_path(parsed.path or "/")
        sent_query_params = sorted({k for k, _ in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)})

        matches = [
            ep
            for ep in endpoints
            if ep.protocol == "REST"
            and ep.service == target_service
            and ep.http_method == wc.http_method
            and path_templates_match(norm_path, ep.normalized_path)
        ]

        if len(matches) != 1:
            reason = (
                f"No matching provider endpoint for ({target_service}, {wc.http_method}, {norm_path})"
                if not matches
                else f"Ambiguous provider endpoints ({len(matches)}) for ({target_service}, {wc.http_method}, {norm_path})"
            )
            unresolved.append(
                UnresolvedItem(
                    service=wc.service,
                    file=wc.file,
                    line_start=wc.line_start,
                    line_end=wc.line_end,
                    kind="webclient_call",
                    expression=wc.raw_expression,
                    reason=reason,
                )
            )
            return None

        ep = matches[0]
        return DependencyEdge(
            source_id=wc.caller_id,
            target_id=ep.handler_id,
            type="INVOKES_API",
            source_service=wc.service,
            target_service=ep.service,
            http_method=wc.http_method,
            normalized_path=ep.normalized_path,
            sent_query_parameters=sent_query_params,
            resolution_status="resolved",
            assumptions=assumptions,
            evidence={
                "file": wc.file,
                "line_start": wc.line_start,
                "line_end": wc.line_end,
                "raw_expression": wc.raw_expression,
                "resolved_uri": uri_str,
                "provider_file": ep.file,
                "provider_line_start": ep.line_start,
                "provider_line_end": ep.line_end,
                "provider_endpoint_id": ep.id,
            },
        )

    def _resolve_method_call(
        self,
        mc: _RawMethodCall,
        types_by_fqn: Dict[str, _TypeContext],
        methods_by_id: Dict[str, MethodNode],
        methods_by_class: Dict[str, List[MethodNode]],
        repo_to_db: Dict[str, Tuple[DBEntityNode, str, str]],
        structural_edges: List[StructuralEdge],
        unresolved: List[UnresolvedItem],
    ) -> Optional[MethodNode]:
        if not mc.receiver_type_fqn:
            return None
        candidates = [
            m
            for m in methods_by_class.get(mc.receiver_type_fqn, [])
            if m.method_name == mc.method_name and len(m.parameter_types) == mc.arg_count
        ]
        if len(candidates) == 1:
            return candidates[0]
        if len(candidates) > 1:
            compatible = [
                m
                for m in candidates
                if all(_is_type_compatible(at, pt) for at, pt in zip(mc.arg_types, m.parameter_types))
            ]
            if len(compatible) == 1:
                return compatible[0]
            unresolved.append(
                UnresolvedItem(
                    service=mc.caller_service,
                    file=mc.file,
                    line_start=mc.line_start,
                    line_end=mc.line_end,
                    kind="method_call",
                    expression=mc.raw_expression,
                    reason=(
                        f"ambiguous_overload: {mc.receiver_type_fqn}#{mc.method_name}({mc.arg_count} args) "
                        f"matched {len(candidates)} overloads ({len(compatible)} type-compatible)"
                    ),
                )
            )
            return None

        # Check Spring Data JpaRepository inherited CRUD method
        if mc.receiver_type_fqn in repo_to_db and mc.method_name in SPRING_DATA_CRUD_METHODS:
            db_ent, ent_simple, id_type = repo_to_db[mc.receiver_type_fqn]
            op, param_templates, ret_template = SPRING_DATA_CRUD_METHODS[mc.method_name]
            if len(param_templates) == mc.arg_count:
                param_types = [
                    p.replace("{ENTITY}", ent_simple).replace("{ID}", id_type) for p in param_templates
                ]
                ret_type = ret_template.replace("{ENTITY}", ent_simple).replace("{ID}", id_type)
                repo_ctx = types_by_fqn[mc.receiver_type_fqn]
                method_id = f"{repo_ctx.service}::{repo_ctx.fqn}#{mc.method_name}({','.join(param_types)})"
                if method_id not in methods_by_id:
                    inherited = MethodNode(
                        id=method_id,
                        service=repo_ctx.service,
                        class_fqn=repo_ctx.fqn,
                        method_name=mc.method_name,
                        parameter_types=param_types,
                        return_type=ret_type,
                        file=repo_ctx.file,
                        line_start=repo_ctx.line_start,
                        line_end=repo_ctx.line_end,
                        annotations=[],
                        is_inherited_framework=True,
                        provenance="spring_data_jpa_inherited",
                    )
                    methods_by_id[method_id] = inherited
                    methods_by_class.setdefault(repo_ctx.fqn, []).append(inherited)
                    structural_edges.append(
                        StructuralEdge(
                            source_id=method_id,
                            target_id=db_ent.id,
                            source_label="Method",
                            target_label="DBEntity",
                            type="ACCESSES_DB",
                            properties={
                                "operation": op,
                                "table_name": db_ent.table_name,
                                "file": repo_ctx.file,
                                "line_start": repo_ctx.line_start,
                                "line_end": repo_ctx.line_end,
                                "provenance": "spring_data_jpa_inherited",
                            },
                        )
                    )
                return methods_by_id[method_id]
        return None

    def _parse_gateway_yaml(
        self,
        yml_abs: Path,
        yml_rel: str,
        owning_service: str,
        known_services: Set[str],
    ) -> Tuple[List[GatewayRouteNode], List[StructuralEdge], List[UnresolvedItem]]:
        raw_text = yml_abs.read_text(encoding="utf-8")
        lines = raw_text.splitlines()
        routes_out: List[GatewayRouteNode] = []
        edges_out: List[StructuralEdge] = []
        unresolved_out: List[UnresolvedItem] = []

        for doc in yaml.safe_load_all(raw_text):
            if not isinstance(doc, dict):
                continue
            spring = doc.get("spring") or {}
            cloud = spring.get("cloud") if isinstance(spring, dict) else None
            gateway = cloud.get("gateway") if isinstance(cloud, dict) else None
            if not isinstance(gateway, dict):
                continue

            # Support both Spring Cloud Gateway 4.x (`server.webflux.routes`) and legacy (`routes`)
            route_list: List[Any] = []
            if isinstance(gateway.get("routes"), list):
                route_list.extend(gateway["routes"])
            server = gateway.get("server")
            if isinstance(server, dict):
                webflux = server.get("webflux")
                if isinstance(webflux, dict) and isinstance(webflux.get("routes"), list):
                    route_list.extend(webflux["routes"])

            for r in route_list:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                rid = str(r["id"])
                uri = str(r.get("uri", ""))
                preds = [str(p) for p in (r.get("predicates") or [])]
                filts = [str(f) for f in (r.get("filters") or [])]

                strip_prefix: Optional[int] = None
                for flt in filts:
                    m = re.match(r"StripPrefix\s*=\s*(\d+)", flt)
                    if m:
                        strip_prefix = int(m.group(1))

                # Resolve target service from lb://<service> or http(s)://<service>
                target_service = ""
                parsed_uri = urllib.parse.urlparse(uri)
                if parsed_uri.hostname:
                    target_service = parsed_uri.hostname

                # Locate exact line range in YAML for provenance
                line_start = 1
                line_end = 1
                pattern = re.compile(rf"^\s*-\s*id\s*:\s*{re.escape(rid)}\s*$")
                for idx, line in enumerate(lines, start=1):
                    if pattern.match(line):
                        line_start = idx
                        line_end = idx
                        for j in range(idx + 1, len(lines) + 1):
                            if re.match(r"^\s*-\s*id\s*:", lines[j - 1]) or re.match(r"^\S", lines[j - 1]):
                                break
                            if lines[j - 1].strip():
                                line_end = j
                        break

                gnode = GatewayRouteNode(
                    id=f"{owning_service}::route::{rid}",
                    service=owning_service,
                    route_id=rid,
                    target_service=target_service,
                    uri=uri,
                    predicates=preds,
                    filters=filts,
                    strip_prefix=strip_prefix,
                    file=yml_rel,
                    line_start=line_start,
                    line_end=line_end,
                )
                routes_out.append(gnode)

                if target_service and target_service in known_services:
                    edges_out.append(
                        StructuralEdge(
                            source_id=gnode.id,
                            target_id=target_service,
                            source_label="GatewayRoute",
                            target_label="Service",
                            type="ROUTES_TO",
                            properties={
                                "uri": uri,
                                "predicates": preds,
                                "strip_prefix": strip_prefix,
                                "file": yml_rel,
                                "line_start": line_start,
                                "line_end": line_end,
                            },
                        )
                    )
                else:
                    unresolved_out.append(
                        UnresolvedItem(
                            service=owning_service,
                            file=yml_rel,
                            line_start=line_start,
                            line_end=line_end,
                            kind="gateway_route",
                            expression=f"id={rid}, uri={uri}",
                            reason=f"Gateway route target service '{target_service or uri}' is outside the analyzed service slice",
                        )
                    )

        return routes_out, edges_out, unresolved_out


def main() -> None:
    cli = argparse.ArgumentParser(description="Build Spring Boot multi-service Code Knowledge Graph.")
    cli.add_argument("--source-root", type=Path, required=True)
    cli.add_argument("--services", required=True, help="Comma-separated service directories under source-root")
    cli.add_argument("--gateway-yaml", type=Path, action="append", default=[])
    cli.add_argument("--commit-sha", required=True)
    cli.add_argument("--config-commit-sha", default=None)
    cli.add_argument("--snapshot-kind", choices=("baseline", "mutated"), default="baseline")
    cli.add_argument("--output-graph", type=Path, required=True)
    cli.add_argument("--output-unresolved", type=Path, required=True)
    args = cli.parse_args()

    service_dirs = [s.strip() for s in args.services.split(",") if s.strip()]
    yaml_specs: List[Tuple[Path, str, str]] = []
    for ypath in args.gateway_yaml:
        abs_y = ypath.resolve()
        try:
            rel_y = abs_y.relative_to(args.source_root.resolve()).as_posix()
        except ValueError:
            rel_y = abs_y.name
        yaml_specs.append((abs_y, rel_y, infer_service_from_path(rel_y)))

    builder = JavaSpringGraphBuilder(
        commit_sha=args.commit_sha,
        config_commit_sha=args.config_commit_sha,
    )
    graph = builder.build_from_directory(
        source_root=args.source_root.resolve(),
        service_dirs=service_dirs,
        yaml_files=yaml_specs,
        snapshot_kind=args.snapshot_kind,
    )
    data = graph.to_dict()
    args.output_graph.parent.mkdir(parents=True, exist_ok=True)
    args.output_graph.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    args.output_unresolved.write_text(
        json.dumps(data["unresolved"], indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps({"status": "parsed_ok", "summary": data["summary"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
