"""Multi-level Change Impact Analysis (CIA) Scorer & Exact Statistical Tests (Milestone M7).

Scientific invariants (AGENTS.md):
- Evaluates 3 abstraction levels: `method`, `api`, `service`.
- Positive prediction iff `behavioral_impact == "likely"`.
- Abstention (`behavioral_impact == "unknown"`) NEVER shrinks Recall denominator (counts as FN if gold).
- Invalid / failed predictions are NEVER dropped (scored as empty positive set with `valid=False`).
- Negative-case (`|G| == 0`) handled transparently:
  - `|G|==0, |P|==0` => `precision=1.0, recall=1.0, f1=1.0, exact_match_negative=True`
  - `|G|==0, |P|>0` => `precision=0.0, recall=1.0, f1=0.0, exact_match_negative=False`
- Computes:
  - Micro & Macro Precision / Recall / F1 per method/config at `method`, `api`, `service` levels
  - Stratified Method Recall & FP by hop depth (`hop=1`, `hop=2`, `hop=3`)
  - Breakdown by system (`petclinic`, `online-boutique`) and `change_category`
  - Containment Specificity on `structurally_reachable_non_impacted_methods`
  - Exact paired two-sided sign-flip permutation test (`n <= 16`) or seeded Monte Carlo (`n > 16`)
"""
from __future__ import annotations

import argparse
import csv
import itertools
import json
import math
import random
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple


def compute_prf(tp: int, fp: int, fn: int, *, gold_empty: bool = False) -> Dict[str, Any]:
    """Compute Precision, Recall, F1 with strict handling of empty-gold negative controls."""
    if gold_empty:
        if fp == 0:
            return {
                "tp": 0,
                "fp": 0,
                "fn": 0,
                "precision": 1.0,
                "recall": 1.0,
                "f1": 1.0,
                "exact_match_negative": True,
            }
        return {
            "tp": 0,
            "fp": fp,
            "fn": 0,
            "precision": 0.0,
            "recall": 1.0,
            "f1": 0.0,
            "exact_match_negative": False,
        }

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 6),
        "recall": round(recall, 6),
        "f1": round(f1, 6),
        "exact_match_negative": None,
    }


def extract_level_predictions(
    prediction: Optional[Dict[str, Any]],
    level: str,
    valid: bool = True,
) -> Dict[str, Any]:
    """Extract positive (`likely`), negative (`unlikely`), and abstention (`unknown`) entity sets."""
    key_map = {
        "method": "method_impacts",
        "api": "api_impacts",
        "service": "service_impacts",
    }
    if level not in key_map:
        raise ValueError(f"Unsupported abstraction level: {level}")

    if not valid or not isinstance(prediction, dict):
        return {
            "likely": set(),
            "unlikely": set(),
            "unknown": set(),
            "hops_by_entity": {},
        }

    likely: Set[str] = set()
    unlikely: Set[str] = set()
    unknown: Set[str] = set()
    hops_by_entity: Dict[str, Optional[int]] = {}

    for item in prediction.get(key_map[level], []) or []:
        eid = item.get("entity_id")
        if not isinstance(eid, str) or not eid:
            continue
        bi = item.get("behavioral_impact")
        if bi == "likely":
            likely.add(eid)
        elif bi == "unlikely":
            unlikely.add(eid)
        elif bi == "unknown":
            unknown.add(eid)
        if level == "method":
            hops_by_entity[eid] = item.get("logical_hops")
        elif level == "api":
            hops_by_entity[eid] = item.get("logical_hops")
        else:
            hops_by_entity[eid] = item.get("min_logical_hops")

    return {
        "likely": likely,
        "unlikely": unlikely,
        "unknown": unknown,
        "hops_by_entity": hops_by_entity,
    }


def score_single_prediction(
    prediction: Optional[Dict[str, Any]],
    label: Dict[str, Any],
    *,
    valid: bool = True,
    validation_metrics: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Score a single prediction against its ground-truth label across all 3 levels and 1–3 hops."""
    gold_by_level = {
        "method": set(label.get("impacted_methods", [])),
        "api": set(label.get("impacted_apis", [])),
        "service": set(label.get("impacted_services", [])),
    }
    level_scores: Dict[str, Any] = {}

    for lvl in ("method", "api", "service"):
        gold = gold_by_level[lvl]
        parsed = extract_level_predictions(prediction, lvl, valid=valid)
        pred_pos = parsed["likely"]
        tp_set = pred_pos & gold
        fp_set = pred_pos - gold
        fn_set = gold - pred_pos

        if not valid and len(gold) == 0:
            prf = {
                "tp": 0,
                "fp": 0,
                "fn": 0,
                "precision": 0.0,
                "recall": 0.0,
                "f1": 0.0,
                "exact_match_negative": False,
            }
        else:
            prf = compute_prf(len(tp_set), len(fp_set), len(fn_set), gold_empty=(len(gold) == 0))
        prf["gold_count"] = len(gold)
        prf["pred_likely_count"] = len(pred_pos)
        prf["pred_unlikely_count"] = len(parsed["unlikely"])
        prf["pred_unknown_count"] = len(parsed["unknown"])
        prf["abstention_on_gold_count"] = len(parsed["unknown"] & gold)
        prf["tp_ids"] = sorted(tp_set)
        prf["fp_ids"] = sorted(fp_set)
        prf["fn_ids"] = sorted(fn_set)
        level_scores[lvl] = prf

    # Stratified method evaluation by hop depth (1, 2, 3)
    method_parsed = extract_level_predictions(prediction, "method", valid=valid)
    pred_methods = method_parsed["likely"]
    gold_methods = gold_by_level["method"]
    hop_depths: Dict[str, int] = label.get("method_hop_depths", {}) or {}
    per_hop: Dict[str, Any] = {}
    for hop in (1, 2, 3):
        gold_h = {m for m, h in hop_depths.items() if int(h) == hop}
        tp_h = pred_methods & gold_h
        fn_h = gold_h - pred_methods
        fp_h = {
            m
            for m in (pred_methods - gold_methods)
            if method_parsed["hops_by_entity"].get(m) == hop
        }
        per_hop[str(hop)] = {
            "gold_count": len(gold_h),
            "tp": len(tp_h),
            "fn": len(fn_h),
            "fp_at_hop": len(fp_h),
            "recall": round(len(tp_h) / len(gold_h), 6) if gold_h else None,
        }

    # Containment specificity on structurally reachable non-impacted methods
    non_imp_reachable = set(label.get("structurally_reachable_non_impacted_methods", []) or [])
    if non_imp_reachable:
        if not valid:
            false_alarms_on_reachable = set()
            containment_specificity = 0.0
        else:
            false_alarms_on_reachable = pred_methods & non_imp_reachable
            containment_specificity = round(
                (len(non_imp_reachable) - len(false_alarms_on_reachable)) / len(non_imp_reachable), 6
            )
    else:
        false_alarms_on_reachable = set()
        containment_specificity = None

    # Citation & witness path grounding rates from validator telemetry
    vm = validation_metrics or {}
    tot_cit = int(vm.get("total_citations", 0) or 0)
    ver_cit = int(vm.get("verified_citations", 0) or 0)
    cit_rate = round(ver_cit / tot_cit, 6) if tot_cit > 0 else None

    return {
        "case_id": label["case_id"],
        "system": label["system"],
        "split": label["split"],
        "change_category": label["change_category"],
        "valid": bool(valid),
        "levels": level_scores,
        "method_by_hop": per_hop,
        "containment": {
            "reachable_non_impacted_count": len(non_imp_reachable),
            "false_alarm_count": len(false_alarms_on_reachable),
            "false_alarm_ids": sorted(false_alarms_on_reachable),
            "specificity": containment_specificity,
        },
        "grounding": {
            "total_citations": tot_cit,
            "verified_citations": ver_cit,
            "citation_grounding_rate": cit_rate,
            "verified_witness_paths": int(vm.get("verified_witness_paths", 0) or 0),
            "unverified_source_paths": int(vm.get("unverified_source_paths", 0) or 0),
        },
    }


def _mean_std(values: Sequence[float]) -> Tuple[Optional[float], Optional[float]]:
    if not values:
        return None, None
    mean = sum(values) / len(values)
    if len(values) == 1:
        return round(mean, 6), 0.0
    var = sum((v - mean) ** 2 for v in values) / (len(values) - 1)
    return round(mean, 6), round(math.sqrt(var), 6)


def aggregate_records(case_scores: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Aggregate Micro & Macro P/R/F1, hop breakdown, containment specificity, and validity rate."""
    if not case_scores:
        return {"count": 0}

    out: Dict[str, Any] = {
        "count": len(case_scores),
        "valid_count": sum(1 for r in case_scores if r["valid"]),
        "valid_rate": round(sum(1 for r in case_scores if r["valid"]) / len(case_scores), 6),
        "levels": {},
        "method_by_hop": {},
    }

    for lvl in ("method", "api", "service"):
        tp = sum(r["levels"][lvl]["tp"] for r in case_scores)
        fp = sum(r["levels"][lvl]["fp"] for r in case_scores)
        fn = sum(r["levels"][lvl]["fn"] for r in case_scores)
        total_gold = sum(r["levels"][lvl]["gold_count"] for r in case_scores)
        micro = compute_prf(tp, fp, fn, gold_empty=(total_gold == 0))

        p_mean, p_std = _mean_std([r["levels"][lvl]["precision"] for r in case_scores])
        r_mean, r_std = _mean_std([r["levels"][lvl]["recall"] for r in case_scores])
        f_mean, f_std = _mean_std([r["levels"][lvl]["f1"] for r in case_scores])

        neg_cases = [r for r in case_scores if r["levels"][lvl]["gold_count"] == 0]
        neg_exact = (
            round(
                sum(1 for r in neg_cases if r["levels"][lvl]["exact_match_negative"]) / len(neg_cases), 6
            )
            if neg_cases
            else None
        )
        out["levels"][lvl] = {
            "micro": micro,
            "macro": {
                "precision_mean": p_mean,
                "precision_std": p_std,
                "recall_mean": r_mean,
                "recall_std": r_std,
                "f1_mean": f_mean,
                "f1_std": f_std,
            },
            "negative_exact_match_rate": neg_exact,
            "total_unknown_predictions": sum(r["levels"][lvl]["pred_unknown_count"] for r in case_scores),
            "total_abstention_on_gold": sum(r["levels"][lvl]["abstention_on_gold_count"] for r in case_scores),
        }

    for hop in ("1", "2", "3"):
        g_tot = sum(r["method_by_hop"][hop]["gold_count"] for r in case_scores)
        tp_tot = sum(r["method_by_hop"][hop]["tp"] for r in case_scores)
        fn_tot = sum(r["method_by_hop"][hop]["fn"] for r in case_scores)
        fp_tot = sum(r["method_by_hop"][hop]["fp_at_hop"] for r in case_scores)
        out["method_by_hop"][hop] = {
            "gold_count": g_tot,
            "tp": tp_tot,
            "fn": fn_tot,
            "fp_at_hop": fp_tot,
            "micro_recall": round(tp_tot / g_tot, 6) if g_tot > 0 else None,
        }

    reach_tot = sum(r["containment"]["reachable_non_impacted_count"] for r in case_scores)
    fa_tot = sum(r["containment"]["false_alarm_count"] for r in case_scores)
    out["containment_specificity_micro"] = (
        round((reach_tot - fa_tot) / reach_tot, 6) if reach_tot > 0 else None
    )
    out["reachable_non_impacted_total"] = reach_tot
    out["reachable_false_alarm_total"] = fa_tot

    tot_cit = sum(r["grounding"]["total_citations"] for r in case_scores)
    ver_cit = sum(r["grounding"]["verified_citations"] for r in case_scores)
    out["citation_grounding_rate_micro"] = round(ver_cit / tot_cit, 6) if tot_cit > 0 else None
    return out


def paired_permutation_test(
    scores_a: Sequence[float],
    scores_b: Sequence[float],
    *,
    n_resamples: int = 10000,
    seed: int = 42,
) -> Dict[str, Any]:
    """Two-sided paired sign-flip permutation test comparing `scores_a` minus `scores_b`.

    Uses exact enumeration over all 2^n sign assignments when n <= 16, and deterministic
    seeded Monte Carlo resampling when n > 16.
    """
    if len(scores_a) != len(scores_b):
        raise ValueError(f"Paired vectors must have identical length: {len(scores_a)} != {len(scores_b)}")
    n = len(scores_a)
    if n == 0:
        return {"n_pairs": 0, "mean_diff": None, "p_value": None, "method": "empty"}

    diffs = [float(a) - float(b) for a, b in zip(scores_a, scores_b)]
    obs = sum(diffs) / n
    abs_obs = abs(obs)
    eps = 1e-12

    if n <= 16:
        total = 1 << n
        extreme = 0
        for signs in itertools.product((-1.0, 1.0), repeat=n):
            val = abs(sum(s * d for s, d in zip(signs, diffs)) / n)
            if val >= abs_obs - eps:
                extreme += 1
        p_val = extreme / total
        return {
            "n_pairs": n,
            "mean_a": round(sum(scores_a) / n, 6),
            "mean_b": round(sum(scores_b) / n, 6),
            "mean_diff": round(obs, 6),
            "p_value": round(p_val, 6),
            "method": "exact_sign_flip",
            "permutations_evaluated": total,
        }

    rng = random.Random(seed)
    extreme = 0
    for _ in range(n_resamples):
        val = abs(sum((d if rng.getrandbits(1) else -d) for d in diffs) / n)
        if val >= abs_obs - eps:
            extreme += 1
    p_val = (extreme + 1) / (n_resamples + 1)
    return {
        "n_pairs": n,
        "mean_a": round(sum(scores_a) / n, 6),
        "mean_b": round(sum(scores_b) / n, 6),
        "mean_diff": round(obs, 6),
        "p_value": round(p_val, 6),
        "method": "monte_carlo_sign_flip",
        "permutations_evaluated": n_resamples,
        "seed": seed,
    }


def evaluate_bundle(
    evaluation_items: List[Dict[str, Any]],
    labels_by_case: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """Evaluate a full list of `(config_key, case_id, repetition, prediction, valid, validation_metrics)`."""
    per_record: List[Dict[str, Any]] = []
    by_config: Dict[str, List[Dict[str, Any]]] = defaultdict(list)

    for item in evaluation_items:
        case_id = item["case_id"]
        if case_id not in labels_by_case:
            raise KeyError(f"Ground truth label missing for case_id '{case_id}'")
        label = labels_by_case[case_id]
        scored = score_single_prediction(
            item.get("prediction"),
            label,
            valid=bool(item.get("valid", True)),
            validation_metrics=item.get("validation_metrics"),
        )
        scored["config_key"] = item["config_key"]
        scored["method"] = item["method"]
        scored["seed_mode"] = item.get("seed_mode", "known")
        scored["max_hops"] = item.get("max_hops")
        scored["repetition"] = int(item.get("repetition", 1))
        per_record.append(scored)
        by_config[item["config_key"]].append(scored)

    summary_by_config: Dict[str, Any] = {}
    for cfg_key, recs in sorted(by_config.items()):
        by_system: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        by_category: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for r in recs:
            by_system[r["system"]].append(r)
            by_category[r["change_category"]].append(r)

        summary_by_config[cfg_key] = {
            "overall": aggregate_records(recs),
            "by_system": {s: aggregate_records(rs) for s, rs in sorted(by_system.items())},
            "by_category": {c: aggregate_records(rs) for c, rs in sorted(by_category.items())},
        }

    # Paired permutation tests on per-case mean F1 across repetitions
    def case_mean_f1(recs: List[Dict[str, Any]], lvl: str) -> Dict[str, float]:
        grouped: Dict[str, List[float]] = defaultdict(list)
        for r in recs:
            grouped[r["case_id"]].append(r["levels"][lvl]["f1"])
        return {cid: sum(vs) / len(vs) for cid, vs in grouped.items()}

    comparisons: Dict[str, Any] = {}
    cfg_keys = sorted(by_config.keys())
    for i, k_a in enumerate(cfg_keys):
        for k_b in cfg_keys[i + 1 :]:
            pair_key = f"{k_a}__vs__{k_b}"
            comp_levels: Dict[str, Any] = {}
            for lvl in ("method", "api", "service"):
                map_a = case_mean_f1(by_config[k_a], lvl)
                map_b = case_mean_f1(by_config[k_b], lvl)
                common_cases = sorted(set(map_a.keys()) & set(map_b.keys()))
                if common_cases:
                    comp_levels[lvl] = paired_permutation_test(
                        [map_a[c] for c in common_cases],
                        [map_b[c] for c in common_cases],
                    )
            if comp_levels:
                comparisons[pair_key] = comp_levels

    return {
        "schema": "code-graphrag-cia-metrics/2",
        "total_scored_records": len(per_record),
        "summary_by_config": summary_by_config,
        "paired_significance_tests": comparisons,
        "per_record": per_record,
    }


def write_per_case_csv(per_record: List[Dict[str, Any]], out_csv: Path) -> None:
    fieldnames = [
        "config_key",
        "method",
        "seed_mode",
        "max_hops",
        "case_id",
        "system",
        "split",
        "change_category",
        "repetition",
        "valid",
        "method_tp",
        "method_fp",
        "method_fn",
        "method_p",
        "method_r",
        "method_f1",
        "api_p",
        "api_r",
        "api_f1",
        "service_p",
        "service_r",
        "service_f1",
        "hop1_recall",
        "hop2_recall",
        "hop3_recall",
        "containment_specificity",
        "citation_grounding_rate",
    ]
    with out_csv.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in per_record:
            writer.writerow(
                {
                    "config_key": r["config_key"],
                    "method": r["method"],
                    "seed_mode": r["seed_mode"],
                    "max_hops": r["max_hops"],
                    "case_id": r["case_id"],
                    "system": r["system"],
                    "split": r["split"],
                    "change_category": r["change_category"],
                    "repetition": r["repetition"],
                    "valid": r["valid"],
                    "method_tp": r["levels"]["method"]["tp"],
                    "method_fp": r["levels"]["method"]["fp"],
                    "method_fn": r["levels"]["method"]["fn"],
                    "method_p": r["levels"]["method"]["precision"],
                    "method_r": r["levels"]["method"]["recall"],
                    "method_f1": r["levels"]["method"]["f1"],
                    "api_p": r["levels"]["api"]["precision"],
                    "api_r": r["levels"]["api"]["recall"],
                    "api_f1": r["levels"]["api"]["f1"],
                    "service_p": r["levels"]["service"]["precision"],
                    "service_r": r["levels"]["service"]["recall"],
                    "service_f1": r["levels"]["service"]["f1"],
                    "hop1_recall": r["method_by_hop"]["1"]["recall"],
                    "hop2_recall": r["method_by_hop"]["2"]["recall"],
                    "hop3_recall": r["method_by_hop"]["3"]["recall"],
                    "containment_specificity": r["containment"]["specificity"],
                    "citation_grounding_rate": r["grounding"]["citation_grounding_rate"],
                }
            )


def main() -> None:
    cli = argparse.ArgumentParser(description="Score CIA predictions against Benchmark v1.0 labels.")
    cli.add_argument("--input-manifest", type=Path, required=True)
    cli.add_argument("--labels-dir", type=Path, required=True)
    cli.add_argument("--output-dir", type=Path, required=True)
    args = cli.parse_args()

    bundle = json.loads(args.input_manifest.read_text(encoding="utf-8"))
    labels_by_case: Dict[str, Dict[str, Any]] = {}
    for p in sorted(args.labels_dir.glob("*.labels.json")):
        obj = json.loads(p.read_text(encoding="utf-8"))
        labels_by_case[obj["case_id"]] = obj

    result = evaluate_bundle(bundle["items"], labels_by_case)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / "cia_metrics.json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    write_per_case_csv(result["per_record"], args.output_dir / "per_case_breakdown.csv")
    print(
        json.dumps(
            {
                "status": "ok",
                "total_scored_records": result["total_scored_records"],
                "configs": sorted(result["summary_by_config"].keys()),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
