"""Container CLI entry point for Unified Pipeline `prepare` stage (Milestone M4).

Runs inside `code-graphrag-env:py311` with `--network none` and read-only source/graph/cache mounts.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List

from pipeline.unified.context_builder import (
    build_b1_prediction,
    build_llm_request,
    build_provider_only_retrieval_query,
)
from pipeline.unified.indexer import OfflineChromaIndex, build_whole_slice_chunks, serialize_chunks
from pipeline.unified.seed_locator import locate_known_seed, locate_semantic_seed


def main() -> None:
    cli = argparse.ArgumentParser(description="Prepare unified B1/B4/B5 requests offline under equal token ceiling.")
    cli.add_argument("--scenario-json", type=Path, required=True)
    cli.add_argument("--graph-json", type=Path, required=True)
    cli.add_argument("--source-root", type=Path, required=True)
    cli.add_argument("--output-dir", type=Path, required=True)
    cli.add_argument("--methods", required=True, help="Comma-separated subset of B1,B4,B5,B5_topology_only")
    cli.add_argument("--hops", required=True, help="Comma-separated subset of 1,2,3")
    cli.add_argument("--seed-modes", default="known", help="Comma-separated subset of known,semantic")
    cli.add_argument("--token-ceiling", type=int, default=6000)
    cli.add_argument("--vector-top-k", type=int, default=20)
    args = cli.parse_args()

    scenario: Dict[str, Any] = json.loads(args.scenario_json.read_text(encoding="utf-8"))
    graph_data: Dict[str, Any] = json.loads(args.graph_json.read_text(encoding="utf-8"))
    methods = [m.strip() for m in args.methods.split(",") if m.strip()]
    hops = [int(h.strip()) for h in args.hops.split(",") if h.strip()]
    seed_modes = [s.strip() for s in args.seed_modes.split(",") if s.strip()]

    args.output_dir.mkdir(parents=True, exist_ok=True)
    chroma_dir = args.output_dir / "chroma-db"
    if chroma_dir.exists():
        raise RuntimeError(f"Refusing to overwrite existing chroma-db directory: {chroma_dir}")

    # 1. Build whole-slice AST chunks & persist offline ChromaDB index
    chunks = build_whole_slice_chunks(
        graph_data=graph_data,
        source_root=args.source_root.resolve(),
        proto_rel_path=scenario.get("proto_rel_path"),
    )
    chunks_by_id = {c.chunk_id: c for c in chunks}
    index = OfflineChromaIndex(persist_dir=chroma_dir, collection_name=f"slice_{scenario['case_id']}")
    index_stats = index.index_chunks(chunks)

    (args.output_dir / "corpus.json").write_text(
        json.dumps(serialize_chunks(chunks), indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (args.output_dir / "index_manifest.json").write_text(
        json.dumps(index_stats, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # 2. Locate seed(s)
    seed_results: Dict[str, Dict[str, Any]] = {}
    for sm in seed_modes:
        if sm == "known":
            seed_results["known"] = locate_known_seed(graph_data, scenario["seed_id"])
        elif sm == "semantic":
            seed_results["semantic"] = locate_semantic_seed(
                graph_data=graph_data,
                index=index,
                change_intent_query=scenario["change_intent_query"],
                top_k=5,
                reference_seed_id=scenario.get("seed_id"),
            )
        else:
            raise ValueError(f"Unsupported seed mode: {sm}")

    # 3. Generate B1 predictions and B4/B5 LLM request payloads
    configs_dir = args.output_dir / "configs"
    configs_dir.mkdir(parents=True, exist_ok=True)
    artifacts: List[Dict[str, Any]] = []
    token_audit: List[Dict[str, Any]] = []

    for sm in seed_modes:
        seed_info = seed_results[sm]
        for hop in hops:
            for m in methods:
                if m == "B1":
                    pred = build_b1_prediction(
                        graph_data=graph_data,
                        seed_info=seed_info,
                        max_hops=hop,
                        universe=scenario.get("universe"),
                    )
                    fname = f"B1_graph_only__seed-{sm}__hop-{hop}.prediction.json"
                    (configs_dir / fname).write_text(
                        json.dumps(pred, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
                    )
                    artifacts.append(
                        {
                            "config_id": f"B1_graph_only__seed-{sm}__hop-{hop}",
                            "method": "B1_graph_only",
                            "seed_mode": sm,
                            "max_hops": hop,
                            "file": f"configs/{fname}",
                            "kind": "deterministic_prediction",
                            "counts": {
                                "methods": len(pred["method_impacts"]),
                                "apis": len(pred["api_impacts"]),
                                "services": len(pred["service_impacts"]),
                            },
                        }
                    )
                elif m in ("B4", "B5", "B5_topology_only"):
                    # B4 is graph-free so hop doesn't change B4 context; avoid duplicate alias runs unless hop == max(hops)
                    if m == "B4" and hop != max(hops):
                        continue
                    method_key = (
                        "B4_vector_rag"
                        if m == "B4"
                        else ("B5_topology_only" if m == "B5_topology_only" else "B5_code_graphrag")
                    )
                    effective_retrieval_query = build_provider_only_retrieval_query(
                        change_description=scenario["change_description"],
                        proposed_patch=scenario["proposed_patch"],
                        seed_info=seed_info,
                        change_intent_query=scenario.get("change_intent_query"),
                    )
                    req = build_llm_request(
                        case_id=scenario["case_id"],
                        method_name=method_key,
                        graph_data=graph_data,
                        chunks_by_id=chunks_by_id,
                        chroma_index=index,
                        seed_info=seed_info,
                        change_description=scenario["change_description"],
                        proposed_patch=scenario["proposed_patch"],
                        retrieval_query=effective_retrieval_query,
                        max_hops=hop,
                        token_ceiling=args.token_ceiling,
                        vector_top_k=args.vector_top_k,
                        universe=scenario.get("universe"),
                        retrieval_query_mode="provider_only_synthesized",
                    )
                    tag_hop = "na" if m == "B4" else str(hop)
                    config_id = f"{method_key}__seed-{sm}__hop-{tag_hop}"
                    fname = f"{config_id}.request.json"
                    (configs_dir / fname).write_text(
                        json.dumps(req, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
                    )
                    artifacts.append(
                        {
                            "config_id": config_id,
                            "method": method_key,
                            "seed_mode": sm,
                            "max_hops": None if m == "B4" else hop,
                            "file": f"configs/{fname}",
                            "kind": "llm_request",
                            "request_sha256": req["request_sha256"],
                            "total_prompt_tokens": req["token_budget"]["total_prompt_tokens"],
                            "token_ceiling": req["token_budget"]["token_ceiling"],
                        }
                    )
                    token_audit.append(
                        {
                            "config_id": config_id,
                            "method": method_key,
                            "seed_mode": sm,
                            "max_hops": None if m == "B4" else hop,
                            "token_ceiling": req["token_budget"]["token_ceiling"],
                            "mandatory_base_tokens": req["token_budget"]["mandatory_base_tokens"],
                            "total_prompt_tokens": req["token_budget"]["total_prompt_tokens"],
                            "within_ceiling": req["token_budget"]["total_prompt_tokens"]
                            <= req["token_budget"]["token_ceiling"],
                            "selected_evidence_count": req["token_budget"]["selected_evidence_count"],
                            "dropped_evidence_count": req["token_budget"]["dropped_evidence_count"],
                        }
                    )
                else:
                    raise ValueError(f"Unsupported method '{m}'")

    summary = {
        "schema": "code-graphrag-unified-prepare/2",
        "status": "prepared_unified_requests_no_llm",
        "case_id": scenario["case_id"],
        "system": graph_data["metadata"]["system"],
        "commit_sha": graph_data["metadata"]["commit_sha"],
        "token_ceiling": args.token_ceiling,
        "index_stats": index_stats,
        "seed_results": seed_results,
        "artifacts": artifacts,
        "token_audit": token_audit,
        "labels_read": False,
        "remote_llm_calls": 0,
    }
    (args.output_dir / "prepare_manifest.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "status": summary["status"],
                "case_id": summary["case_id"],
                "chunk_count": index_stats["chunk_count"],
                "artifact_count": len(artifacts),
                "all_within_token_ceiling": all(t["within_ceiling"] for t in token_audit),
                "labels_read": False,
                "remote_llm_calls": 0,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
