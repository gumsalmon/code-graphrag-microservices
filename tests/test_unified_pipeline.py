"""Unit tests for Unified Code GraphRAG Pipeline (Milestone M4).

Runs inside `code-graphrag-env:py311` with `--network none` and mounted offline ONNX cache.
Synthetic mini-graph fixtures below are strictly for unit-testing function logic (never exported).
"""
from __future__ import annotations

from pathlib import Path
import pytest

from pipeline.unified.context_builder import (
    build_b1_prediction,
    build_candidate_catalog,
    build_llm_request,
    build_provider_only_retrieval_query,
    project_3_levels,
    reverse_traverse_graph,
)
from pipeline.unified.indexer import (
    OfflineChromaIndex,
    build_whole_slice_chunks,
)
from pipeline.unified.seed_locator import locate_known_seed, locate_semantic_seed


def _build_synthetic_fixture(tmp_path: Path):
    """Create tiny 2-service codebase + graph JSON solely for unit-testing M4 logic."""
    src_root = tmp_path / "src"
    (src_root / "svc_a").mkdir(parents=True)
    (src_root / "svc_b").mkdir(parents=True)

    f_a = src_root / "svc_a" / "Controller.java"
    f_a.write_text(
        "\n".join(
            [
                "class Controller {",
                "  String handleOrder(int id) {",
                "    return client.fetchProduct(id);",
                "  }",
                "  String fetchProduct(int id) {",
                '    return http.get("http://catalog/products/" + id);',
                "  }",
                "}",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    f_b = src_root / "svc_b" / "Catalog.java"
    f_b.write_text(
        "\n".join(
            [
                "class Catalog {",
                "  Product getProductById(int id) {",
                "    return repo.findById(id);",
                "  }",
                "}",
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    graph_data = {
        "metadata": {
            "system": "synthetic-unit-test",
            "protocol": "REST",
            "commit_sha": "0000000000000000000000000000000000000000",
        },
        "services": [
            {"name": "frontend-svc", "language": "java"},
            {"name": "catalog-svc", "language": "java"},
        ],
        "methods": [
            {
                "id": "frontend-svc::Controller#handleOrder(int)",
                "service": "frontend-svc",
                "class_id": "frontend-svc::Controller",
                "name": "handleOrder",
                "signature": "handleOrder(int)",
                "file": "svc_a/Controller.java",
                "line_start": 2,
                "line_end": 4,
                "is_inherited_framework": False,
            },
            {
                "id": "frontend-svc::Controller#fetchProduct(int)",
                "service": "frontend-svc",
                "class_id": "frontend-svc::Controller",
                "name": "fetchProduct",
                "signature": "fetchProduct(int)",
                "file": "svc_a/Controller.java",
                "line_start": 5,
                "line_end": 7,
                "is_inherited_framework": False,
            },
            {
                "id": "catalog-svc::Catalog#getProductById(int)",
                "service": "catalog-svc",
                "class_id": "catalog-svc::Catalog",
                "name": "getProductById",
                "signature": "getProductById(int)",
                "file": "svc_b/Catalog.java",
                "line_start": 2,
                "line_end": 4,
                "is_inherited_framework": False,
            },
        ],
        "endpoints": [
            {
                "id": "frontend-svc::GET /orders/{id}",
                "service": "frontend-svc",
                "handler_id": "frontend-svc::Controller#handleOrder(int)",
                "protocol": "REST",
                "http_method": "GET",
                "normalized_path": "/orders/{id}",
                "query_parameters": [],
            },
            {
                "id": "catalog-svc::GET /products/{id}",
                "service": "catalog-svc",
                "handler_id": "catalog-svc::Catalog#getProductById(int)",
                "protocol": "REST",
                "http_method": "GET",
                "normalized_path": "/products/{id}",
                "query_parameters": [],
            },
        ],
        "gateway_routes": [],
        "db_entities": [],
        "edges": [
            {
                "type": "CALLS",
                "source_id": "frontend-svc::Controller#handleOrder(int)",
                "target_id": "frontend-svc::Controller#fetchProduct(int)",
            },
            {
                "type": "INVOKES_API",
                "source_id": "frontend-svc::Controller#fetchProduct(int)",
                "target_id": "catalog-svc::Catalog#getProductById(int)",
                "http_method": "GET",
                "normalized_path": "/products/{id}",
                "sent_query_parameters": [],
                "has_circuit_breaker": False,
            },
        ],
    }
    return src_root, graph_data


def test_reverse_traversal_and_3_level_projection(tmp_path: Path):
    _, graph = _build_synthetic_fixture(tmp_path)
    seed_id = "catalog-svc::Catalog#getProductById(int)"

    t1 = reverse_traverse_graph(graph, seed_id=seed_id, max_hops=1)
    assert set(t1["candidates_by_method"].keys()) == {"frontend-svc::Controller#fetchProduct(int)"}

    t2 = reverse_traverse_graph(graph, seed_id=seed_id, max_hops=2)
    assert set(t2["candidates_by_method"].keys()) == {
        "frontend-svc::Controller#fetchProduct(int)",
        "frontend-svc::Controller#handleOrder(int)",
    }

    proj = project_3_levels(list(t2["candidates_by_method"].keys()), graph, seed_id=seed_id)
    assert proj["api_ids"] == ["frontend-svc::GET /orders/{id}"]
    assert proj["service_ids"] == ["frontend-svc"]

    b1 = build_b1_prediction(graph, locate_known_seed(graph, seed_id), max_hops=2)
    assert b1["remote_llm_calls"] == 0
    assert len(b1["method_impacts"]) == 2
    assert len(b1["api_impacts"]) == 1
    assert len(b1["service_impacts"]) == 1
    assert all(m["entity_id"] != seed_id for m in b1["method_impacts"])


def test_offline_chroma_semantic_seed_and_equal_token_ceiling_b4_vs_b5(tmp_path: Path):
    src_root, graph = _build_synthetic_fixture(tmp_path)
    seed_id = "catalog-svc::Catalog#getProductById(int)"

    chunks = build_whole_slice_chunks(graph, src_root)
    assert len(chunks) == 3

    idx = OfflineChromaIndex(persist_dir=tmp_path / "chroma", collection_name="unit_test_slice")
    stats = idx.index_chunks(chunks)
    assert stats["chunk_count"] == 3
    assert stats["embedding_dimension"] == 384
    assert stats["model_downloads"] == 0

    sem_seed = locate_semantic_seed(
        graph_data=graph,
        index=idx,
        change_intent_query="catalog getProductById find product by id in repository",
        top_k=3,
        reference_seed_id=seed_id,
    )
    assert sem_seed["selected_seed_id"] == seed_id
    assert sem_seed["localization_diagnostics"]["hit_at_1"] is True

    chunks_by_id = {c.chunk_id: c for c in chunks}
    common = dict(
        case_id="unit-case-1",
        graph_data=graph,
        chunks_by_id=chunks_by_id,
        chroma_index=idx,
        seed_info=locate_known_seed(graph, seed_id),
        change_description="Add required currency query param to GET /products/{id}.",
        proposed_patch="- Product getProductById(int id)\n+ Product getProductById(int id, String currency)",
        retrieval_query="fetchProduct products GET catalog order",
        max_hops=2,
        token_ceiling=4000,
        vector_top_k=5,
    )

    req_b4 = build_llm_request(method_name="B4_vector_rag", **common)
    req_b5 = build_llm_request(method_name="B5_code_graphrag", **common)
    req_topo = build_llm_request(method_name="B5_topology_only", **common)

    # Shared Candidate ID Catalog invariant
    assert req_b4["candidate_catalog"] == req_b5["candidate_catalog"] == req_topo["candidate_catalog"]
    assert seed_id not in req_b4["candidate_catalog"]["methods"]

    # B4 strictly graph-free
    assert req_b4["graph_assisted"] is False
    assert req_b4["supplied_witness_paths"] == []
    assert all(not b["kind"].startswith("graph_") for b in req_b4["evidence_blocks"])

    # B5 full has contract metadata, B5_topology_only strips contract metadata
    b5_graph_blk = next(b for b in req_b5["evidence_blocks"] if b["evidence_id"] == "E_GRAPH_CONTRACT")
    topo_graph_blk = next(b for b in req_topo["evidence_blocks"] if b["evidence_id"] == "E_GRAPH_TOPOLOGY")
    assert "SEED_EXPOSED_ENDPOINTS:" in b5_graph_blk["text"]
    assert "SEED_EXPOSED_ENDPOINTS:" not in topo_graph_blk["text"]

    # Token ceiling strictly enforced
    for r in (req_b4, req_b5, req_topo):
        assert r["token_budget"]["total_prompt_tokens"] <= 4000
        assert r["labels_read"] is False
        assert r["remote_llm_calls"] == 0

    # Fail-closed input_not_packable when token_ceiling is unrealistically small
    with pytest.raises(ValueError, match="input_not_packable"):
        build_llm_request(method_name="B5_code_graphrag", **{**common, "token_ceiling": 50})


def test_provider_only_retrieval_query_excludes_consumer_hints():
    q = build_provider_only_retrieval_query(
        change_description="Require HTTP header X-Client-Version on customers-service GET /owners/{ownerId}.",
        proposed_patch=(
            "diff --git a/OwnerResource.java b/OwnerResource.java\n"
            "--- a/OwnerResource.java\n"
            "+++ b/OwnerResource.java\n"
            "@@ -10,2 +10,3 @@\n"
            "- public Optional<Owner> findOwner(@PathVariable int ownerId) {\n"
            "+ public Optional<Owner> findOwner(@PathVariable int ownerId, @RequestHeader(\"X-Client-Version\") String v) {\n"
        ),
        seed_info={
            "selected_seed_id": "customers-service::org.springframework.samples.petclinic.customers.web.OwnerResource#findOwner(int)"
        },
        change_intent_query="fetch single owner by ownerId in customers service REST endpoint",
    )
    assert "X-Client-Version" in q
    assert "OwnerResource#findOwner(int)" in q
    assert "diff --git" not in q
    assert "ApiGatewayController" not in q
    assert "CustomersServiceClient" not in q
