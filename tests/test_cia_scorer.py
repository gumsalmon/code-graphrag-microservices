"""Unit tests for M7 Quantitative CIA Scorer, Statistical Tests, and Ragas IR Audit.

Runs offline inside `code-graphrag-env:py311` (`--network none`).
"""
from __future__ import annotations

import pytest

from evaluation.cia_scorer import (
    compute_prf,
    evaluate_bundle,
    paired_permutation_test,
    score_single_prediction,
)
from evaluation.ragas_evaluator import (
    compute_deterministic_citation_faithfulness,
    compute_deterministic_context_precision_ap,
    compute_official_ragas_id_context_metrics,
)


def _sample_label_positive():
    return {
        "case_id": "T-POS",
        "system": "petclinic",
        "split": "dev",
        "change_category": "breaking_input",
        "seed_id": "svc::Seed#run()",
        "impacted_methods": ["svc::M1#a()", "svc::M2#b()", "svc::M3#c()"],
        "method_hop_depths": {"svc::M1#a()": 1, "svc::M2#b()": 2, "svc::M3#c()": 3},
        "impacted_apis": ["svc::REST::GET::/a"],
        "impacted_services": ["svc"],
        "structurally_reachable_non_impacted_methods": ["svc::M4#contained()"],
    }


def _sample_label_negative():
    return {
        "case_id": "T-NEG",
        "system": "online-boutique",
        "split": "dev",
        "change_category": "non_breaking_negative",
        "seed_id": "svc::Seed#run()",
        "impacted_methods": [],
        "method_hop_depths": {},
        "impacted_apis": [],
        "impacted_services": [],
        "structurally_reachable_non_impacted_methods": ["svc::M1#a()", "svc::M2#b()"],
    }


def test_abstention_unknown_never_shrinks_recall_denominator():
    lbl = _sample_label_positive()
    pred = {
        "method_impacts": [
            {"entity_id": "svc::M1#a()", "behavioral_impact": "likely", "logical_hops": 1},
            {"entity_id": "svc::M2#b()", "behavioral_impact": "unknown", "logical_hops": None},
            {"entity_id": "svc::M4#contained()", "behavioral_impact": "unlikely", "logical_hops": 2},
        ],
        "api_impacts": [
            {"entity_id": "svc::REST::GET::/a", "behavioral_impact": "likely", "logical_hops": 1}
        ],
        "service_impacts": [
            {"entity_id": "svc", "behavioral_impact": "likely", "min_logical_hops": 1}
        ],
    }
    res = score_single_prediction(pred, lbl, valid=True)
    m = res["levels"]["method"]
    # TP=1 (M1), FP=0, FN=2 (M2 marked unknown + M3 omitted -> Recall MUST be 1/3, NOT 1/2!)
    assert m["tp"] == 1
    assert m["fp"] == 0
    assert m["fn"] == 2
    assert m["precision"] == 1.0
    assert m["recall"] == pytest.approx(1 / 3, abs=1e-5)
    assert m["abstention_on_gold_count"] == 1
    assert res["method_by_hop"]["1"]["recall"] == 1.0
    assert res["method_by_hop"]["2"]["recall"] == 0.0
    assert res["method_by_hop"]["3"]["recall"] == 0.0
    assert res["containment"]["specificity"] == 1.0


def test_negative_control_exact_match_vs_false_alarm():
    lbl = _sample_label_negative()

    # Exact negative prediction (empty likely set) => P=1, R=1, F1=1, containment=1.0
    clean = score_single_prediction(
        {"method_impacts": [], "api_impacts": [], "service_impacts": []},
        lbl,
        valid=True,
    )
    assert clean["levels"]["method"]["f1"] == 1.0
    assert clean["levels"]["method"]["exact_match_negative"] is True
    assert clean["containment"]["specificity"] == 1.0

    # False alarm (like B1 predicting reachable methods on negative change) => P=0, F1=0, containment=0.0
    noisy = score_single_prediction(
        {
            "method_impacts": [
                {"entity_id": "svc::M1#a()", "behavioral_impact": "likely", "logical_hops": 1},
                {"entity_id": "svc::M2#b()", "behavioral_impact": "likely", "logical_hops": 2},
            ],
            "api_impacts": [],
            "service_impacts": [],
        },
        lbl,
        valid=True,
    )
    assert noisy["levels"]["method"]["precision"] == 0.0
    assert noisy["levels"]["method"]["f1"] == 0.0
    assert noisy["levels"]["method"]["exact_match_negative"] is False
    assert noisy["containment"]["specificity"] == 0.0


def test_invalid_prediction_is_never_dropped_and_penalizes_score():
    lbl = _sample_label_positive()
    bad = score_single_prediction(
        {"method_impacts": [{"entity_id": "svc::M1#a()", "behavioral_impact": "likely"}]},
        lbl,
        valid=False,
    )
    assert bad["valid"] is False
    assert bad["levels"]["method"]["tp"] == 0
    assert bad["levels"]["method"]["fn"] == 3
    assert bad["levels"]["method"]["f1"] == 0.0
    assert bad["containment"]["specificity"] == 0.0

    # Invalid prediction on a negative control MUST NEVER receive free 1.0 credit
    neg_lbl = _sample_label_negative()
    bad_neg = score_single_prediction({"method_impacts": [], "api_impacts": [], "service_impacts": []}, neg_lbl, valid=False)
    assert bad_neg["valid"] is False
    assert bad_neg["levels"]["method"]["f1"] == 0.0
    assert bad_neg["levels"]["method"]["exact_match_negative"] is False
    assert bad_neg["containment"]["specificity"] == 0.0


def test_paired_permutation_test_exact_and_monte_carlo():
    # 8 positive improvements => exact 2-sided p = 2 / 2^8 = 1/128 = 0.0078125
    a = [0.9, 0.85, 0.95, 1.0, 0.8, 0.9, 0.92, 0.88]
    b = [0.5, 0.45, 0.55, 0.6, 0.4, 0.5, 0.52, 0.48]
    res = paired_permutation_test(a, b)
    assert res["method"] == "exact_sign_flip"
    assert res["permutations_evaluated"] == 256
    assert res["p_value"] == pytest.approx(2 / 256, abs=1e-6)
    assert res["mean_diff"] == pytest.approx(0.4, abs=1e-6)

    # Identical scores => p = 1.0
    tie = paired_permutation_test(a, a)
    assert tie["mean_diff"] == 0.0
    assert tie["p_value"] == 1.0

    # Large n > 16 switches to deterministic seeded Monte Carlo
    a20 = [0.9] * 20
    b20 = [0.5] * 20
    mc = paired_permutation_test(a20, b20, n_resamples=2000, seed=42)
    assert mc["method"] == "monte_carlo_sign_flip"
    assert mc["p_value"] < 0.01


def test_deterministic_ragas_context_precision_and_citation_faithfulness():
    lbl = _sample_label_positive()
    req = {
        "evidence_blocks": [
            {"evidence_id": "E_PATCH", "kind": "proposed_patch", "text": "+ int x;"},
            {"evidence_id": "E_GRAPH_CONTRACT", "kind": "graph_with_contract", "text": "svc::M1#a() -> svc::Seed#run()"},
            {"evidence_id": "E_NOISE_1", "kind": "vector_chunk", "entity_id": "svc::Unrelated#z()", "text": "void z(){}"},
            {"evidence_id": "E_GRAPH_H1_01", "kind": "graph_hop_source", "entity_id": "svc::M1#a()", "text": "callSeed();"},
        ]
    }
    cp = compute_deterministic_context_precision_ap(req["evidence_blocks"], lbl)
    # Retrieved blocks excluding E_PATCH: [1 (graph), 0 (noise), 1 (M1)] -> AP = (1/1 + 2/3) / 2 = 0.833333
    assert cp["relevant_flags"] == [1, 0, 1]
    assert cp["ap"] == pytest.approx(5 / 6, abs=1e-5)

    pred_ok = {
        "summary": {"text": "Impacts M1", "citations": [{"evidence_id": "E_PATCH", "quote": "+ int x;"}]},
        "method_impacts": [
            {
                "entity_id": "svc::M1#a()",
                "behavioral_impact": "likely",
                "requires_code_change": "required",
                "dependency_status": "reachable",
                "citations": [{"evidence_id": "E_GRAPH_H1_01", "quote": "callSeed();"}],
            }
        ],
        "api_impacts": [],
        "service_impacts": [],
    }
    faith = compute_deterministic_citation_faithfulness(req, pred_ok, valid=True)
    assert faith["faithfulness"] == 1.0
    assert faith["verified_claims"] == 2

    # Bundle evaluation smoke check
    bundle_res = evaluate_bundle(
        [
            {
                "config_key": "B5__seed-known__hop-3",
                "method": "B5_code_graphrag",
                "seed_mode": "known",
                "max_hops": 3,
                "case_id": "T-POS",
                "repetition": 1,
                "valid": True,
                "prediction": pred_ok,
            }
        ],
        {"T-POS": lbl},
    )
    assert bundle_res["total_scored_records"] == 1
    assert "B5__seed-known__hop-3" in bundle_res["summary_by_config"]


def test_official_ragas_id_based_context_precision_and_recall():
    import asyncio

    lbl = _sample_label_positive()
    blocks = [
        {"evidence_id": "E_PATCH", "kind": "proposed_patch", "text": "+ int x;"},
        {"evidence_id": "E_SEED_SOURCE", "kind": "seed_source", "entity_id": "svc::Seed#run()", "text": "seed"},
        {
            "evidence_id": "E_GRAPH_CONTRACT",
            "kind": "graph_with_contract",
            "text": "svc::M1#a() -> svc::Seed#run()\nsvc::M2#b() -> svc::M1#a()",
        },
        {"evidence_id": "E_NOISE_1", "kind": "vector_chunk", "entity_id": "svc::Unrelated#z()", "text": "z"},
    ]
    res = asyncio.run(compute_official_ragas_id_context_metrics(blocks, lbl))
    # Reference IDs: {Seed, M1, M2, M3} (4). Retrieved unique IDs: [Seed, M1, M2, Unrelated] (3/4 hit)
    assert res["ragas_id_context_precision"] == pytest.approx(0.75, abs=1e-5)
    assert res["ragas_id_context_recall"] == pytest.approx(0.75, abs=1e-5)
