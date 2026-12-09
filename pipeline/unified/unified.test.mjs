import test from "node:test";
import assert from "node:assert/strict";
import { IMPACT_PREDICTION_SCHEMA_V2, TOP_LEVEL_KEYS } from "./output_contract.mjs";
import { validateB1Prediction, validatePrediction } from "./validator.mjs";

function makeSampleRequest(graphAssisted = true) {
  return {
    schema: "code-graphrag-unified-request/2",
    method: graphAssisted ? "B5_code_graphrag" : "B4_vector_rag",
    graph_assisted: graphAssisted,
    seed_info: {
      seed_mode: "known",
      selected_seed_id: "visits-service::VisitResource#read(List<Integer>)",
    },
    candidate_catalog: {
      methods: [
        "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
        "api-gateway::ApiGatewayController#getOwnerDetails(int)",
      ],
      apis: ["api-gateway::GET /api/gateway/owners/{ownerId}"],
      services: ["api-gateway", "visits-service"],
    },
    supplied_witness_paths: graphAssisted
      ? [
          [
            "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
            "visits-service::VisitResource#read(List<Integer>)",
          ],
          [
            "api-gateway::ApiGatewayController#getOwnerDetails(int)",
            "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
            "visits-service::VisitResource#read(List<Integer>)",
          ],
        ]
      : [],
    evidence_blocks: [
      {
        evidence_id: "E_PATCH",
        kind: "proposed_patch",
        text: '+ @RequestParam("includeDetails") boolean includeDetails',
      },
      {
        evidence_id: "E_GRAPH_H1_01",
        kind: "graph_hop_source",
        text: 'return webClientBuilder.build().get().uri("http://visits-service/pets/visits?petId={petId}");',
      },
    ],
  };
}

function makeValidResponse() {
  return {
    summary: {
      text: "Adding required query param includeDetails breaks VisitsServiceClient and cascades to ApiGatewayController.",
      citations: [
        { evidence_id: "E_PATCH", quote: '@RequestParam("includeDetails") boolean includeDetails' },
      ],
    },
    method_impacts: [
      {
        entity_id: "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
        behavioral_impact: "likely",
        requires_code_change: "required",
        dependency_status: "reachable",
        logical_hops: 1,
        service_boundary_crossings: 1,
        dependency_path: [
          "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
          "visits-service::VisitResource#read(List<Integer>)",
        ],
        rationale: "Caller only sends petId and omits required includeDetails.",
        citations: [
          {
            evidence_id: "E_GRAPH_H1_01",
            quote: "http://visits-service/pets/visits?petId={petId}",
          },
        ],
      },
    ],
    api_impacts: [
      {
        entity_id: "api-gateway::GET /api/gateway/owners/{ownerId}",
        behavioral_impact: "likely",
        requires_code_change: "optional",
        dependency_status: "reachable",
        logical_hops: 2,
        service_boundary_crossings: 1,
        rationale: "Upstream gateway endpoint invokes VisitsServiceClient.",
        citations: [
          { evidence_id: "E_PATCH", quote: '@RequestParam("includeDetails") boolean includeDetails' },
        ],
      },
    ],
    service_impacts: [
      {
        entity_id: "api-gateway",
        behavioral_impact: "likely",
        requires_code_change: "required",
        dependency_status: "reachable",
        min_logical_hops: 1,
        rationale: "api-gateway calls visits-service without includeDetails.",
        citations: [
          {
            evidence_id: "E_GRAPH_H1_01",
            quote: "http://visits-service/pets/visits?petId={petId}",
          },
        ],
      },
    ],
    uncertainties: [],
  };
}

test("output contract defines exact 3-level schema", () => {
  assert.deepEqual(IMPACT_PREDICTION_SCHEMA_V2.required, [...TOP_LEVEL_KEYS]);
  assert.equal(IMPACT_PREDICTION_SCHEMA_V2.additionalProperties, false);
});

test("valid B5 3-level prediction passes with verified witness path and citations", () => {
  const req = makeSampleRequest(true);
  const res = makeValidResponse();
  const out = validatePrediction(req, res);
  assert.equal(out.valid, true, JSON.stringify(out.errors));
  assert.equal(out.metrics.verified_witness_paths, 1);
  assert.equal(out.metrics.verified_citations, 4);
  assert.equal(out.metrics.path_verification_mode, "graph_witness_verified");
});

test("rejects seed entity leakage in method_impacts", () => {
  const req = makeSampleRequest(true);
  const res = makeValidResponse();
  res.method_impacts[0].entity_id = "visits-service::VisitResource#read(List<Integer>)";
  const out = validatePrediction(req, res);
  assert.equal(out.valid, false);
  assert.ok(out.errors.some((e) => e.includes("seed entity")));
});

test("rejects out-of-catalog entity_id and hallucinated quote", () => {
  const req = makeSampleRequest(true);
  const res = makeValidResponse();
  res.api_impacts[0].entity_id = "ghost-service::GET /nonexistent";
  res.service_impacts[0].citations[0].quote = "THIS QUOTE DOES NOT EXIST IN EVIDENCE";
  const out = validatePrediction(req, res);
  assert.equal(out.valid, false);
  assert.ok(out.errors.some((e) => e.includes("outside candidate_catalog.apis")));
  assert.ok(out.errors.some((e) => e.includes("quote not found verbatim")));
});

test("rejects non-abstention record with empty citations, allows pure abstention", () => {
  const req = makeSampleRequest(true);
  const bad = makeValidResponse();
  bad.service_impacts[0].citations = [];
  const badOut = validatePrediction(req, bad);
  assert.equal(badOut.valid, false);
  assert.ok(badOut.errors.some((e) => e.includes("pure abstention")));

  const good = makeValidResponse();
  good.service_impacts[0] = {
    entity_id: "api-gateway",
    behavioral_impact: "unknown",
    requires_code_change: "unknown",
    dependency_status: "unknown",
    min_logical_hops: null,
    rationale: "Insufficient evidence to judge service-level impact.",
    citations: [],
  };
  const goodOut = validatePrediction(req, good);
  assert.equal(goodOut.valid, true, JSON.stringify(goodOut.errors));
});

test("B5 rejects fabricated dependency_path; B4 tags path as source_inference_not_graph_verified", () => {
  const b5Req = makeSampleRequest(true);
  const res = makeValidResponse();
  res.method_impacts[0].dependency_path = [
    "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
    "api-gateway::ApiGatewayController#getOwnerDetails(int)",
    "visits-service::VisitResource#read(List<Integer>)",
  ];
  res.method_impacts[0].logical_hops = 2;
  const b5Out = validatePrediction(b5Req, res);
  assert.equal(b5Out.valid, false);
  assert.ok(b5Out.errors.some((e) => e.includes("not in request.supplied_witness_paths")));

  const b4Req = makeSampleRequest(false);
  const b4Out = validatePrediction(b4Req, res);
  assert.equal(b4Out.valid, true, JSON.stringify(b4Out.errors));
  assert.equal(b4Out.metrics.path_verification_mode, "source_inference_not_graph_verified");
  assert.equal(b4Out.metrics.unverified_source_paths, 1);
});

test("validateB1Prediction validates canonical deterministic B1 3-level output", () => {
  const req = makeSampleRequest(true);
  const b1 = {
    method: "B1_graph_only",
    remote_llm_calls: 0,
    method_impacts: [
      {
        entity_id: "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
        behavioral_impact: "likely",
        requires_code_change: "not_established",
        dependency_status: "reachable",
        logical_hops: 1,
        service_boundary_crossings: 1,
        dependency_path: [
          "api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)",
          "visits-service::VisitResource#read(List<Integer>)",
        ],
        rationale: "1 hop",
        citations: [],
      },
    ],
    api_impacts: [
      {
        entity_id: "api-gateway::GET /api/gateway/owners/{ownerId}",
        behavioral_impact: "likely",
        requires_code_change: "not_established",
        dependency_status: "reachable",
        logical_hops: 2,
        service_boundary_crossings: 1,
        rationale: "projected",
        citations: [],
      },
    ],
    service_impacts: [
      {
        entity_id: "api-gateway",
        behavioral_impact: "likely",
        requires_code_change: "not_established",
        dependency_status: "reachable",
        min_logical_hops: 1,
        rationale: "projected",
        citations: [],
      },
    ],
  };
  const ok = validateB1Prediction(b1, req.candidate_catalog, req.seed_info.selected_seed_id);
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));
});
