"""Unit tests for M9 Paper Artifact Generator and Error Taxonomy."""
from __future__ import annotations

from evaluation.generate_paper_artifacts import classify_validation_error, fmt_float, tex_escape


def test_validation_error_taxonomy_classifies_real_validator_messages():
    assert (
        classify_validation_error("response.method_impacts[1].dependency_path: path [...] is not in request.supplied_witness_paths")
        == "ungrounded_dependency_path"
    )
    assert (
        classify_validation_error("response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'")
        == "quote_mismatch_e_patch"
    )
    assert (
        classify_validation_error("response.api_impacts[0].citations[0]: quote not found verbatim in evidence 'E_GRAPH_CONTRACT'")
        == "quote_mismatch_e_graph_contract"
    )
    assert (
        classify_validation_error("response.api_impacts[0]: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)")
        == "empty_citations_non_abstention"
    )
    assert (
        classify_validation_error("response.method_impacts[5]: logical_hops (3) != dependency_path.length - 1 (2)")
        == "hop_path_length_mismatch"
    )


def test_latex_escaping_and_float_formatting():
    assert fmt_float(0.890052) == "0.890"
    assert fmt_float(None) == "N/A"
    assert tex_escape("B5_code_graphrag & 100% +/- 0.01") == "B5\\_code\\_graphrag \\& 100\\% $\\pm$ 0.01"
