/**
 * Strict Fail-Closed Validator for Unified 3-Level Impact Predictions (Milestone M4).
 *
 * Enforces:
 * 1. Exact schema keys (no missing/extra keys at any level) & allowed enum domains.
 * 2. Strict Candidate ID Catalog membership & zero seed leakage.
 * 3. No duplicate entity_id within Method / API / Service lists.
 * 4. Verbatim citation grounding against `request.evidence_blocks` (`evidence_id` + exact substring `quote`).
 * 5. Pure-abstention rule: `citations: []` permitted ONLY when all three judgment enums are `unknown`,
 *    `dependency_path` is `[]` (methods), and hop/crossing counts are `null`.
 * 6. Graph witness path verification:
 *    - `B5` (`graph_assisted === true`): non-empty `dependency_path` must match a supplied witness path,
 *      with `logical_hops === dependency_path.length - 1` and `dependency_path[0] === entity_id`.
 *    - `B4` (`graph_assisted === false`): paths are tagged `source_inference_not_graph_verified` (not penalized
 *      against withheld graph paths, while still verifying `logical_hops` internal consistency if supplied).
 */

import {
  ALLOWED_BEHAVIORAL_IMPACT,
  ALLOWED_DEPENDENCY_STATUS,
  ALLOWED_REQUIRES_CODE_CHANGE,
  API_IMPACT_KEYS,
  CITATION_KEYS,
  METHOD_IMPACT_KEYS,
  SERVICE_IMPACT_KEYS,
  SUMMARY_KEYS,
  TOP_LEVEL_KEYS,
} from "./output_contract.mjs";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkExactKeys(obj, expectedKeys, label, errors) {
  if (!isPlainObject(obj)) {
    errors.push(`${label}: expected plain object`);
    return false;
  }
  const actual = Object.keys(obj);
  const expectedSet = new Set(expectedKeys);
  const actualSet = new Set(actual);
  for (const key of expectedKeys) {
    if (!actualSet.has(key)) {
      errors.push(`${label}: missing required key '${key}'`);
    }
  }
  for (const key of actual) {
    if (!expectedSet.has(key)) {
      errors.push(`${label}: unexpected extra key '${key}'`);
    }
  }
  return errors.length === 0;
}

function validateCitations(citations, evidenceMap, label, errors, stats) {
  if (!Array.isArray(citations)) {
    errors.push(`${label}.citations: expected array`);
    return;
  }
  for (let i = 0; i < citations.length; i += 1) {
    const cit = citations[i];
    const cLabel = `${label}.citations[${i}]`;
    const before = errors.length;
    checkExactKeys(cit, CITATION_KEYS, cLabel, errors);
    if (errors.length > before) continue;

    stats.total_citations += 1;
    if (typeof cit.evidence_id !== "string" || cit.evidence_id.trim().length === 0) {
      errors.push(`${cLabel}.evidence_id: must be non-empty string`);
      continue;
    }
    if (typeof cit.quote !== "string" || cit.quote.trim().length === 0) {
      errors.push(`${cLabel}.quote: must be non-empty string`);
      continue;
    }
    if (!evidenceMap.has(cit.evidence_id)) {
      errors.push(`${cLabel}: unknown evidence_id '${cit.evidence_id}' not supplied in request`);
      continue;
    }
    const blockText = evidenceMap.get(cit.evidence_id);
    if (!blockText.includes(cit.quote)) {
      errors.push(`${cLabel}: quote not found verbatim in evidence '${cit.evidence_id}'`);
      continue;
    }
    stats.verified_citations += 1;
  }
}

function isNonNegativeIntOrNull(v, minVal) {
  if (v === null) return true;
  return Number.isInteger(v) && v >= minVal;
}

function isPureAbstention(item, level) {
  const enumsUnknown =
    item.behavioral_impact === "unknown" &&
    item.requires_code_change === "unknown" &&
    item.dependency_status === "unknown";
  if (!enumsUnknown) return false;
  if (level === "method") {
    return (
      item.logical_hops === null &&
      item.service_boundary_crossings === null &&
      Array.isArray(item.dependency_path) &&
      item.dependency_path.length === 0
    );
  }
  if (level === "api") {
    return item.logical_hops === null && item.service_boundary_crossings === null;
  }
  return item.min_logical_hops === null;
}

/**
 * Validate an LLM prediction against its prepared request payload.
 * Returns `{ valid, errors, warnings, metrics }`.
 */
export function validatePrediction(request, response) {
  const errors = [];
  const warnings = [];
  const stats = {
    total_citations: 0,
    verified_citations: 0,
    method_count: 0,
    api_count: 0,
    service_count: 0,
    path_verification_mode: request?.graph_assisted
      ? "graph_witness_verified"
      : "source_inference_not_graph_verified",
    verified_witness_paths: 0,
    unverified_source_paths: 0,
  };

  if (!isPlainObject(request)) {
    return { valid: false, errors: ["request: expected plain object"], warnings, metrics: stats };
  }
  if (!isPlainObject(response)) {
    return { valid: false, errors: ["response: expected plain object"], warnings, metrics: stats };
  }

  checkExactKeys(response, TOP_LEVEL_KEYS, "response", errors);

  const evidenceMap = new Map();
  for (const blk of request.evidence_blocks ?? []) {
    if (blk && typeof blk.evidence_id === "string" && typeof blk.text === "string") {
      evidenceMap.set(blk.evidence_id, blk.text);
    }
  }

  const catalog = request.candidate_catalog ?? { methods: [], apis: [], services: [] };
  const allowedMethods = new Set(catalog.methods ?? []);
  const allowedApis = new Set(catalog.apis ?? []);
  const allowedServices = new Set(catalog.services ?? []);
  const seedId = request.seed_info?.selected_seed_id ?? null;

  const witnessPathKeys = new Set(
    (request.supplied_witness_paths ?? []).map((p) => JSON.stringify(p))
  );

  // 1. Validate summary
  if (isPlainObject(response.summary)) {
    const before = errors.length;
    checkExactKeys(response.summary, SUMMARY_KEYS, "response.summary", errors);
    if (errors.length === before) {
      if (typeof response.summary.text !== "string" || response.summary.text.trim().length === 0) {
        errors.push("response.summary.text: must be non-empty string");
      }
      validateCitations(response.summary.citations, evidenceMap, "response.summary", errors, stats);
    }
  } else {
    errors.push("response.summary: expected plain object");
  }

  // 2. Validate method_impacts
  if (!Array.isArray(response.method_impacts)) {
    errors.push("response.method_impacts: expected array");
  } else {
    const seen = new Set();
    stats.method_count = response.method_impacts.length;
    for (let i = 0; i < response.method_impacts.length; i += 1) {
      const item = response.method_impacts[i];
      const label = `response.method_impacts[${i}]`;
      const before = errors.length;
      checkExactKeys(item, METHOD_IMPACT_KEYS, label, errors);
      if (errors.length > before) continue;

      if (typeof item.entity_id !== "string" || item.entity_id.length === 0) {
        errors.push(`${label}.entity_id: must be non-empty string`);
      } else {
        if (seedId && item.entity_id === seedId) {
          errors.push(`${label}.entity_id: seed entity '${seedId}' MUST NOT be included in predictions`);
        }
        if (!allowedMethods.has(item.entity_id)) {
          errors.push(`${label}.entity_id: '${item.entity_id}' is outside candidate_catalog.methods`);
        }
        if (seen.has(item.entity_id)) {
          errors.push(`${label}.entity_id: duplicate entity_id '${item.entity_id}'`);
        }
        seen.add(item.entity_id);
      }

      if (!ALLOWED_BEHAVIORAL_IMPACT.includes(item.behavioral_impact)) {
        errors.push(`${label}.behavioral_impact: invalid value '${item.behavioral_impact}'`);
      }
      if (!ALLOWED_REQUIRES_CODE_CHANGE.includes(item.requires_code_change)) {
        errors.push(`${label}.requires_code_change: invalid value '${item.requires_code_change}'`);
      }
      if (!ALLOWED_DEPENDENCY_STATUS.includes(item.dependency_status)) {
        errors.push(`${label}.dependency_status: invalid value '${item.dependency_status}'`);
      }
      if (!isNonNegativeIntOrNull(item.logical_hops, 1)) {
        errors.push(`${label}.logical_hops: expected integer >= 1 or null`);
      }
      if (!isNonNegativeIntOrNull(item.service_boundary_crossings, 0)) {
        errors.push(`${label}.service_boundary_crossings: expected integer >= 0 or null`);
      }
      if (
        item.logical_hops !== null &&
        item.service_boundary_crossings !== null &&
        item.service_boundary_crossings > item.logical_hops
      ) {
        errors.push(
          `${label}: service_boundary_crossings (${item.service_boundary_crossings}) cannot exceed logical_hops (${item.logical_hops})`
        );
      }
      if (typeof item.rationale !== "string" || item.rationale.trim().length === 0) {
        errors.push(`${label}.rationale: must be non-empty string`);
      }

      if (!Array.isArray(item.dependency_path)) {
        errors.push(`${label}.dependency_path: expected array of strings`);
      } else if (item.dependency_path.length > 0) {
        if (item.dependency_path.some((n) => typeof n !== "string" || n.length === 0)) {
          errors.push(`${label}.dependency_path: all entries must be non-empty strings`);
        } else {
          if (item.dependency_path[0] !== item.entity_id) {
            errors.push(
              `${label}.dependency_path: must start with entity_id '${item.entity_id}', got '${item.dependency_path[0]}'`
            );
          }
          if (seedId && item.dependency_path[item.dependency_path.length - 1] !== seedId) {
            errors.push(
              `${label}.dependency_path: must end with seed '${seedId}', got '${item.dependency_path[item.dependency_path.length - 1]}'`
            );
          }
          if (item.logical_hops !== null && item.logical_hops !== item.dependency_path.length - 1) {
            errors.push(
              `${label}: logical_hops (${item.logical_hops}) != dependency_path.length - 1 (${item.dependency_path.length - 1})`
            );
          }
          if (request.graph_assisted) {
            const pathKey = JSON.stringify(item.dependency_path);
            if (!witnessPathKeys.has(pathKey)) {
              errors.push(
                `${label}.dependency_path: path ${pathKey} is not in request.supplied_witness_paths`
              );
            } else {
              stats.verified_witness_paths += 1;
            }
          } else {
            stats.unverified_source_paths += 1;
            warnings.push(
              `${label}.dependency_path: source_inference_not_graph_verified (B4 graph-free mode)`
            );
          }
        }
      }

      validateCitations(item.citations, evidenceMap, label, errors, stats);
      if (Array.isArray(item.citations) && item.citations.length === 0 && !isPureAbstention(item, "method")) {
        errors.push(
          `${label}: empty citations permitted ONLY for pure abstention (all enums unknown, path [], counts null)`
        );
      }
    }
  }

  // 3. Validate api_impacts
  if (!Array.isArray(response.api_impacts)) {
    errors.push("response.api_impacts: expected array");
  } else {
    const seen = new Set();
    stats.api_count = response.api_impacts.length;
    for (let i = 0; i < response.api_impacts.length; i += 1) {
      const item = response.api_impacts[i];
      const label = `response.api_impacts[${i}]`;
      const before = errors.length;
      checkExactKeys(item, API_IMPACT_KEYS, label, errors);
      if (errors.length > before) continue;

      if (typeof item.entity_id !== "string" || item.entity_id.length === 0) {
        errors.push(`${label}.entity_id: must be non-empty string`);
      } else {
        if (!allowedApis.has(item.entity_id)) {
          errors.push(`${label}.entity_id: '${item.entity_id}' is outside candidate_catalog.apis`);
        }
        if (seen.has(item.entity_id)) {
          errors.push(`${label}.entity_id: duplicate entity_id '${item.entity_id}'`);
        }
        seen.add(item.entity_id);
      }

      if (!ALLOWED_BEHAVIORAL_IMPACT.includes(item.behavioral_impact)) {
        errors.push(`${label}.behavioral_impact: invalid value '${item.behavioral_impact}'`);
      }
      if (!ALLOWED_REQUIRES_CODE_CHANGE.includes(item.requires_code_change)) {
        errors.push(`${label}.requires_code_change: invalid value '${item.requires_code_change}'`);
      }
      if (!ALLOWED_DEPENDENCY_STATUS.includes(item.dependency_status)) {
        errors.push(`${label}.dependency_status: invalid value '${item.dependency_status}'`);
      }
      if (!isNonNegativeIntOrNull(item.logical_hops, 1)) {
        errors.push(`${label}.logical_hops: expected integer >= 1 or null`);
      }
      if (!isNonNegativeIntOrNull(item.service_boundary_crossings, 0)) {
        errors.push(`${label}.service_boundary_crossings: expected integer >= 0 or null`);
      }
      if (typeof item.rationale !== "string" || item.rationale.trim().length === 0) {
        errors.push(`${label}.rationale: must be non-empty string`);
      }

      validateCitations(item.citations, evidenceMap, label, errors, stats);
      if (Array.isArray(item.citations) && item.citations.length === 0 && !isPureAbstention(item, "api")) {
        errors.push(
          `${label}: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)`
        );
      }
    }
  }

  // 4. Validate service_impacts
  if (!Array.isArray(response.service_impacts)) {
    errors.push("response.service_impacts: expected array");
  } else {
    const seen = new Set();
    stats.service_count = response.service_impacts.length;
    for (let i = 0; i < response.service_impacts.length; i += 1) {
      const item = response.service_impacts[i];
      const label = `response.service_impacts[${i}]`;
      const before = errors.length;
      checkExactKeys(item, SERVICE_IMPACT_KEYS, label, errors);
      if (errors.length > before) continue;

      if (typeof item.entity_id !== "string" || item.entity_id.length === 0) {
        errors.push(`${label}.entity_id: must be non-empty string`);
      } else {
        if (!allowedServices.has(item.entity_id)) {
          errors.push(`${label}.entity_id: '${item.entity_id}' is outside candidate_catalog.services`);
        }
        if (seen.has(item.entity_id)) {
          errors.push(`${label}.entity_id: duplicate entity_id '${item.entity_id}'`);
        }
        seen.add(item.entity_id);
      }

      if (!ALLOWED_BEHAVIORAL_IMPACT.includes(item.behavioral_impact)) {
        errors.push(`${label}.behavioral_impact: invalid value '${item.behavioral_impact}'`);
      }
      if (!ALLOWED_REQUIRES_CODE_CHANGE.includes(item.requires_code_change)) {
        errors.push(`${label}.requires_code_change: invalid value '${item.requires_code_change}'`);
      }
      if (!ALLOWED_DEPENDENCY_STATUS.includes(item.dependency_status)) {
        errors.push(`${label}.dependency_status: invalid value '${item.dependency_status}'`);
      }
      if (!isNonNegativeIntOrNull(item.min_logical_hops, 1)) {
        errors.push(`${label}.min_logical_hops: expected integer >= 1 or null`);
      }
      if (typeof item.rationale !== "string" || item.rationale.trim().length === 0) {
        errors.push(`${label}.rationale: must be non-empty string`);
      }

      validateCitations(item.citations, evidenceMap, label, errors, stats);
      if (Array.isArray(item.citations) && item.citations.length === 0 && !isPureAbstention(item, "service")) {
        errors.push(
          `${label}: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)`
        );
      }
    }
  }

  // 5. Validate uncertainties
  if (!Array.isArray(response.uncertainties) || response.uncertainties.some((u) => typeof u !== "string")) {
    errors.push("response.uncertainties: expected array of strings");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metrics: stats,
  };
}

/**
 * Validate a deterministic B1 (Graph-Only, 0 LLM calls) prediction artifact.
 */
export function validateB1Prediction(prediction, catalog, seedId) {
  const errors = [];
  if (!isPlainObject(prediction)) {
    return { valid: false, errors: ["B1 prediction must be a plain object"] };
  }
  if (prediction.method !== "B1_graph_only") {
    errors.push(`expected method 'B1_graph_only', got '${prediction.method}'`);
  }
  if (prediction.remote_llm_calls !== 0) {
    errors.push(`B1 must make 0 remote LLM calls, got ${prediction.remote_llm_calls}`);
  }
  const allowedMethods = new Set(catalog?.methods ?? []);
  const allowedApis = new Set(catalog?.apis ?? []);
  const allowedServices = new Set(catalog?.services ?? []);

  const checkList = (items, expectedKeys, allowedSet, levelName, forbidSeed) => {
    if (!Array.isArray(items)) {
      errors.push(`B1.${levelName}: expected array`);
      return;
    }
    const seen = new Set();
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const lbl = `B1.${levelName}[${i}]`;
      checkExactKeys(item, expectedKeys, lbl, errors);
      if (forbidSeed && seedId && item.entity_id === seedId) {
        errors.push(`${lbl}: seed '${seedId}' leaked into B1 predictions`);
      }
      if (!allowedSet.has(item.entity_id)) {
        errors.push(`${lbl}: entity_id '${item.entity_id}' not in candidate_catalog.${levelName}`);
      }
      if (seen.has(item.entity_id)) {
        errors.push(`${lbl}: duplicate entity_id '${item.entity_id}'`);
      }
      seen.add(item.entity_id);
      if (levelName === "method_impacts") {
        if (!Array.isArray(item.dependency_path) || item.dependency_path.length < 2) {
          errors.push(`${lbl}.dependency_path: B1 method impact must have witness path of length >= 2`);
        } else {
          if (item.dependency_path[0] !== item.entity_id) {
            errors.push(`${lbl}.dependency_path: must start with entity_id`);
          }
          if (seedId && item.dependency_path[item.dependency_path.length - 1] !== seedId) {
            errors.push(`${lbl}.dependency_path: must end with seedId`);
          }
          if (item.logical_hops !== item.dependency_path.length - 1) {
            errors.push(`${lbl}: logical_hops mismatch with dependency_path`);
          }
        }
      }
    }
  };

  checkList(prediction.method_impacts, METHOD_IMPACT_KEYS, allowedMethods, "method_impacts", true);
  checkList(prediction.api_impacts, API_IMPACT_KEYS, allowedApis, "api_impacts", false);
  checkList(prediction.service_impacts, SERVICE_IMPACT_KEYS, allowedServices, "service_impacts", false);

  return { valid: errors.length === 0, errors };
}
