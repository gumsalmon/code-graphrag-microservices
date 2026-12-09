"""Unified Code Knowledge Graph schema shared across REST (PetClinic) and gRPC (Online Boutique).

Design invariants:
- Logical dependency hops ONLY traverse `CALLS`, `INVOKES_API`, and `INVOKES_RPC` edges
  (directed caller -> callee; traversed in reverse for change impact analysis).
- Structural/provenance edges (`CONTAINS`, `EXPOSES`, `ROUTES_TO`, `ACCESSES_DB`) provide
  architectural context and source provenance without inflating logical hop counts.
- All collections serialize in deterministic sorted order for reproducible checksums.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional


LOGICAL_EDGE_TYPES = frozenset({"CALLS", "INVOKES_API", "INVOKES_RPC"})
STRUCTURAL_EDGE_TYPES = frozenset({"CONTAINS", "EXPOSES", "ROUTES_TO", "ACCESSES_DB"})


@dataclass(frozen=True)
class GraphMetadata:
    schema_version: str
    system: str
    protocol: str
    repository: str
    commit_sha: str
    config_commit_sha: Optional[str] = None
    snapshot_kind: str = "baseline"
    patch_id: Optional[str] = None
    languages: List[str] = field(default_factory=list)
    services: List[str] = field(default_factory=list)


@dataclass
class ServiceNode:
    name: str
    protocol: str
    language: str
    root_path: str


@dataclass
class ClassNode:
    fqn: str
    name: str
    service: str
    kind: str  # class | interface | record | enum | module
    file: str
    line_start: int
    line_end: int
    annotations: List[str] = field(default_factory=list)
    super_types: List[str] = field(default_factory=list)


@dataclass
class MethodNode:
    id: str
    service: str
    class_fqn: str
    method_name: str
    parameter_types: List[str]
    return_type: str
    file: str
    line_start: int
    line_end: int
    annotations: List[str] = field(default_factory=list)
    is_inherited_framework: bool = False
    provenance: str = "ast_explicit"


@dataclass
class QueryParameter:
    name: str
    type: str
    declared_required: Optional[bool]
    effective_required: bool
    default_value: Optional[str] = None


@dataclass
class PathParameter:
    name: str
    type: str


@dataclass
class EndpointNode:
    id: str
    handler_id: str
    service: str
    protocol: str  # REST | gRPC
    http_method: str  # GET/POST/PUT/DELETE/PATCH or RPC
    normalized_path: str
    query_parameters: List[QueryParameter] = field(default_factory=list)
    path_parameters: List[PathParameter] = field(default_factory=list)
    request_body_type: Optional[str] = None
    response_type: Optional[str] = None
    file: str = ""
    line_start: int = 0
    line_end: int = 0
    raw_expression: str = ""


@dataclass
class GatewayRouteNode:
    id: str
    service: str
    route_id: str
    target_service: str
    uri: str
    predicates: List[str] = field(default_factory=list)
    filters: List[str] = field(default_factory=list)
    strip_prefix: Optional[int] = None
    file: str = ""
    line_start: int = 0
    line_end: int = 0


@dataclass
class DBEntityNode:
    id: str
    service: str
    table_name: str
    entity_class_fqn: str
    columns: List[str] = field(default_factory=list)
    file: str = ""
    line_start: int = 0
    line_end: int = 0


@dataclass
class DependencyEdge:
    """Directed caller -> callee logical dependency edge (counted in 1..3 hop traversal)."""

    source_id: str
    target_id: str
    type: str  # CALLS | INVOKES_API | INVOKES_RPC
    source_service: str
    target_service: str
    http_method: Optional[str] = None
    normalized_path: Optional[str] = None
    rpc_name: Optional[str] = None
    sent_query_parameters: List[str] = field(default_factory=list)
    has_circuit_breaker: bool = False
    fallback_method: Optional[str] = None
    resolution_status: str = "resolved"
    assumptions: List[str] = field(default_factory=list)
    evidence: Dict[str, Any] = field(default_factory=dict)


@dataclass
class StructuralEdge:
    """Non-hop provenance/architecture edge (ROUTES_TO, ACCESSES_DB)."""

    source_id: str
    target_id: str
    source_label: str
    target_label: str
    type: str  # ROUTES_TO | ACCESSES_DB
    properties: Dict[str, Any] = field(default_factory=dict)


@dataclass
class UnresolvedItem:
    service: str
    file: str
    line_start: int
    line_end: int
    kind: str  # webclient_call | method_call | gateway_route | jpa_repository | grpc_call
    expression: str
    reason: str


@dataclass
class KnowledgeGraph:
    metadata: GraphMetadata
    services: List[ServiceNode] = field(default_factory=list)
    classes: List[ClassNode] = field(default_factory=list)
    methods: List[MethodNode] = field(default_factory=list)
    endpoints: List[EndpointNode] = field(default_factory=list)
    gateway_routes: List[GatewayRouteNode] = field(default_factory=list)
    db_entities: List[DBEntityNode] = field(default_factory=list)
    edges: List[DependencyEdge] = field(default_factory=list)
    structural_edges: List[StructuralEdge] = field(default_factory=list)
    unresolved: List[UnresolvedItem] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        """Return a canonical, deterministically ordered dictionary."""
        services_sorted = sorted(self.services, key=lambda s: s.name)
        classes_sorted = sorted(self.classes, key=lambda c: (c.service, c.fqn))
        methods_sorted = sorted(self.methods, key=lambda m: (m.service, m.id))
        endpoints_sorted = sorted(self.endpoints, key=lambda e: (e.service, e.id))
        routes_sorted = sorted(self.gateway_routes, key=lambda r: (r.service, r.id))
        db_sorted = sorted(self.db_entities, key=lambda d: (d.service, d.id))
        edges_sorted = sorted(
            self.edges,
            key=lambda e: (
                e.type,
                e.source_id,
                e.target_id,
                e.http_method or "",
                e.normalized_path or "",
                e.rpc_name or "",
            ),
        )
        struct_sorted = sorted(
            self.structural_edges,
            key=lambda e: (e.type, e.source_label, e.source_id, e.target_label, e.target_id),
        )
        unresolved_sorted = sorted(
            self.unresolved,
            key=lambda u: (u.service, u.file, u.line_start, u.kind, u.expression),
        )
        return {
            "metadata": asdict(self.metadata),
            "summary": {
                "service_count": len(services_sorted),
                "class_count": len(classes_sorted),
                "method_count": len(methods_sorted),
                "explicit_method_count": sum(1 for m in methods_sorted if not m.is_inherited_framework),
                "inherited_framework_method_count": sum(1 for m in methods_sorted if m.is_inherited_framework),
                "endpoint_count": len(endpoints_sorted),
                "gateway_route_count": len(routes_sorted),
                "db_entity_count": len(db_sorted),
                "dependency_edge_count": len(edges_sorted),
                "dependency_edges_by_type": _count_by(edges_sorted, lambda e: e.type),
                "structural_edge_count": len(struct_sorted),
                "structural_edges_by_type": _count_by(struct_sorted, lambda e: e.type),
                "unresolved_count": len(unresolved_sorted),
            },
            "services": [asdict(s) for s in services_sorted],
            "classes": [asdict(c) for c in classes_sorted],
            "methods": [asdict(m) for m in methods_sorted],
            "endpoints": [asdict(e) for e in endpoints_sorted],
            "gateway_routes": [asdict(r) for r in routes_sorted],
            "db_entities": [asdict(d) for d in db_sorted],
            "edges": [asdict(e) for e in edges_sorted],
            "structural_edges": [asdict(e) for e in struct_sorted],
            "unresolved": [asdict(u) for u in unresolved_sorted],
        }


def _count_by(items: List[Any], key_fn) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for item in items:
        key = key_fn(item)
        counts[key] = counts.get(key, 0) + 1
    return dict(sorted(counts.items()))
