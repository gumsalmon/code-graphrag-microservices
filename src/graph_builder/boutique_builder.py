"""Multi-language (Go + Python + Protobuf) Code Knowledge Graph Builder for Online Boutique.

Combines:
- `proto_parser.py` (protos/demo.proto contract)
- `go_grpc_parser.py` (Tree-sitter Go)
- `python_grpc_parser.py` (Tree-sitter Python + stdlib AST call graph)

Emits a unified `KnowledgeGraph` (`src.graph_builder.schema`) directly compatible with
`neo4j_loader.py` and 1..3-hop reverse impact traversal.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

from .go_grpc_parser import GoGrpcParser, RawGrpcCall, RawLocalCall
from .proto_parser import ProtoSchema, parse_proto_file
from .python_grpc_parser import PythonGrpcParser
from .schema import (
    ClassNode,
    DependencyEdge,
    EndpointNode,
    GraphMetadata,
    KnowledgeGraph,
    MethodNode,
    ServiceNode,
    UnresolvedItem,
)

SERVICE_LANGUAGES: Dict[str, str] = {
    "frontend": "go",
    "checkoutservice": "go",
    "productcatalogservice": "go",
    "shippingservice": "go",
    "recommendationservice": "python",
    "emailservice": "python",
}


class OnlineBoutiqueGraphBuilder:
    """Builds a unified polyglot gRPC KnowledgeGraph for Google Cloud Online Boutique."""

    def __init__(
        self,
        system: str = "google-cloud-online-boutique",
        repository: str = "https://github.com/GoogleCloudPlatform/microservices-demo",
        commit_sha: str = "",
    ) -> None:
        self.system = system
        self.repository = repository
        self.commit_sha = commit_sha
        self.go_parser = GoGrpcParser()
        self.py_parser = PythonGrpcParser()

    def build_from_directory(
        self,
        source_root: Path,
        services: List[str],
        proto_rel_path: str = "protos/demo.proto",
        snapshot_kind: str = "baseline",
        patch_id: Optional[str] = None,
    ) -> KnowledgeGraph:
        proto_path = source_root / proto_rel_path
        if not proto_path.is_file():
            raise FileNotFoundError(f"Protobuf contract not found: {proto_path}")
        proto_schema: ProtoSchema = parse_proto_file(proto_path, rel_file=proto_rel_path)

        service_nodes: List[ServiceNode] = []
        all_classes: List[ClassNode] = []
        all_methods: List[MethodNode] = []
        all_endpoints: List[EndpointNode] = []
        rpc_handler_map: Dict[Tuple[str, str], str] = {}  # (ProtoService, RpcName) -> canonical handler Method ID
        raw_grpc_calls: List[RawGrpcCall] = []
        raw_local_calls: List[RawLocalCall] = []
        languages_used: Set[str] = set()

        for svc in sorted(services):
            lang = SERVICE_LANGUAGES.get(svc)
            if lang is None:
                raise ValueError(f"Unsupported Online Boutique service '{svc}'. Supported: {sorted(SERVICE_LANGUAGES)}")
            svc_dir = source_root / "src" / svc
            if not svc_dir.is_dir():
                raise FileNotFoundError(f"Service directory not found: {svc_dir}")
            languages_used.add(lang)
            service_nodes.append(
                ServiceNode(
                    name=svc,
                    protocol="gRPC",
                    language=lang,
                    root_path=f"src/{svc}",
                )
            )
            if lang == "go":
                res = self.go_parser.parse_service(svc, svc_dir, source_root, proto_schema)
                all_classes.extend(res.classes)
                all_methods.extend(res.methods)
                all_endpoints.extend(res.endpoints)
                rpc_handler_map.update(res.rpc_handlers)
                raw_grpc_calls.extend(res.raw_grpc_calls)
                raw_local_calls.extend(res.raw_local_calls)
            elif lang == "python":
                res = self.py_parser.parse_service(svc, svc_dir, source_root, proto_schema)
                all_classes.extend(res.classes)
                all_methods.extend(res.methods)
                all_endpoints.extend(res.endpoints)
                for key, handler_ids in res.rpc_handlers.items():
                    proto_svc = key[0]
                    preferred_cls = res.active_servicer_classes.get(proto_svc)
                    chosen = handler_ids[0]
                    if preferred_cls:
                        for hid in handler_ids:
                            if f".{preferred_cls}#" in hid:
                                chosen = hid
                                break
                    rpc_handler_map[key] = chosen
                raw_grpc_calls.extend(res.raw_grpc_calls)
                raw_local_calls.extend(res.raw_local_calls)

        methods_by_id: Dict[str, MethodNode] = {m.id: m for m in all_methods}
        endpoints_by_handler: Dict[str, EndpointNode] = {ep.handler_id: ep for ep in all_endpoints}

        edges: List[DependencyEdge] = []
        unresolved: List[UnresolvedItem] = []
        edge_dedup: Set[Tuple[str, str, str, Optional[str]]] = set()

        # Resolve cross-service gRPC invocations -> INVOKES_RPC
        for gc in raw_grpc_calls:
            rpc_def = proto_schema.get_rpc(gc.target_proto_service, gc.rpc_name)
            if rpc_def is None:
                unresolved.append(
                    UnresolvedItem(
                        service=gc.caller_service,
                        file=gc.file,
                        line_start=gc.line_start,
                        line_end=gc.line_end,
                        kind="grpc_call",
                        expression=gc.raw_expression,
                        reason=f"RPC '{gc.target_proto_service}/{gc.rpc_name}' not found in {proto_rel_path}",
                    )
                )
                continue

            target_handler_id = rpc_handler_map.get((gc.target_proto_service, gc.rpc_name))
            if target_handler_id is None:
                unresolved.append(
                    UnresolvedItem(
                        service=gc.caller_service,
                        file=gc.file,
                        line_start=gc.line_start,
                        line_end=gc.line_end,
                        kind="grpc_call",
                        expression=gc.raw_expression,
                        reason=(
                            f"gRPC target '{rpc_def.fqn}' is declared in {proto_rel_path} "
                            f"but server implementation is outside the analyzed Go+Python service slice"
                        ),
                    )
                )
                continue

            target_method = methods_by_id[target_handler_id]
            target_ep = endpoints_by_handler.get(target_handler_id)
            req_msg = proto_schema.messages.get(rpc_def.request_type)
            resp_msg = proto_schema.messages.get(rpc_def.response_type)

            key = ("INVOKES_RPC", gc.caller_id, target_handler_id, rpc_def.fqn)
            if key in edge_dedup:
                continue
            edge_dedup.add(key)

            edges.append(
                DependencyEdge(
                    source_id=gc.caller_id,
                    target_id=target_handler_id,
                    type="INVOKES_RPC",
                    source_service=gc.caller_service,
                    target_service=target_method.service,
                    http_method="RPC",
                    normalized_path=f"/{rpc_def.fqn}",
                    rpc_name=rpc_def.fqn,
                    resolution_status="resolved",
                    assumptions=[
                        f"Resolved via {proto_rel_path} contract '{rpc_def.fqn}' and service registration"
                    ],
                    evidence={
                        "file": gc.file,
                        "line_start": gc.line_start,
                        "line_end": gc.line_end,
                        "raw_expression": gc.raw_expression,
                        "proto_file": proto_rel_path,
                        "proto_line": rpc_def.line_start,
                        "request_type": rpc_def.request_type,
                        "response_type": rpc_def.response_type,
                        "request_fields": (
                            [{"name": f.name, "type": f.type, "number": f.number, "repeated": f.repeated} for f in req_msg.fields]
                            if req_msg
                            else []
                        ),
                        "response_fields": (
                            [{"name": f.name, "type": f.type, "number": f.number, "repeated": f.repeated} for f in resp_msg.fields]
                            if resp_msg
                            else []
                        ),
                        "provider_file": target_method.file,
                        "provider_line_start": target_method.line_start,
                        "provider_line_end": target_method.line_end,
                        "provider_endpoint_id": target_ep.id if target_ep else None,
                    },
                )
            )

        # Resolve intra-service calls -> CALLS
        methods_by_svc_cls_name: Dict[Tuple[str, str, str], List[MethodNode]] = {}
        methods_by_svc_name: Dict[Tuple[str, str], List[MethodNode]] = {}
        for m in all_methods:
            cls_simple = m.class_fqn.rsplit(".", 1)[-1]
            methods_by_svc_cls_name.setdefault((m.service, cls_simple, m.method_name), []).append(m)
            methods_by_svc_name.setdefault((m.service, m.method_name), []).append(m)

        for lc in raw_local_calls:
            candidates: List[MethodNode] = []
            if lc.receiver_type:
                candidates = methods_by_svc_cls_name.get((lc.caller_service, lc.receiver_type, lc.callee_name), [])
            else:
                # Prefer same package/module in the same service
                pkg_fqn = f"{lc.caller_service}.{lc.caller_package}"
                candidates = [
                    m
                    for m in methods_by_svc_name.get((lc.caller_service, lc.callee_name), [])
                    if m.class_fqn == pkg_fqn
                ]
                if not candidates:
                    candidates = methods_by_svc_name.get((lc.caller_service, lc.callee_name), [])

            if len(candidates) != 1:
                continue
            target = candidates[0]
            if target.id == lc.caller_id:
                continue
            key = ("CALLS", lc.caller_id, target.id, None)
            if key in edge_dedup:
                continue
            edge_dedup.add(key)
            edges.append(
                DependencyEdge(
                    source_id=lc.caller_id,
                    target_id=target.id,
                    type="CALLS",
                    source_service=lc.caller_service,
                    target_service=target.service,
                    resolution_status="resolved",
                    evidence={
                        "file": lc.file,
                        "line_start": lc.line_start,
                        "line_end": lc.line_end,
                        "raw_expression": lc.raw_expression,
                    },
                )
            )

        metadata = GraphMetadata(
            schema_version="code-graphrag/2.0",
            system=self.system,
            protocol="gRPC",
            repository=self.repository,
            commit_sha=self.commit_sha,
            snapshot_kind=snapshot_kind,
            patch_id=patch_id,
            languages=sorted(languages_used),
            services=sorted(services),
        )
        return KnowledgeGraph(
            metadata=metadata,
            services=service_nodes,
            classes=all_classes,
            methods=all_methods,
            endpoints=all_endpoints,
            gateway_routes=[],
            db_entities=[],
            edges=edges,
            structural_edges=[],
            unresolved=unresolved,
        )


def main() -> None:
    cli = argparse.ArgumentParser(description="Build Online Boutique multi-language gRPC Code Knowledge Graph.")
    cli.add_argument("--source-root", type=Path, required=True)
    cli.add_argument("--services", required=True, help="Comma-separated Online Boutique service names")
    cli.add_argument("--proto", default="protos/demo.proto")
    cli.add_argument("--commit-sha", required=True)
    cli.add_argument("--snapshot-kind", choices=("baseline", "mutated"), default="baseline")
    cli.add_argument("--output-graph", type=Path, required=True)
    cli.add_argument("--output-unresolved", type=Path, required=True)
    args = cli.parse_args()

    services = [s.strip() for s in args.services.split(",") if s.strip()]
    builder = OnlineBoutiqueGraphBuilder(commit_sha=args.commit_sha)
    graph = builder.build_from_directory(
        source_root=args.source_root.resolve(),
        services=services,
        proto_rel_path=args.proto,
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
