"""Unified Context Builder & B1/B4/B5 Equal-Token-Ceiling Request Generator (Milestone M4).

Implements the exact architectural invariants:
1. 3-level deterministic projection (`Method` -> `API Endpoint` -> `Service`) shared across B1, B4, B5.
2. Shared Candidate ID Catalog for B4 and B5 (canonical IDs only; zero graph edges leaked to B4).
3. Equal Total-Request Token Ceiling (`tiktoken` `cl100k_base` offline) over the ENTIRE prompt
   (system prompt + change/patch + seed chunk + candidate catalog + context evidence + schema instructions).
4. Explicit support for:
   - `B1` (`graph_only`): deterministic 1..k hop reverse traversal, 0 LLM calls.
   - `B4` (`vector_rag`): whole-slice ChromaDB retrieval up to `token_ceiling`, zero graph info.
   - `B5` (`code_graphrag`): reverse 1..k hop graph traversal + contract metadata (or `topology_only`
     ablation) + hop-ordered source chunks + optional vector backfill strictly <= `token_ceiling`.
5. Fail-closed packing: if mandatory base exceeds `token_ceiling`, raises ValueError (no silent truncation).
"""
from __future__ import annotations

import hashlib
import json
from collections import deque
from typing import Any, Dict, List, Optional, Set, Tuple

from .indexer import CodeChunk, OfflineChromaIndex, count_tokens, get_offline_tokenizer, sha256_text
from .seed_locator import locate_known_seed, locate_semantic_seed

PROMPT_VERSION = "code-graphrag-cia/2.3"
REQUEST_SCHEMA_VERSION = "code-graphrag-unified-request/2"

SYSTEM_PROMPT = (
    "You are a microservice static Change Impact Analysis (CIA) assistant.\n"
    "Given pinned baseline source/contract evidence and a proposed provider-side change, "
    "predict which non-seed Methods, API Endpoints, and Services are likely to experience "
    "BEHAVIORAL IMPACT (error, wrong/missing data, or altered externally observable response) "
    "under the proposed change.\n"
    "Rules:\n"
    "1. Distinguish structural dependency from behavioral impact (backward-compatible changes or "
    "error-suppressing fallbacks may be reachable without causing downstream failure, or may cause "
    "silent empty/degraded data — explain the exact mechanism from the evidence).\n"
    "2. Only output canonical `entity_id` values present in the supplied Candidate ID Catalog; NEVER output "
    "the seed method as an `entity_id`, and NEVER output the seed's own service at 0 hops merely because it "
    "defines the seed (include a service in `service_impacts` ONLY if it owns an impacted non-seed method at "
    "min_logical_hops >= 1).\n"
    "3. All non-null `logical_hops` and `min_logical_hops` values MUST be integers >= 1 (NEVER 0). "
    "For every `method_impacts` entry with a known path, `dependency_path` MUST be the full caller-to-seed "
    "node chain `[entity_id, ..., PRIMARY_SEED_METHOD]` (first element equals `entity_id`, last element equals "
    "`PRIMARY_SEED_METHOD`, and `logical_hops == len(dependency_path) - 1`). When `REVERSE_DEPENDENCY_PATHS` "
    "are provided in evidence, copy the exact canonical method IDs along one supplied witness path.\n"
    "4. Every non-unknown prediction MUST cite at least one `evidence_id` and a verbatim SINGLE-LINE `quote` "
    "(MUST NOT contain any newline `\\n` characters inside `quote`) copied character-for-character from a "
    "single line of that evidence block (including any leading `+`/`-` marker when quoting a changed line of "
    "`E_PATCH`).\n"
    "5. Pure abstention (`citations: []`) is allowed ONLY when `behavioral_impact`, `dependency_status`, and "
    "`requires_code_change` are ALL `\"unknown\"`, `dependency_path` is `[]`, and hop/boundary counts are `null`.\n"
    "6. Output STRICT valid JSON matching the required 3-level schema (`summary`, `method_impacts`, "
    "`api_impacts`, `service_impacts`, `uncertainties`). No markdown fences or prose outside JSON."
)

OUTPUT_SCHEMA_INSTRUCTIONS = (
    "Required JSON output keys:\n"
    '- "summary": {"text": string, "citations": [{"evidence_id": string, "quote": string}]}\n'
    '- "method_impacts": [{"entity_id": string, "behavioral_impact": "likely"|"unlikely"|"unknown", '
    '"requires_code_change": "required"|"optional"|"not_established"|"unknown", '
    '"dependency_status": "reachable"|"not_established"|"unknown", '
    '"logical_hops": int(>=1)|null, "service_boundary_crossings": int(>=0)|null, '
    '"dependency_path": [entity_id, ..., PRIMARY_SEED_METHOD] (or [] if unknown), '
    '"rationale": string, "citations": [{"evidence_id": string, "quote": string}]}]\n'
    '- "api_impacts": [{"entity_id": string, "behavioral_impact": "likely"|"unlikely"|"unknown", '
    '"requires_code_change": "required"|"optional"|"not_established"|"unknown", '
    '"dependency_status": "reachable"|"not_established"|"unknown", '
    '"logical_hops": int(>=1)|null, "service_boundary_crossings": int(>=0)|null, '
    '"rationale": string, "citations": [{"evidence_id": string, "quote": string}]}]\n'
    '- "service_impacts": [{"entity_id": string, "behavioral_impact": "likely"|"unlikely"|"unknown", '
    '"requires_code_change": "required"|"optional"|"not_established"|"unknown", '
    '"dependency_status": "reachable"|"not_established"|"unknown", '
    '"min_logical_hops": int(>=1)|null, "rationale": string, "citations": [{"evidence_id": string, "quote": string}]}]\n'
    '- "uncertainties": [string]'
)


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def reverse_traverse_graph(
    graph_data: Dict[str, Any],
    seed_id: str,
    max_hops: int,
) -> Dict[str, Any]:
    """Deterministic in-memory reverse BFS over logical edges (`CALLS`, `INVOKES_API`, `INVOKES_RPC`) up to `max_hops`.

    Semantics match `neo4j_loader.query_reverse_impact` exactly:
    - Directed edges are `caller -> callee`; reverse traversal walks `callee <- caller`.
    - Excludes `seed_id` from candidate set and rejects cycles.
    - Tracks `logical_hops` and `service_boundary_crossings` separately.
    """
    if not isinstance(max_hops, int) or not 1 <= max_hops <= 3:
        raise ValueError(f"max_hops must be integer in 1..3, got {max_hops}")

    methods_by_id = {m["id"]: m for m in graph_data.get("methods", [])}
    if seed_id not in methods_by_id:
        raise ValueError(f"Seed method '{seed_id}' not found in graph")

    incoming: Dict[str, List[Dict[str, Any]]] = {}
    for edge in graph_data.get("edges", []):
        if edge["type"] not in ("CALLS", "INVOKES_API", "INVOKES_RPC"):
            continue
        incoming.setdefault(edge["target_id"], []).append(edge)

    # Sort incoming edges deterministically
    for tgt in incoming:
        incoming[tgt].sort(key=lambda e: (e["type"], e["source_id"], e.get("normalized_path") or ""))

    # BFS collecting all simple reverse paths up to max_hops
    # Queue element: (current_node_id, path_nodes_caller_to_seed, path_edges_caller_to_seed)
    queue: deque[Tuple[str, List[str], List[Dict[str, Any]]]] = deque([(seed_id, [seed_id], [])])
    witness_paths: List[Dict[str, Any]] = []

    while queue:
        cur_id, path_nodes, path_edges = queue.popleft()
        depth = len(path_edges)
        if depth >= max_hops:
            continue
        for edge in incoming.get(cur_id, []):
            caller_id = edge["source_id"]
            if caller_id in path_nodes:
                continue  # simple paths only
            new_nodes = [caller_id] + path_nodes
            new_edges = [edge] + path_edges
            new_services = [methods_by_id[nid]["service"] for nid in new_nodes]
            crossings = sum(1 for a, b in zip(new_services, new_services[1:]) if a != b)
            witness_paths.append(
                {
                    "caller_id": caller_id,
                    "caller_service": methods_by_id[caller_id]["service"],
                    "logical_hops": len(new_edges),
                    "service_boundary_crossings": crossings,
                    "path_nodes": new_nodes,
                    "path_services": new_services,
                    "path_edge_types": [e["type"] for e in new_edges],
                    "edges": new_edges,
                }
            )
            queue.append((caller_id, new_nodes, new_edges))

    witness_paths.sort(key=lambda w: (w["logical_hops"], w["caller_id"], tuple(w["path_nodes"])))

    # Group per unique caller (keeping min logical hop and all witness paths)
    per_caller: Dict[str, Dict[str, Any]] = {}
    for wp in witness_paths:
        cid = wp["caller_id"]
        if cid not in per_caller:
            per_caller[cid] = {
                "method_id": cid,
                "service": wp["caller_service"],
                "min_logical_hops": wp["logical_hops"],
                "min_service_boundary_crossings": wp["service_boundary_crossings"],
                "witness_paths": [],
            }
        per_caller[cid]["witness_paths"].append(wp)

    return {
        "seed_id": seed_id,
        "seed_service": methods_by_id[seed_id]["service"],
        "max_hops": max_hops,
        "candidates_by_method": per_caller,
        "witness_paths": witness_paths,
    }


def project_3_levels(
    impacted_method_ids: List[str],
    graph_data: Dict[str, Any],
    seed_id: str,
) -> Dict[str, Any]:
    """Deterministically project impacted Method IDs -> API Endpoint IDs -> Service names."""
    methods_by_id = {m["id"]: m for m in graph_data.get("methods", [])}
    endpoints_by_handler: Dict[str, List[Dict[str, Any]]] = {}
    for ep in graph_data.get("endpoints", []):
        endpoints_by_handler.setdefault(ep["handler_id"], []).append(ep)

    seed_service = methods_by_id[seed_id]["service"] if seed_id in methods_by_id else None
    clean_methods = sorted({mid for mid in impacted_method_ids if mid != seed_id and mid in methods_by_id})

    api_ids: Set[str] = set()
    service_ids: Set[str] = set()
    for mid in clean_methods:
        service_ids.add(methods_by_id[mid]["service"])
        for ep in endpoints_by_handler.get(mid, []):
            api_ids.add(ep["id"])
            service_ids.add(ep["service"])

    cross_services = sorted(s for s in service_ids if s != seed_service)
    return {
        "method_ids": clean_methods,
        "api_ids": sorted(api_ids),
        "service_ids": sorted(service_ids),
        "cross_service_ids": cross_services,
    }


def build_candidate_catalog(
    graph_data: Dict[str, Any],
    seed_id: str,
    universe: Optional[Dict[str, List[str]]] = None,
) -> Dict[str, List[str]]:
    """Build canonical non-seed Candidate ID Catalog shared identically by B4 and B5 (zero graph edges)."""
    if universe is not None:
        return {
            "methods": sorted({mid for mid in universe.get("methods", []) if mid != seed_id}),
            "apis": sorted(set(universe.get("apis", []))),
            "services": sorted(set(universe.get("services", []))),
        }

    # Default whole-slice catalog: all explicit non-seed methods, all non-seed endpoints, all services
    seed_ep_ids = {ep["id"] for ep in graph_data.get("endpoints", []) if ep["handler_id"] == seed_id}
    methods = sorted(
        m["id"]
        for m in graph_data.get("methods", [])
        if m["id"] != seed_id and not m.get("is_inherited_framework", False)
    )
    apis = sorted(ep["id"] for ep in graph_data.get("endpoints", []) if ep["id"] not in seed_ep_ids)
    services = sorted(s["name"] for s in graph_data.get("services", []))
    return {"methods": methods, "apis": apis, "services": services}


def build_b1_prediction(
    graph_data: Dict[str, Any],
    seed_info: Dict[str, Any],
    max_hops: int,
    universe: Optional[Dict[str, List[str]]] = None,
) -> Dict[str, Any]:
    """Run deterministic B1 (Graph-Only) 1..k hop reverse traversal and 3-level projection (0 LLM calls)."""
    seed_id = seed_info["selected_seed_id"]
    traversal = reverse_traverse_graph(graph_data, seed_id=seed_id, max_hops=max_hops)
    catalog = build_candidate_catalog(graph_data, seed_id=seed_id, universe=universe)
    allowed_methods = set(catalog["methods"])
    allowed_apis = set(catalog["apis"])
    allowed_services = set(catalog["services"])

    reached_methods = [mid for mid in traversal["candidates_by_method"] if mid in allowed_methods]
    projected = project_3_levels(reached_methods, graph_data, seed_id=seed_id)

    endpoints_by_handler: Dict[str, List[Dict[str, Any]]] = {}
    for ep in graph_data.get("endpoints", []):
        endpoints_by_handler.setdefault(ep["handler_id"], []).append(ep)

    method_impacts: List[Dict[str, Any]] = []
    api_best: Dict[str, Tuple[int, int, str]] = {}
    service_best: Dict[str, int] = {}

    for mid in sorted(projected["method_ids"]):
        info = traversal["candidates_by_method"][mid]
        first_wp = info["witness_paths"][0]
        hops = int(info["min_logical_hops"])
        crossings = int(info["min_service_boundary_crossings"])
        method_impacts.append(
            {
                "entity_id": mid,
                "behavioral_impact": "likely",
                "requires_code_change": "not_established",
                "dependency_status": "reachable",
                "logical_hops": hops,
                "service_boundary_crossings": crossings,
                "dependency_path": first_wp["path_nodes"],
                "rationale": (
                    f"B1 graph-only heuristic: reverse-reachable from seed in {hops} logical hop(s) "
                    f"({crossings} service boundary crossing(s)) via {' -> '.join(first_wp['path_edge_types'])}."
                ),
                "citations": [],
            }
        )
        svc = info["service"]
        if svc in allowed_services:
            service_best[svc] = min(service_best.get(svc, hops), hops)
        for ep in endpoints_by_handler.get(mid, []):
            eid = ep["id"]
            if eid not in allowed_apis:
                continue
            prev = api_best.get(eid)
            if prev is None or hops < prev[0]:
                api_best[eid] = (hops, crossings, mid)

    api_impacts = [
        {
            "entity_id": eid,
            "behavioral_impact": "likely",
            "requires_code_change": "not_established",
            "dependency_status": "reachable",
            "logical_hops": hops,
            "service_boundary_crossings": crossings,
            "rationale": f"B1 deterministic projection: exposed by graph-reachable handler '{hid}' at {hops} logical hop(s).",
            "citations": [],
        }
        for eid, (hops, crossings, hid) in sorted(api_best.items())
    ]

    service_impacts = [
        {
            "entity_id": svc,
            "behavioral_impact": "likely",
            "requires_code_change": "not_established",
            "dependency_status": "reachable",
            "min_logical_hops": min_h,
            "rationale": f"B1 deterministic projection: service owns >=1 reverse-reachable non-seed method (min {min_h} hop(s)).",
            "citations": [],
        }
        for svc, min_h in sorted(service_best.items())
    ]

    return {
        "schema": "code-graphrag-impact-prediction/2",
        "method": "B1_graph_only",
        "max_hops": max_hops,
        "seed_info": seed_info,
        "remote_llm_calls": 0,
        "summary": {
            "text": (
                f"B1 reverse graph reachability (<= {max_hops} hops) found "
                f"{len(method_impacts)} methods, {len(api_impacts)} APIs, {len(service_impacts)} services."
            ),
            "citations": [],
        },
        "method_impacts": method_impacts,
        "api_impacts": api_impacts,
        "service_impacts": service_impacts,
        "uncertainties": [
            "B1 is a topology-only heuristic without LLM reasoning; structural reachability does not prove behavioral failure."
        ],
    }


def _format_graph_evidence_block(
    traversal: Dict[str, Any],
    graph_data: Dict[str, Any],
    topology_only: bool,
) -> Dict[str, Any]:
    """Render deterministic graph witness paths (+ contract metadata unless topology_only=True)."""
    endpoints_by_handler: Dict[str, List[Dict[str, Any]]] = {}
    for ep in graph_data.get("endpoints", []):
        endpoints_by_handler.setdefault(ep["handler_id"], []).append(ep)

    lines: List[str] = [
        f"SEED_METHOD: {traversal['seed_id']} (service={traversal['seed_service']}, max_hops={traversal['max_hops']})",
        "REVERSE_DEPENDENCY_PATHS (caller -> ... -> seed):",
    ]
    if not traversal["witness_paths"]:
        lines.append("  (none found within max_hops)")
    for idx, wp in enumerate(traversal["witness_paths"], start=1):
        chain_parts = []
        for n, e in zip(wp["path_nodes"][:-1], wp["edges"]):
            if topology_only:
                chain_parts.append(f"{n} --[{e['type']}]-->")
            else:
                meta_bits: List[str] = []
                if e.get("http_method") and e.get("normalized_path"):
                    meta_bits.append(f"{e['http_method']} {e['normalized_path']}")
                if e.get("rpc_name"):
                    meta_bits.append(f"RPC={e['rpc_name']}")
                if e.get("sent_query_parameters"):
                    meta_bits.append(f"sent_query={e['sent_query_parameters']}")
                if e.get("has_circuit_breaker"):
                    meta_bits.append(f"circuit_breaker=true,fallback={e.get('fallback_method')}")
                meta_str = f" ({'; '.join(meta_bits)})" if meta_bits else ""
                chain_parts.append(f"{n} --[{e['type']}{meta_str}]-->")
        chain_parts.append(wp["path_nodes"][-1])
        lines.append(
            f"  P{idx} [hops={wp['logical_hops']}, service_crossings={wp['service_boundary_crossings']}]: "
            + " ".join(chain_parts)
        )

    if not topology_only:
        # Attach seed endpoint contract metadata and candidate exposed APIs
        seed_eps = endpoints_by_handler.get(traversal["seed_id"], [])
        if seed_eps:
            lines.append("SEED_EXPOSED_ENDPOINTS:")
            for ep in seed_eps:
                lines.append(
                    f"  - {ep['id']} | protocol={ep['protocol']} | {ep['http_method']} {ep['normalized_path']} | "
                    f"query_params={json.dumps(ep.get('query_parameters', []), ensure_ascii=False)} | "
                    f"req_body={ep.get('request_body_type')} | resp={ep.get('response_type')}"
                )
        cand_apis: List[str] = []
        for mid in sorted(traversal["candidates_by_method"]):
            for ep in endpoints_by_handler.get(mid, []):
                cand_apis.append(f"  - {mid} EXPOSES {ep['id']} ({ep['http_method']} {ep['normalized_path']})")
        if cand_apis:
            lines.append("UPSTREAM_EXPOSED_APIS:")
            lines.extend(cand_apis)

        # Attach Protobuf field evidence if present on any INVOKES_RPC edge
        proto_notes: Set[str] = set()
        for wp in traversal["witness_paths"]:
            for e in wp["edges"]:
                ev = e.get("evidence", {})
                if ev.get("request_fields") or ev.get("response_fields"):
                    proto_notes.add(
                        f"  - {e.get('rpc_name')}: req={ev.get('request_type')}{ev.get('request_fields', [])} "
                        f"-> resp={ev.get('response_type')}{ev.get('response_fields', [])}"
                    )
        if proto_notes:
            lines.append("PROTOBUF_CONTRACT_FIELDS:")
            lines.extend(sorted(proto_notes))

    text = "\n".join(lines)
    return {
        "evidence_id": "E_GRAPH_TOPOLOGY" if topology_only else "E_GRAPH_CONTRACT",
        "kind": "graph_topology" if topology_only else "graph_with_contract",
        "text": text,
    }


def _render_user_prompt(
    case_id: str,
    system_name: str,
    change_description: str,
    proposed_patch: str,
    seed_id: str,
    seed_mode: str,
    catalog: Dict[str, List[str]],
    evidence_blocks: List[Dict[str, Any]],
) -> str:
    sections = [
        f"CASE_ID: {case_id} | SYSTEM: {system_name} | SEED_MODE: {seed_mode}",
        f"PRIMARY_SEED_METHOD: {seed_id}",
        "CHANGE_DESCRIPTION:\n" + change_description.strip(),
        "PROPOSED_PATCH (baseline -> proposed):\n" + proposed_patch.strip(),
        "CANDIDATE_ID_CATALOG (choose predicted entity_ids ONLY from these canonical lists; NEVER include seed):\n"
        + json.dumps(catalog, separators=(",", ":"), ensure_ascii=False),
        "EVIDENCE_BLOCKS (cite using exact `evidence_id` and verbatim `quote` substring):",
    ]
    for blk in evidence_blocks:
        sections.append(f"--- [{blk['evidence_id']}] (kind={blk['kind']}) ---\n{blk['text']}")
    sections.append(OUTPUT_SCHEMA_INSTRUCTIONS)
    return "\n\n".join(sections)


def build_provider_only_retrieval_query(
    *,
    change_description: str,
    proposed_patch: str,
    seed_info: Dict[str, Any],
    change_intent_query: Optional[str] = None,
) -> str:
    """Synthesize a strictly provider-only dense retrieval query (zero consumer identifiers).

    Uses ONLY pre-deployment provider-side inputs:
    - `change_description`
    - `change_intent_query` (provider intent, if supplied)
    - `selected_seed_id` (provider service/class/method signature)
    - Changed (`+`/`-`) code lines from `proposed_patch` (excluding diff headers)
    """
    parts: List[str] = []
    if change_description and change_description.strip():
        parts.append(change_description.strip())
    if change_intent_query and change_intent_query.strip():
        parts.append(change_intent_query.strip())
    seed_id = seed_info.get("selected_seed_id", "")
    if seed_id:
        parts.append(seed_id)
    patch_lines: List[str] = []
    for raw in (proposed_patch or "").splitlines():
        if raw.startswith(("+++", "---", "diff --git", "@@")):
            continue
        if raw.startswith(("+", "-")):
            cleaned = raw[1:].strip()
            if cleaned:
                patch_lines.append(cleaned)
    if patch_lines:
        parts.append(" ".join(patch_lines[:12]))
    return "\n".join(parts).strip()


def build_llm_request(
    *,
    case_id: str,
    method_name: str,  # B4_vector_rag | B5_code_graphrag | B5_topology_only
    graph_data: Dict[str, Any],
    chunks_by_id: Dict[str, CodeChunk],
    chroma_index: OfflineChromaIndex,
    seed_info: Dict[str, Any],
    change_description: str,
    proposed_patch: str,
    retrieval_query: str,
    max_hops: int,
    token_ceiling: int,
    vector_top_k: int = 20,
    universe: Optional[Dict[str, List[str]]] = None,
    retrieval_query_mode: str = "provider_only_synthesized",
) -> Dict[str, Any]:
    """Pack a fair, equal-token-ceiling LLM request for B4 or B5 using offline tiktoken."""
    if method_name not in ("B4_vector_rag", "B5_code_graphrag", "B5_topology_only"):
        raise ValueError(f"Unsupported LLM method: {method_name}")

    enc = get_offline_tokenizer()
    seed_id = seed_info["selected_seed_id"]
    catalog = build_candidate_catalog(graph_data, seed_id=seed_id, universe=universe)

    # Mandatory evidence blocks shared by both B4 and B5: proposed patch + seed method source chunk
    mandatory_blocks: List[Dict[str, Any]] = [
        {
            "evidence_id": "E_PATCH",
            "kind": "proposed_patch",
            "text": proposed_patch.strip(),
        }
    ]
    seed_chunk_id = f"chunk::method::{seed_id}"
    if seed_chunk_id in chunks_by_id:
        sc = chunks_by_id[seed_chunk_id]
        mandatory_blocks.append(
            {
                "evidence_id": "E_SEED_SOURCE",
                "kind": "seed_source",
                "entity_id": sc.entity_id,
                "file": sc.file,
                "line_start": sc.line_start,
                "line_end": sc.line_end,
                "text": sc.document,
            }
        )

    # Verify mandatory base fits inside token_ceiling (fail-closed!)
    base_user_prompt = _render_user_prompt(
        case_id=case_id,
        system_name=graph_data["metadata"]["system"],
        change_description=change_description,
        proposed_patch=proposed_patch,
        seed_id=seed_id,
        seed_mode=seed_info["seed_mode"],
        catalog=catalog,
        evidence_blocks=mandatory_blocks,
    )
    base_tokens = count_tokens(SYSTEM_PROMPT, enc) + count_tokens(base_user_prompt, enc)
    if base_tokens > token_ceiling:
        raise ValueError(
            f"input_not_packable: mandatory base ({base_tokens} tokens) exceeds token_ceiling ({token_ceiling})"
        )

    candidate_blocks: List[Dict[str, Any]] = []
    supplied_witness_paths: List[List[str]] = []
    seen_chunk_ids: Set[str] = {seed_chunk_id}

    # Always run whole-slice ChromaDB query (used directly by B4, and as optional backfill for B5)
    vector_hits = chroma_index.query(query_text=retrieval_query, top_k=vector_top_k)

    if method_name == "B4_vector_rag":
        # Strictly graph-free: only whole-slice ChromaDB vector hits!
        for idx, hit in enumerate(vector_hits, start=1):
            cid = hit["chunk_id"]
            if cid in seen_chunk_ids:
                continue
            seen_chunk_ids.add(cid)
            candidate_blocks.append(
                {
                    "evidence_id": f"E_VEC_{idx:02d}",
                    "kind": "vector_chunk",
                    "chunk_id": cid,
                    "entity_id": hit["metadata"]["entity_id"],
                    "service": hit["metadata"]["service"],
                    "file": hit["metadata"]["file"],
                    "line_start": hit["metadata"]["line_start"],
                    "line_end": hit["metadata"]["line_end"],
                    "distance": hit["distance"],
                    "text": hit["document"],
                }
            )
    else:
        topology_only = method_name == "B5_topology_only"
        traversal = reverse_traverse_graph(graph_data, seed_id=seed_id, max_hops=max_hops)
        supplied_witness_paths = [wp["path_nodes"] for wp in traversal["witness_paths"]]

        # Priority 2: Graph witness paths (+ contract metadata unless topology_only)
        candidate_blocks.append(_format_graph_evidence_block(traversal, graph_data, topology_only=topology_only))

        # Priority 3: Source chunks of upstream methods ordered by (min_logical_hops, method_id)
        ordered_cands = sorted(
            traversal["candidates_by_method"].values(),
            key=lambda item: (item["min_logical_hops"], item["method_id"]),
        )
        for idx, cand in enumerate(ordered_cands, start=1):
            cid = f"chunk::method::{cand['method_id']}"
            if cid in seen_chunk_ids or cid not in chunks_by_id:
                continue
            seen_chunk_ids.add(cid)
            ch = chunks_by_id[cid]
            candidate_blocks.append(
                {
                    "evidence_id": f"E_GRAPH_H{cand['min_logical_hops']}_{idx:02d}",
                    "kind": "graph_hop_source",
                    "logical_hops": cand["min_logical_hops"],
                    "chunk_id": cid,
                    "entity_id": ch.entity_id,
                    "service": ch.service,
                    "file": ch.file,
                    "line_start": ch.line_start,
                    "line_end": ch.line_end,
                    "text": ch.document,
                }
            )

        # Priority 4: Optional backfill with non-duplicate top ChromaDB chunks if token budget remains
        for idx, hit in enumerate(vector_hits, start=1):
            cid = hit["chunk_id"]
            if cid in seen_chunk_ids:
                continue
            seen_chunk_ids.add(cid)
            candidate_blocks.append(
                {
                    "evidence_id": f"E_VEC_BACKFILL_{idx:02d}",
                    "kind": "vector_backfill_chunk",
                    "chunk_id": cid,
                    "entity_id": hit["metadata"]["entity_id"],
                    "service": hit["metadata"]["service"],
                    "file": hit["metadata"]["file"],
                    "line_start": hit["metadata"]["line_start"],
                    "line_end": hit["metadata"]["line_end"],
                    "distance": hit["distance"],
                    "text": hit["document"],
                }
            )

    # Greedy deterministic packing strictly respecting TOTAL_INPUT_TOKEN_CEILING
    selected_blocks = list(mandatory_blocks)
    dropped_blocks: List[Dict[str, Any]] = []
    current_user_prompt = base_user_prompt
    current_total_tokens = base_tokens

    for blk in candidate_blocks:
        trial_blocks = selected_blocks + [blk]
        trial_prompt = _render_user_prompt(
            case_id=case_id,
            system_name=graph_data["metadata"]["system"],
            change_description=change_description,
            proposed_patch=proposed_patch,
            seed_id=seed_id,
            seed_mode=seed_info["seed_mode"],
            catalog=catalog,
            evidence_blocks=trial_blocks,
        )
        trial_tokens = count_tokens(SYSTEM_PROMPT, enc) + count_tokens(trial_prompt, enc)
        if trial_tokens <= token_ceiling:
            selected_blocks = trial_blocks
            current_user_prompt = trial_prompt
            current_total_tokens = trial_tokens
        else:
            dropped_blocks.append(
                {
                    "evidence_id": blk["evidence_id"],
                    "kind": blk["kind"],
                    "reason": f"would_exceed_token_ceiling ({trial_tokens} > {token_ceiling})",
                }
            )

    assert current_total_tokens <= token_ceiling, "Token ceiling invariant violated"

    request_obj = {
        "schema": REQUEST_SCHEMA_VERSION,
        "prompt_version": PROMPT_VERSION,
        "case_id": case_id,
        "system": graph_data["metadata"]["system"],
        "protocol": graph_data["metadata"]["protocol"],
        "commit_sha": graph_data["metadata"]["commit_sha"],
        "method": method_name,
        "graph_assisted": method_name != "B4_vector_rag",
        "max_hops": max_hops,
        "seed_info": seed_info,
        "retrieval_query_mode": retrieval_query_mode,
        "effective_retrieval_query": retrieval_query,
        "candidate_catalog": catalog,
        "supplied_witness_paths": supplied_witness_paths,
        "token_budget": {
            "tokenizer": "tiktoken:cl100k_base",
            "token_ceiling": token_ceiling,
            "mandatory_base_tokens": base_tokens,
            "total_prompt_tokens": current_total_tokens,
            "system_prompt_tokens": count_tokens(SYSTEM_PROMPT, enc),
            "user_prompt_tokens": count_tokens(current_user_prompt, enc),
            "selected_evidence_count": len(selected_blocks),
            "dropped_evidence_count": len(dropped_blocks),
            "dropped_evidence": dropped_blocks,
        },
        "evidence_blocks": selected_blocks,
        "system_prompt": SYSTEM_PROMPT,
        "user_prompt": current_user_prompt,
        "labels_read": False,
        "remote_llm_calls": 0,
    }
    request_obj["request_sha256"] = sha256_text(canonical_json(request_obj))
    return request_obj
