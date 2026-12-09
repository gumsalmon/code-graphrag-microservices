"""Ragas & Deterministic Retrieval/Faithfulness Evaluator (Milestone M7).

Computes TWO complementary, zero-mock audit metrics for every LLM inference record:
1. Deterministic IR Audit (always computed offline, zero LLM judge variance):
   - `deterministic_citation_faithfulness`: exact fraction of non-unknown claims whose citations
     reference a supplied `evidence_id` with a verbatim substring match.
   - `deterministic_context_precision_ap`: Information-Retrieval Average Precision (AP@k) of
     supplied `evidence_blocks` ordered by rank against ground-truth relevant entities
     (gold impacted methods + seed method + graph contract witness block when covering >=1 gold entity).
2. Official `ragas==0.4.4` LLM-as-a-Judge Metrics (`--run-ragas-llm`):
   - `ragas.metrics.collections.Faithfulness`
   - `ragas.metrics.collections.ContextPrecisionWithReference`
   backed by real `openai.AsyncOpenAI` -> Gemini OpenAI-compatible endpoint (or custom base URL),
   with controlled backoff on transient 429/503 errors and explicit failure recording (no silent 0s).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import warnings
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple


async def compute_official_ragas_id_context_metrics(
    evidence_blocks: List[Dict[str, Any]],
    label: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute official `ragas==0.4.4` `IDBasedContextPrecision` & `IDBasedContextRecall` on entity IDs."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        from ragas.dataset_schema import SingleTurnSample
        from ragas.metrics import IDBasedContextPrecision, IDBasedContextRecall

    ref_ids: List[str] = sorted(
        set(label.get("impacted_methods", []))
        | {label["seed_id"]}
        | (
            set(label.get("structurally_reachable_non_impacted_methods", []))
            if not label.get("impacted_methods")
            else set()
        )
    )

    retrieved_ids: List[str] = []
    seen: Set[str] = set()
    for blk in evidence_blocks:
        if blk.get("evidence_id") == "E_PATCH":
            continue
        eid = blk.get("entity_id")
        kind = blk.get("kind", "")
        if isinstance(eid, str) and eid and eid not in seen:
            seen.add(eid)
            retrieved_ids.append(eid)
        elif kind in ("graph_with_contract", "graph_topology"):
            # Graph block supplies structural paths; credit distinct reference entities explicitly named in it
            text = blk.get("text", "")
            matched_any = False
            for r_id in ref_ids:
                if r_id in text and r_id not in seen:
                    seen.add(r_id)
                    retrieved_ids.append(r_id)
                    matched_any = True
            if not matched_any:
                tag = f"graph_block::{blk.get('evidence_id')}"
                seen.add(tag)
                retrieved_ids.append(tag)

    if not retrieved_ids:
        return {"ragas_id_context_precision": 0.0, "ragas_id_context_recall": 0.0}

    sample = SingleTurnSample(
        retrieved_context_ids=retrieved_ids,
        reference_context_ids=ref_ids,
    )
    cp_val = float(await IDBasedContextPrecision().single_turn_ascore(sample))
    cr_val = float(await IDBasedContextRecall().single_turn_ascore(sample))
    return {
        "ragas_id_context_precision": round(cp_val, 6),
        "ragas_id_context_recall": round(cr_val, 6),
        "retrieved_entity_count": len(retrieved_ids),
        "reference_entity_count": len(ref_ids),
    }


def compute_deterministic_context_precision_ap(
    evidence_blocks: List[Dict[str, Any]],
    label: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute rank-weighted Average Precision (AP@k) of retrieved context blocks vs ground truth."""
    relevant_entities: Set[str] = set(label.get("impacted_methods", []))
    relevant_entities.add(label["seed_id"])
    # For negative controls, structurally reachable callers are the relevant verification context
    if not label.get("impacted_methods"):
        relevant_entities.update(label.get("structurally_reachable_non_impacted_methods", []))

    # Exclude mandatory E_PATCH from retrieval precision denominator; score retrieved evidence blocks
    retrieved = [b for b in evidence_blocks if b.get("evidence_id") != "E_PATCH"]
    if not retrieved:
        return {"ap": 0.0, "relevant_blocks": 0, "total_blocks": 0, "relevant_flags": []}

    rel_flags: List[int] = []
    for blk in retrieved:
        eid = blk.get("entity_id")
        kind = blk.get("kind", "")
        text = blk.get("text", "")
        is_rel = False
        if isinstance(eid, str) and eid in relevant_entities:
            is_rel = True
        elif kind in ("graph_with_contract", "graph_topology"):
            # Graph block is relevant iff it contains >=1 relevant non-seed entity or seed
            is_rel = any(ent in text for ent in relevant_entities)
        rel_flags.append(1 if is_rel else 0)

    hits = 0
    prec_sum = 0.0
    for rank, flag in enumerate(rel_flags, start=1):
        if flag == 1:
            hits += 1
            prec_sum += hits / rank

    ap = prec_sum / hits if hits > 0 else 0.0
    return {
        "ap": round(ap, 6),
        "relevant_blocks": hits,
        "total_blocks": len(retrieved),
        "relevant_flags": rel_flags,
    }


def compute_deterministic_citation_faithfulness(
    request: Dict[str, Any],
    prediction: Optional[Dict[str, Any]],
    valid: bool,
) -> Dict[str, Any]:
    """Compute exact fraction of claimed statements backed by verbatim quotes in supplied evidence."""
    if not valid or not isinstance(prediction, dict):
        return {
            "faithfulness": 0.0,
            "verified_claims": 0,
            "total_claims": 0,
            "verified_citations": 0,
            "total_citations": 0,
        }

    ev_map = {
        b["evidence_id"]: b["text"]
        for b in request.get("evidence_blocks", [])
        if isinstance(b.get("evidence_id"), str) and isinstance(b.get("text"), str)
    }

    claims: List[Dict[str, Any]] = []
    if isinstance(prediction.get("summary"), dict):
        claims.append({"is_abstention": False, "citations": prediction["summary"].get("citations", [])})
    for key in ("method_impacts", "api_impacts", "service_impacts"):
        for item in prediction.get(key, []) or []:
            is_abs = (
                item.get("behavioral_impact") == "unknown"
                and item.get("requires_code_change") == "unknown"
                and item.get("dependency_status") == "unknown"
            )
            claims.append({"is_abstention": is_abs, "citations": item.get("citations", [])})

    non_abs_claims = [c for c in claims if not c["is_abstention"]]
    verified_claims = 0
    total_cit = 0
    verified_cit = 0

    for cl in non_abs_claims:
        cits = cl.get("citations") or []
        all_ok = len(cits) > 0
        for cit in cits:
            total_cit += 1
            eid = cit.get("evidence_id")
            quote = cit.get("quote")
            ok = isinstance(eid, str) and isinstance(quote, str) and eid in ev_map and quote in ev_map[eid]
            if ok:
                verified_cit += 1
            else:
                all_ok = False
        if all_ok:
            verified_claims += 1

    faith = (verified_claims / len(non_abs_claims)) if non_abs_claims else 1.0
    return {
        "faithfulness": round(faith, 6),
        "verified_claims": verified_claims,
        "total_claims": len(non_abs_claims),
        "verified_citations": verified_cit,
        "total_citations": total_cit,
    }


def render_prediction_response_text(prediction: Dict[str, Any]) -> str:
    """Render structured 3-level JSON prediction into concise natural-language claims for Ragas."""
    lines = []
    summary = prediction.get("summary", {})
    if isinstance(summary, dict) and summary.get("text"):
        lines.append(f"Summary: {summary['text']}")
    for lvl_name, key in (
        ("Impacted Methods", "method_impacts"),
        ("Impacted APIs", "api_impacts"),
        ("Impacted Services", "service_impacts"),
    ):
        items = prediction.get(key, []) or []
        if not items:
            lines.append(f"{lvl_name}: none.")
        else:
            for it in items:
                lines.append(
                    f"{lvl_name} - {it.get('entity_id')}: behavioral_impact={it.get('behavioral_impact')}, "
                    f"rationale={it.get('rationale')}"
                )
    return "\n".join(lines)


def render_reference_text(label: Dict[str, Any]) -> str:
    """Render independent ground-truth label as reference answer for Ragas ContextPrecisionWithReference."""
    im = label.get("impacted_methods", [])
    ia = label.get("impacted_apis", [])
    isvc = label.get("impacted_services", [])
    if not im and not ia and not isvc:
        return (
            f"No downstream behavioral impact (non-breaking change on {label['seed_id']}). "
            f"Structurally reachable non-impacted callers: {', '.join(label.get('structurally_reachable_non_impacted_methods', []))}."
        )
    return (
        f"Impacted methods: {', '.join(im) if im else 'none'}. "
        f"Impacted APIs: {', '.join(ia) if ia else 'none'}. "
        f"Impacted services: {', '.join(isvc) if isvc else 'none'}."
    )


async def run_ragas_llm_for_item(
    *,
    faithfulness_metric: Any,
    cp_metric: Any,
    request: Dict[str, Any],
    prediction: Optional[Dict[str, Any]],
    label: Dict[str, Any],
    valid: bool,
    max_retries: int = 5,
) -> Dict[str, Any]:
    """Run real `ragas==0.4.4` Faithfulness & ContextPrecisionWithReference for one prediction."""
    if not valid or not isinstance(prediction, dict):
        return {
            "status": "skipped_invalid_prediction",
            "faithfulness": None,
            "context_precision": None,
            "error": None,
        }

    # Extract actual CHANGE_DESCRIPTION line from user_prompt
    change_desc = ""
    prompt_lines = (request.get("user_prompt") or "").splitlines()
    for idx, ln in enumerate(prompt_lines):
        if ln.strip() == "CHANGE_DESCRIPTION:" and idx + 1 < len(prompt_lines):
            change_desc = prompt_lines[idx + 1].strip()
            break

    user_input = (
        f"Perform microservice Change Impact Analysis for case {label['case_id']} "
        f"(seed {label['seed_id']}): {change_desc}"
    )
    response_text = render_prediction_response_text(prediction)
    reference_text = render_reference_text(label)
    # Include all cited/mandatory/graph blocks (up to 18 blocks) so Faithfulness sees every cited block
    cited_ids: Set[str] = set()
    for cit in (prediction.get("summary") or {}).get("citations", []) or []:
        if cit.get("evidence_id"):
            cited_ids.add(cit["evidence_id"])
    for key in ("method_impacts", "api_impacts", "service_impacts"):
        for it in prediction.get(key, []) or []:
            for cit in it.get("citations", []) or []:
                if cit.get("evidence_id"):
                    cited_ids.add(cit["evidence_id"])

    all_blocks = request.get("evidence_blocks", [])
    prioritized = [
        b for b in all_blocks if b.get("evidence_id") in cited_ids or b.get("evidence_id") in ("E_PATCH", "E_SEED_SOURCE")
    ]
    for b in all_blocks:
        if b not in prioritized:
            prioritized.append(b)
    faith_contexts = [
        f"[{b.get('evidence_id')}] {b.get('text', '')[:1600]}"
        for b in prioritized[:18]
    ]
    # For ContextPrecisionWithReference, use top-6 retrieved blocks (excluding E_PATCH) to respect Free Tier RPM
    cp_contexts = [
        f"[{b.get('evidence_id')}] entity={b.get('entity_id') or b.get('kind')}\n{b.get('text', '')[:1400]}"
        for b in all_blocks
        if b.get("evidence_id") != "E_PATCH"
    ][:6]

    async def _score_with_retry(coro_factory):
        last_err = None
        for attempt in range(1, max_retries + 1):
            try:
                res = await coro_factory()
                val = getattr(res, "value", res)
                val_f = float(val)
                if math.isnan(val_f):
                    raise ValueError("Ragas returned NaN metric value")
                return round(val_f, 6), None
            except Exception as exc:  # Explicitly logged, never silently swallowed
                msg = str(exc)
                last_err = f"attempt {attempt}: {type(exc).__name__}: {msg[:300]}"
                if "requests per day" in msg.lower() or "per day limit exceeded" in msg.lower():
                    break
                if attempt < max_retries:
                    await asyncio.sleep(5.0 * attempt)
        return None, last_err

    f_val, f_err = await _score_with_retry(
        lambda: faithfulness_metric.ascore(
            user_input=user_input,
            response=response_text,
            retrieved_contexts=faith_contexts,
        )
    )
    await asyncio.sleep(2.5)
    cp_val, cp_err = await _score_with_retry(
        lambda: cp_metric.ascore(
            user_input=user_input,
            reference=reference_text,
            retrieved_contexts=cp_contexts,
        )
    )
    await asyncio.sleep(2.5)

    errs = [e for e in (f_err, cp_err) if e]
    return {
        "status": "ok" if not errs else "partial_or_failed_judge",
        "faithfulness": f_val,
        "context_precision": cp_val,
        "errors": errs,
    }


def _avg(vals: List[float]) -> Optional[float]:
    clean = [v for v in vals if v is not None and not math.isnan(v)]
    return round(sum(clean) / len(clean), 6) if clean else None


async def evaluate_ragas_bundle(
    items: List[Dict[str, Any]],
    labels_by_case: Dict[str, Dict[str, Any]],
    *,
    run_ragas_llm: bool = False,
    judge_model: str = "gemini-3.5-flash-lite",
    judge_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/",
) -> Dict[str, Any]:
    import ragas

    faith_metric = None
    cp_metric = None
    if run_ragas_llm:
        api_key = os.environ.get("RAGAS_JUDGE_API_KEY") or os.environ.get("GEMINI_API_KEY") or os.environ.get("OPENAI_API_KEY")
        if not api_key:
            raise RuntimeError("RAGAS_JUDGE_API_KEY / GEMINI_API_KEY / OPENAI_API_KEY required for --run-ragas-llm")
        import openai
        from ragas.llms import llm_factory
        from ragas.metrics.collections import ContextPrecisionWithReference, Faithfulness

        client = openai.AsyncOpenAI(api_key=api_key, base_url=judge_base_url, timeout=90.0)
        ragas_llm = llm_factory(model=judge_model, provider="openai", client=client, max_tokens=4096)
        faith_metric = Faithfulness(llm=ragas_llm)
        cp_metric = ContextPrecisionWithReference(llm=ragas_llm)

    per_record: List[Dict[str, Any]] = []
    by_config: Dict[str, List[Dict[str, Any]]] = defaultdict(list)

    for item in items:
        if item.get("request") is None:
            # Deterministic B1 has no retrieved LLM prompt/context blocks
            continue
        case_id = item["case_id"]
        label = labels_by_case[case_id]
        req = item["request"]
        pred = item.get("prediction")
        valid = bool(item.get("valid", True))

        det_cp = compute_deterministic_context_precision_ap(req.get("evidence_blocks", []), label)
        det_faith = compute_deterministic_citation_faithfulness(req, pred, valid=valid)
        ragas_id_ctx = await compute_official_ragas_id_context_metrics(req.get("evidence_blocks", []), label)

        ragas_llm_res = None
        if run_ragas_llm:
            ragas_llm_res = await run_ragas_llm_for_item(
                faithfulness_metric=faith_metric,
                cp_metric=cp_metric,
                request=req,
                prediction=pred,
                label=label,
                valid=valid,
            )

        rec = {
            "config_key": item["config_key"],
            "method": item["method"],
            "case_id": case_id,
            "system": label["system"],
            "repetition": int(item.get("repetition", 1)),
            "valid": valid,
            "deterministic_citation_faithfulness": det_faith["faithfulness"],
            "deterministic_context_precision_ap": det_cp["ap"],
            "ragas_id_context_precision": ragas_id_ctx["ragas_id_context_precision"],
            "ragas_id_context_recall": ragas_id_ctx["ragas_id_context_recall"],
            "deterministic_details": {
                "faithfulness": det_faith,
                "context_precision": det_cp,
                "ragas_id_based": ragas_id_ctx,
            },
            "ragas_llm": ragas_llm_res,
        }
        per_record.append(rec)
        by_config[item["config_key"]].append(rec)

    summary_by_config: Dict[str, Any] = {}
    for cfg_key, recs in sorted(by_config.items()):
        summary_by_config[cfg_key] = {
            "count": len(recs),
            "deterministic_citation_faithfulness_mean": _avg(
                [r["deterministic_citation_faithfulness"] for r in recs]
            ),
            "deterministic_context_precision_ap_mean": _avg(
                [r["deterministic_context_precision_ap"] for r in recs]
            ),
            "ragas_id_context_precision_mean": _avg(
                [r["ragas_id_context_precision"] for r in recs]
            ),
            "ragas_id_context_recall_mean": _avg(
                [r["ragas_id_context_recall"] for r in recs]
            ),
            "ragas_llm_faithfulness_mean": _avg(
                [r["ragas_llm"]["faithfulness"] for r in recs if r["ragas_llm"]]
            )
            if run_ragas_llm
            else None,
            "ragas_llm_context_precision_mean": _avg(
                [r["ragas_llm"]["context_precision"] for r in recs if r["ragas_llm"]]
            )
            if run_ragas_llm
            else None,
            "ragas_llm_ok_count": sum(
                1 for r in recs if r["ragas_llm"] and r["ragas_llm"]["status"] == "ok"
            )
            if run_ragas_llm
            else 0,
        }

    return {
        "schema": "code-graphrag-ragas-metrics/2",
        "ragas_version": ragas.__version__,
        "ragas_llm_enabled": run_ragas_llm,
        "judge_model": judge_model if run_ragas_llm else None,
        "total_records": len(per_record),
        "summary_by_config": summary_by_config,
        "per_record": per_record,
    }


def main() -> None:
    cli = argparse.ArgumentParser(description="Compute deterministic & Ragas Faithfulness/Context Precision.")
    cli.add_argument("--input-manifest", type=Path, required=True)
    cli.add_argument("--labels-dir", type=Path, required=True)
    cli.add_argument("--output-dir", type=Path, required=True)
    cli.add_argument("--run-ragas-llm", action="store_true")
    cli.add_argument("--judge-model", default="gemini-3.5-flash-lite")
    cli.add_argument("--judge-base-url", default="https://generativelanguage.googleapis.com/v1beta/openai/")
    args = cli.parse_args()

    bundle = json.loads(args.input_manifest.read_text(encoding="utf-8"))
    labels_by_case = {
        json.loads(p.read_text(encoding="utf-8"))["case_id"]: json.loads(p.read_text(encoding="utf-8"))
        for p in sorted(args.labels_dir.glob("*.labels.json"))
    }

    res = asyncio.run(
        evaluate_ragas_bundle(
            bundle["items"],
            labels_by_case,
            run_ragas_llm=args.run_ragas_llm,
            judge_model=args.judge_model,
            judge_base_url=args.judge_base_url,
        )
    )
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / "ragas_metrics.json").write_text(
        json.dumps(res, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "status": "ok",
                "ragas_version": res["ragas_version"],
                "ragas_llm_enabled": res["ragas_llm_enabled"],
                "total_records": res["total_records"],
                "summary_by_config": res["summary_by_config"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
