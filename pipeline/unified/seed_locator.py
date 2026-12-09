"""Seed localization supporting both `known-seed` (from diff) and `semantic-seed` (ChromaDB search).

Invariants:
- `known-seed`: validates canonical seed ID directly against `graph["methods"]` (fail-closed).
- `semantic-seed`: locates top candidate Method(s) purely from a natural-language
  `change_intent_query` via ChromaDB vector search (never reads gold labels or diff file paths!).
  Records Top-1 / Top-3 / Top-5 localization diagnostics separately for M8 ablation analysis.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from .indexer import OfflineChromaIndex


def locate_known_seed(graph_data: Dict[str, Any], seed_id: str) -> Dict[str, Any]:
    methods = {m["id"]: m for m in graph_data.get("methods", [])}
    if seed_id not in methods:
        raise ValueError(f"Known seed '{seed_id}' not found in KnowledgeGraph methods")
    m = methods[seed_id]
    return {
        "seed_mode": "known",
        "selected_seed_id": m["id"],
        "selected_seed_service": m["service"],
        "selected_seed_file": m["file"],
        "selected_seed_line_start": int(m["line_start"]),
        "selected_seed_line_end": int(m["line_end"]),
        "localization_candidates": [
            {"rank": 1, "entity_id": m["id"], "distance": 0.0, "service": m["service"]}
        ],
    }


def locate_semantic_seed(
    graph_data: Dict[str, Any],
    index: OfflineChromaIndex,
    change_intent_query: str,
    top_k: int = 5,
    reference_seed_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Locate the starting changed Method via semantic vector search over method chunks only."""
    if not change_intent_query or not change_intent_query.strip():
        raise ValueError("semantic-seed mode requires a non-empty natural-language change_intent_query")

    ranked = index.query(query_text=change_intent_query.strip(), top_k=top_k, kind_filter="method")
    if not ranked:
        raise RuntimeError("Semantic seed localization returned zero method candidates")

    methods = {m["id"]: m for m in graph_data.get("methods", [])}
    candidates: List[Dict[str, Any]] = []
    for rank_idx, item in enumerate(ranked, start=1):
        eid = item["metadata"]["entity_id"]
        if eid not in methods:
            continue
        candidates.append(
            {
                "rank": rank_idx,
                "entity_id": eid,
                "distance": item["distance"],
                "service": item["metadata"]["service"],
                "file": item["metadata"]["file"],
            }
        )
    if not candidates:
        raise RuntimeError("None of the semantic-seed candidates resolved to a valid MethodNode")

    top1 = methods[candidates[0]["entity_id"]]
    # Diagnostic hit flags (strictly for post-hoc M8 ablation reporting; never injected into prompts)
    diagnostics: Dict[str, Any] = {}
    if reference_seed_id is not None:
        cand_ids = [c["entity_id"] for c in candidates]
        diagnostics = {
            "hit_at_1": reference_seed_id in cand_ids[:1],
            "hit_at_3": reference_seed_id in cand_ids[:3],
            "hit_at_5": reference_seed_id in cand_ids[:5],
            "reference_rank": (cand_ids.index(reference_seed_id) + 1) if reference_seed_id in cand_ids else None,
        }

    return {
        "seed_mode": "semantic",
        "change_intent_query": change_intent_query.strip(),
        "selected_seed_id": top1["id"],
        "selected_seed_service": top1["service"],
        "selected_seed_file": top1["file"],
        "selected_seed_line_start": int(top1["line_start"]),
        "selected_seed_line_end": int(top1["line_end"]),
        "localization_candidates": candidates,
        "localization_diagnostics": diagnostics,
    }
