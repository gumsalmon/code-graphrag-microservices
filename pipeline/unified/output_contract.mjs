/**
 * Strict 3-level Impact Prediction Output Contract (Milestone M4).
 *
 * Shared across B1 (deterministic projection), B4 (Vector RAG), B5 (Code GraphRAG),
 * and B5_topology_only (ablation). Every LLM response must conform to this exact schema
 * with zero extra/missing keys, canonical Candidate ID Catalog membership, and verbatim citations.
 */

export const PREDICTION_SCHEMA_ID = "code-graphrag-impact-prediction/2";

export const ALLOWED_BEHAVIORAL_IMPACT = Object.freeze(["likely", "unlikely", "unknown"]);
export const ALLOWED_REQUIRES_CODE_CHANGE = Object.freeze([
  "required",
  "optional",
  "not_established",
  "unknown",
]);
export const ALLOWED_DEPENDENCY_STATUS = Object.freeze([
  "reachable",
  "not_established",
  "unknown",
]);

export const TOP_LEVEL_KEYS = Object.freeze([
  "summary",
  "method_impacts",
  "api_impacts",
  "service_impacts",
  "uncertainties",
]);

export const SUMMARY_KEYS = Object.freeze(["text", "citations"]);
export const CITATION_KEYS = Object.freeze(["evidence_id", "quote"]);

export const METHOD_IMPACT_KEYS = Object.freeze([
  "entity_id",
  "behavioral_impact",
  "requires_code_change",
  "dependency_status",
  "logical_hops",
  "service_boundary_crossings",
  "dependency_path",
  "rationale",
  "citations",
]);

export const API_IMPACT_KEYS = Object.freeze([
  "entity_id",
  "behavioral_impact",
  "requires_code_change",
  "dependency_status",
  "logical_hops",
  "service_boundary_crossings",
  "rationale",
  "citations",
]);

export const SERVICE_IMPACT_KEYS = Object.freeze([
  "entity_id",
  "behavioral_impact",
  "requires_code_change",
  "dependency_status",
  "min_logical_hops",
  "rationale",
  "citations",
]);

const CITATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["evidence_id", "quote"],
  properties: {
    evidence_id: { type: "string", minLength: 1 },
    quote: { type: "string", minLength: 1 },
  },
};

export const IMPACT_PREDICTION_SCHEMA_V2 = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "CodeGraphRAGImpactPredictionV2",
  type: "object",
  additionalProperties: false,
  required: [...TOP_LEVEL_KEYS],
  properties: {
    summary: {
      type: "object",
      additionalProperties: false,
      required: [...SUMMARY_KEYS],
      properties: {
        text: { type: "string", minLength: 1 },
        citations: { type: "array", items: CITATION_SCHEMA },
      },
    },
    method_impacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [...METHOD_IMPACT_KEYS],
        properties: {
          entity_id: { type: "string", minLength: 1 },
          behavioral_impact: { type: "string", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
          requires_code_change: { type: "string", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
          dependency_status: { type: "string", enum: [...ALLOWED_DEPENDENCY_STATUS] },
          logical_hops: { type: ["integer", "null"], minimum: 1 },
          service_boundary_crossings: { type: ["integer", "null"], minimum: 0 },
          dependency_path: { type: "array", items: { type: "string", minLength: 1 } },
          rationale: { type: "string", minLength: 1 },
          citations: { type: "array", items: CITATION_SCHEMA },
        },
      },
    },
    api_impacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [...API_IMPACT_KEYS],
        properties: {
          entity_id: { type: "string", minLength: 1 },
          behavioral_impact: { type: "string", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
          requires_code_change: { type: "string", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
          dependency_status: { type: "string", enum: [...ALLOWED_DEPENDENCY_STATUS] },
          logical_hops: { type: ["integer", "null"], minimum: 1 },
          service_boundary_crossings: { type: ["integer", "null"], minimum: 0 },
          rationale: { type: "string", minLength: 1 },
          citations: { type: "array", items: CITATION_SCHEMA },
        },
      },
    },
    service_impacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [...SERVICE_IMPACT_KEYS],
        properties: {
          entity_id: { type: "string", minLength: 1 },
          behavioral_impact: { type: "string", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
          requires_code_change: { type: "string", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
          dependency_status: { type: "string", enum: [...ALLOWED_DEPENDENCY_STATUS] },
          min_logical_hops: { type: ["integer", "null"], minimum: 1 },
          rationale: { type: "string", minLength: 1 },
          citations: { type: "array", items: CITATION_SCHEMA },
        },
      },
    },
    uncertainties: {
      type: "array",
      items: { type: "string" },
    },
  },
});
