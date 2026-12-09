import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGeminiResponseSchema,
  buildProviderPayload,
  runLlmRequest,
  sanitizeSecret,
} from "./llm_runner.mjs";

function makeRequest(graphAssisted = true) {
  return {
    schema: "code-graphrag-unified-request/2",
    method: graphAssisted ? "B5_code_graphrag" : "B4_vector_rag",
    graph_assisted: graphAssisted,
    seed_info: {
      seed_mode: "known",
      selected_seed_id: "visits-service::VisitResource#read(List<Integer>)",
    },
    candidate_catalog: {
      methods: ["api-gateway::VisitsServiceClient#getVisitsForPets(List<Integer>)"],
      apis: ["api-gateway::REST::GET::/api/gateway/owners/{ownerId}"],
      services: ["api-gateway", "visits-service"],
    },
    supplied_witness_paths: graphAssisted
      ? [
          [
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
        text: 'uri("http://visits-service/pets/visits?petId={petId}")',
      },
    ],
    system_prompt: "System instructions.",
    user_prompt: "User prompt with evidence.",
  };
}

function makeValidPrediction() {
  return {
    summary: {
      text: "Required query param breaks VisitsServiceClient.",
      citations: [{ evidence_id: "E_PATCH", quote: '@RequestParam("includeDetails") boolean includeDetails' }],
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
        rationale: "Caller omits includeDetails.",
        citations: [{ evidence_id: "E_GRAPH_H1_01", quote: "http://visits-service/pets/visits?petId={petId}" }],
      },
    ],
    api_impacts: [
      {
        entity_id: "api-gateway::REST::GET::/api/gateway/owners/{ownerId}",
        behavioral_impact: "likely",
        requires_code_change: "optional",
        dependency_status: "reachable",
        logical_hops: 2,
        service_boundary_crossings: 1,
        rationale: "Gateway endpoint calls VisitsServiceClient.",
        citations: [{ evidence_id: "E_PATCH", quote: '@RequestParam("includeDetails") boolean includeDetails' }],
      },
    ],
    service_impacts: [
      {
        entity_id: "api-gateway",
        behavioral_impact: "likely",
        requires_code_change: "required",
        dependency_status: "reachable",
        min_logical_hops: 1,
        rationale: "api-gateway fails when calling visits-service.",
        citations: [{ evidence_id: "E_GRAPH_H1_01", quote: "http://visits-service/pets/visits?petId={petId}" }],
      },
    ],
    uncertainties: [],
  };
}

function fakeResponse(status, bodyObj, headers = {}) {
  const hdrs = new Headers(headers);
  const text = typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: hdrs,
    async text() {
      return text;
    },
  };
}

test("buildGeminiResponseSchema binds catalog enums and handles empty lists safely", () => {
  const schema = buildGeminiResponseSchema({
    methods: ["svc::M1"],
    apis: [],
    services: ["svc"],
  });
  assert.deepEqual(schema.properties.method_impacts.items.properties.entity_id.enum, ["svc::M1"]);
  assert.equal(schema.properties.api_impacts.items.properties.entity_id.enum, undefined);
  assert.equal(schema.properties.method_impacts.items.properties.logical_hops.nullable, true);
});

test("refuses remote call without confirmSend=true", async () => {
  let called = 0;
  await assert.rejects(
    () =>
      runLlmRequest(makeRequest(), {
        provider: "gemini",
        model: "gemini-2.5-flash",
        apiKey: "TEST_FAKE_KEY_12345678",
        confirmSend: false,
        fetchImpl: async () => {
          called += 1;
          return fakeResponse(200, {});
        },
      }),
    /confirm-send/i
  );
  assert.equal(called, 0);
});

test("retries HTTP 503 and 429 with exponential backoff and succeeds on attempt 3 with full telemetry", async () => {
  const req = makeRequest(true);
  const pred = makeValidPrediction();
  const sleeps = [];
  let calls = 0;

  const res = await runLlmRequest(req, {
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: "TEST_FAKE_KEY_12345678",
    confirmSend: true,
    maxRetries: 3,
    baseBackoffMs: 100,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return fakeResponse(503, { error: { code: 503, status: "UNAVAILABLE", message: "overloaded" } });
      }
      if (calls === 2) {
        return fakeResponse(
          429,
          { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "rate limited" } },
          { "retry-after": "2" }
        );
      }
      return fakeResponse(200, {
        modelVersion: "gemini-2.5-flash-001",
        responseId: "resp_ok_1",
        usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 350, totalTokenCount: 1550 },
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: JSON.stringify(pred) }] },
          },
        ],
      });
    },
  });

  assert.equal(res.status, "ok");
  assert.equal(res.valid, true);
  assert.equal(res.attempt_count, 3);
  assert.deepEqual(sleeps, [100, 2000]);
  assert.equal(res.attempts[0].http_status, 503);
  assert.equal(res.attempts[1].http_status, 429);
  assert.equal(res.attempts[2].http_status, 200);
  assert.equal(res.usage.totalTokenCount, 1550);
  assert.equal(res.validation.metrics.verified_witness_paths, 1);
});

test("fails fast without retry on HTTP 401 auth error and preserves exact diagnostic", async () => {
  let calls = 0;
  const res = await runLlmRequest(makeRequest(true), {
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: "TEST_FAKE_KEY_12345678",
    confirmSend: true,
    maxRetries: 4,
    sleepImpl: async () => {
      throw new Error("sleep must NOT be called for HTTP 401");
    },
    fetchImpl: async () => {
      calls += 1;
      return fakeResponse(401, {
        error: { code: 401, status: "UNAUTHENTICATED", message: "account disabled" },
      });
    },
  });

  assert.equal(calls, 1);
  assert.equal(res.status, "failed_provider_http");
  assert.equal(res.valid, false);
  assert.equal(res.attempts.length, 1);
  assert.equal(res.attempts[0].retryable, false);
  assert.equal(res.error.code, "http_401");
});

test("rejects credential echo and never leaks secret in sanitized errors", async () => {
  const secret = "AIzaSyFAKE_SECRET_DO_NOT_ECHO";
  assert.equal(sanitizeSecret(`err with ${secret} inside`, secret), "err with [REDACTED_SECRET] inside");

  const res = await runLlmRequest(makeRequest(true), {
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: secret,
    confirmSend: true,
    fetchImpl: async () => fakeResponse(200, { echoed: secret }),
  });
  assert.equal(res.status, "failed_response_read");
  assert.equal(res.error.code, "credential_echo");
  assert.equal(JSON.stringify(res).includes(secret), false);
});

test("does NOT retry invalid JSON or validation failures and preserves raw evidence", async () => {
  let calls = 0;
  const badPred = makeValidPrediction();
  badPred.method_impacts[0].citations[0].quote = "HALLUCINATED QUOTE";

  const res = await runLlmRequest(makeRequest(true), {
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: "TEST_FAKE_KEY_12345678",
    confirmSend: true,
    maxRetries: 3,
    fetchImpl: async () => {
      calls += 1;
      return fakeResponse(200, {
        modelVersion: "gemini-2.5-flash",
        candidates: [
          { finishReason: "STOP", content: { role: "model", parts: [{ text: JSON.stringify(badPred) }] } },
        ],
      });
    },
  });

  assert.equal(calls, 1);
  assert.equal(res.status, "failed_validation");
  assert.equal(res.valid, false);
  assert.ok(res.raw_response !== null);
  assert.ok(res.validation.errors.some((e) => e.includes("quote not found verbatim")));
});

test("openai-compatible provider payload and response parsing work cleanly", async () => {
  const req = makeRequest(false);
  const { endpoint, body } = buildProviderPayload(req, {
    provider: "openai-compatible",
    model: "gpt-4o-mini",
    baseUrl: "https://openrouter.ai/api/v1",
  });
  assert.equal(endpoint, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(body.response_format.type, "json_object");

  const pred = makeValidPrediction();
  const res = await runLlmRequest(req, {
    provider: "openai-compatible",
    model: "gpt-4o-mini",
    apiKey: "sk-fake-key-12345678",
    confirmSend: true,
    fetchImpl: async () =>
      fakeResponse(200, {
        id: "chatcmpl-1",
        model: "gpt-4o-mini",
        usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 },
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(pred) } }],
      }),
  });
  assert.equal(res.status, "ok");
  assert.equal(res.valid, true);
  assert.equal(res.validation.metrics.path_verification_mode, "source_inference_not_graph_verified");
});
