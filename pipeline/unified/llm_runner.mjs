/**
 * Unified LLM Inference Runner with Controlled Infrastructure Backoff & Telemetry (Milestone M5).
 *
 * Scientific & security invariants (AGENTS.md):
 * - Explicit `confirmSend === true` required before any network call.
 * - Never logs, prints, embeds, or persists API keys; rejects provider responses echoing credentials.
 * - Retries ONLY transient infrastructure errors (HTTP 429/500/502/503/504 or network/timeout)
 *   with exponential backoff + full per-attempt telemetry (`attempts[]`).
 * - NEVER retries auth/config errors (400/401/403/404) and NEVER retries/repairs invalid JSON
 *   or schema/citation validation failures — raw responses are preserved verbatim.
 * - Supports `gemini` (Google Generative Language REST v1beta) and `openai-compatible`
 *   (OpenAI / OpenRouter / Groq / local Ollama `/v1/chat/completions`).
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_BEHAVIORAL_IMPACT,
  ALLOWED_DEPENDENCY_STATUS,
  ALLOWED_REQUIRES_CODE_CHANGE,
} from "./output_contract.mjs";
import { validatePrediction } from "./validator.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export class LlmRunnerError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "LlmRunnerError";
    this.code = code;
    this.details = details;
  }
}

export function sanitizeSecret(text, secret) {
  if (typeof text !== "string") return text;
  if (!secret || typeof secret !== "string" || secret.length < 4) return text;
  return text.split(secret).join("[REDACTED_SECRET]");
}

export function validateApiKeyFormat(apiKey, provider) {
  if (provider === "openai-compatible" && apiKey === "ollama") return;
  if (
    typeof apiKey !== "string" ||
    apiKey.trim().length < 8 ||
    apiKey.length > 4096 ||
    !/^[\x21-\x7e]+$/.test(apiKey) ||
    /^\*+$/.test(apiKey)
  ) {
    throw new LlmRunnerError(
      "configuration",
      `Missing or invalid API key for provider '${provider}'. Configure it via environment variable or local DPAPI credential store (never paste keys into repo files or chat).`
    );
  }
}

/**
 * Resolve API key cleanly from explicit env var, standard provider env vars,
 * or (for Gemini on Windows) the Git-ignored DPAPI store via `scripts/configure_gemini_key.ps1`.
 */
export function resolveApiKey({ provider, apiKeyEnv = null, env = process.env } = {}) {
  const isCustomEnv = env !== process.env;
  if (apiKeyEnv) {
    const val = env[apiKeyEnv];
    if (val && val.trim()) {
      return { apiKey: val.trim(), source: `env:${apiKeyEnv}` };
    }
    throw new LlmRunnerError("configuration", `Environment variable '${apiKeyEnv}' is not set or empty.`);
  }

  if (provider === "gemini") {
    // On Windows (when using default process.env), prefer DPAPI store first, then live Windows User
    // registry env (so key updates take effect without restarting parent IDE), then process.env.
    if (process.platform === "win32" && !isCustomEnv) {
      const psScript = path.join(REPO_ROOT, "scripts", "configure_gemini_key.ps1");
      try {
        const checkOut = execFileSync(
          "powershell",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psScript, "-Check"],
          { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 }
        ).trim();
        const parsed = JSON.parse(checkOut);
        if (parsed.CredentialFileExists === true) {
          const secret = execFileSync(
            "powershell",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psScript, "-ReadForRunner"],
            { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 }
          ).trim();
          if (secret) {
            return { apiKey: secret, source: "windows-dpapi:handoff-out/credentials/gemini-api-key.clixml" };
          }
        }
      } catch {
        // Fall through to Windows User registry / process env
      }
      for (const keyName of ["GEMINI_API_KEY", "GOOGLE_API_KEY"]) {
        try {
          const userVal = execFileSync(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              `[Console]::Out.Write([Environment]::GetEnvironmentVariable('${keyName}','User'))`,
            ],
            { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 }
          ).trim();
          if (userVal) {
            return { apiKey: userVal, source: `windows-user-env:${keyName}` };
          }
        } catch {
          // Fall through to process.env
        }
      }
    }

    for (const keyName of ["GEMINI_API_KEY", "GOOGLE_API_KEY"]) {
      if (env[keyName] && env[keyName].trim()) {
        return { apiKey: env[keyName].trim(), source: `env:${keyName}` };
      }
    }
    throw new LlmRunnerError(
      "configuration",
      "No Gemini API key found in Windows DPAPI store, GEMINI_API_KEY, or GOOGLE_API_KEY."
    );
  }

  if (provider === "openai-compatible") {
    for (const keyName of ["OPENAI_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY"]) {
      if (env[keyName] && env[keyName].trim()) {
        return { apiKey: env[keyName].trim(), source: `env:${keyName}` };
      }
    }
    throw new LlmRunnerError(
      "configuration",
      "No API key found in OPENAI_API_KEY, OPENROUTER_API_KEY, or GROQ_API_KEY (or pass --api-key-env)."
    );
  }

  throw new LlmRunnerError("configuration", `Unsupported LLM provider '${provider}'.`);
}

/**
 * Build Gemini-compatible OpenAPI 3.0 `responseSchema` dynamically bound to `request.candidate_catalog`.
 */
export function buildGeminiResponseSchema(candidateCatalog) {
  const citationSchema = {
    type: "OBJECT",
    required: ["evidence_id", "quote"],
    properties: {
      evidence_id: { type: "STRING" },
      quote: { type: "STRING" },
    },
  };

  const makeEntityIdProp = (allowedList) => {
    if (Array.isArray(allowedList) && allowedList.length > 0 && allowedList.length <= 500) {
      return { type: "STRING", enum: [...allowedList] };
    }
    return { type: "STRING" };
  };

  return {
    type: "OBJECT",
    required: ["summary", "method_impacts", "api_impacts", "service_impacts", "uncertainties"],
    properties: {
      summary: {
        type: "OBJECT",
        required: ["text", "citations"],
        properties: {
          text: { type: "STRING" },
          citations: { type: "ARRAY", items: citationSchema },
        },
      },
      method_impacts: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          required: [
            "entity_id",
            "behavioral_impact",
            "requires_code_change",
            "dependency_status",
            "logical_hops",
            "service_boundary_crossings",
            "dependency_path",
            "rationale",
            "citations",
          ],
          properties: {
            entity_id: makeEntityIdProp(candidateCatalog?.methods),
            behavioral_impact: { type: "STRING", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
            requires_code_change: { type: "STRING", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
            dependency_status: { type: "STRING", enum: [...ALLOWED_DEPENDENCY_STATUS] },
            logical_hops: { type: "INTEGER", nullable: true },
            service_boundary_crossings: { type: "INTEGER", nullable: true },
            dependency_path: { type: "ARRAY", items: { type: "STRING" } },
            rationale: { type: "STRING" },
            citations: { type: "ARRAY", items: citationSchema },
          },
        },
      },
      api_impacts: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          required: [
            "entity_id",
            "behavioral_impact",
            "requires_code_change",
            "dependency_status",
            "logical_hops",
            "service_boundary_crossings",
            "rationale",
            "citations",
          ],
          properties: {
            entity_id: makeEntityIdProp(candidateCatalog?.apis),
            behavioral_impact: { type: "STRING", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
            requires_code_change: { type: "STRING", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
            dependency_status: { type: "STRING", enum: [...ALLOWED_DEPENDENCY_STATUS] },
            logical_hops: { type: "INTEGER", nullable: true },
            service_boundary_crossings: { type: "INTEGER", nullable: true },
            rationale: { type: "STRING" },
            citations: { type: "ARRAY", items: citationSchema },
          },
        },
      },
      service_impacts: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          required: [
            "entity_id",
            "behavioral_impact",
            "requires_code_change",
            "dependency_status",
            "min_logical_hops",
            "rationale",
            "citations",
          ],
          properties: {
            entity_id: makeEntityIdProp(candidateCatalog?.services),
            behavioral_impact: { type: "STRING", enum: [...ALLOWED_BEHAVIORAL_IMPACT] },
            requires_code_change: { type: "STRING", enum: [...ALLOWED_REQUIRES_CODE_CHANGE] },
            dependency_status: { type: "STRING", enum: [...ALLOWED_DEPENDENCY_STATUS] },
            min_logical_hops: { type: "INTEGER", nullable: true },
            rationale: { type: "STRING" },
            citations: { type: "ARRAY", items: citationSchema },
          },
        },
      },
      uncertainties: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
    },
  };
}

export function buildProviderPayload(
  request,
  {
    provider,
    model,
    temperature = 0,
    maxOutputTokens = 8192,
    baseUrl = null,
    thinkingBudget = null,
  }
) {
  if (!request || typeof request.system_prompt !== "string" || typeof request.user_prompt !== "string") {
    throw new LlmRunnerError("configuration", "Prepared request is missing system_prompt or user_prompt");
  }
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new LlmRunnerError("configuration", `Invalid temperature: ${temperature}`);
  }
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 256 || maxOutputTokens > 32768) {
    throw new LlmRunnerError("configuration", `Invalid maxOutputTokens: ${maxOutputTokens}`);
  }

  if (provider === "gemini") {
    const cleanModel = model.replace(/^models\//, "");
    const root = (baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const endpoint = `${root}/models/${encodeURIComponent(cleanModel)}:generateContent`;
    const generationConfig = {
      temperature,
      maxOutputTokens,
      responseMimeType: "application/json",
      responseSchema: buildGeminiResponseSchema(request.candidate_catalog),
    };
    if (Number.isInteger(thinkingBudget) && thinkingBudget >= 0) {
      generationConfig.thinkingConfig = { thinkingBudget };
    }
    return {
      endpoint,
      body: {
        systemInstruction: { parts: [{ text: request.system_prompt }] },
        contents: [{ role: "user", parts: [{ text: request.user_prompt }] }],
        generationConfig,
      },
    };
  }

  if (provider === "openai-compatible") {
    const root = (baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    const endpoint = `${root}/chat/completions`;
    return {
      endpoint,
      body: {
        model,
        temperature,
        max_tokens: maxOutputTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: request.system_prompt },
          { role: "user", content: request.user_prompt },
        ],
      },
    };
  }

  throw new LlmRunnerError("configuration", `Unsupported provider '${provider}'`);
}

export function extractProviderTextAndMeta(provider, raw) {
  if (!raw || typeof raw !== "object") {
    throw new LlmRunnerError("invalid_response", "Provider response body is not a JSON object");
  }

  if (provider === "gemini") {
    if (raw.error) {
      throw new LlmRunnerError("provider_error", raw.error.message || "Gemini returned error payload");
    }
    if (raw.promptFeedback?.blockReason && raw.promptFeedback.blockReason !== "BLOCK_REASON_UNSPECIFIED") {
      throw new LlmRunnerError("blocked", `Gemini blocked prompt: ${raw.promptFeedback.blockReason}`);
    }
    if (!Array.isArray(raw.candidates) || raw.candidates.length === 0) {
      throw new LlmRunnerError("empty_candidates", "Gemini returned zero candidates");
    }
    const cand = raw.candidates[0];
    const finishReason = cand.finishReason ?? "UNKNOWN";
    if (finishReason !== "STOP") {
      throw new LlmRunnerError("incomplete", `Gemini did not finish normally (finishReason=${finishReason})`, {
        finish_reason: finishReason,
      });
    }
    const parts = cand.content?.parts ?? [];
    const text = parts
      .filter((p) => p && p.thought !== true && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
    if (!text.trim()) {
      throw new LlmRunnerError("empty_output", "Gemini returned empty text output");
    }
    return {
      text,
      returned_model: typeof raw.modelVersion === "string" ? raw.modelVersion : null,
      provider_response_id: typeof raw.responseId === "string" ? raw.responseId : null,
      finish_reason: finishReason,
      usage: raw.usageMetadata ?? null,
    };
  }

  if (provider === "openai-compatible") {
    if (raw.error) {
      throw new LlmRunnerError("provider_error", raw.error.message || "OpenAI-compatible error payload");
    }
    const choice = raw.choices?.[0];
    if (!choice) {
      throw new LlmRunnerError("empty_candidates", "OpenAI-compatible provider returned zero choices");
    }
    const finishReason = choice.finish_reason ?? "unknown";
    if (finishReason !== "stop") {
      throw new LlmRunnerError("incomplete", `Model did not finish normally (finish_reason=${finishReason})`, {
        finish_reason: finishReason,
      });
    }
    const text = choice.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new LlmRunnerError("empty_output", "Model returned empty content");
    }
    return {
      text,
      returned_model: typeof raw.model === "string" ? raw.model : null,
      provider_response_id: typeof raw.id === "string" ? raw.id : null,
      finish_reason: finishReason,
      usage: raw.usage ?? null,
    };
  }

  throw new LlmRunnerError("configuration", `Unsupported provider '${provider}'`);
}

async function readSafeText(response, apiKey, maxBytes = MAX_RESPONSE_BYTES) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf-8") > maxBytes) {
      throw new LlmRunnerError("response_limit", "Provider response exceeded byte limit");
    }
    if (apiKey && apiKey.length >= 8 && text.includes(apiKey)) {
      throw new LlmRunnerError("credential_echo", "Provider response echoed API credential; rejected");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new LlmRunnerError("response_limit", "Provider response exceeded byte limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(merged);
  if (apiKey && apiKey.length >= 8 && text.includes(apiKey)) {
    throw new LlmRunnerError("credential_echo", "Provider response echoed API credential; rejected");
  }
  return text;
}

function parseRetryAfterMs(response) {
  const header = response.headers?.get?.("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), 60000);
  }
  const dt = Date.parse(header);
  if (Number.isFinite(dt)) {
    const delta = dt - Date.now();
    return delta > 0 ? Math.min(delta, 60000) : 0;
  }
  return null;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute a single prepared unified LLM request with controlled infrastructure retries,
 * strict secret protection, raw evidence preservation, and M4 validator verification.
 */
export async function runLlmRequest(
  request,
  {
    provider = "gemini",
    model = DEFAULT_GEMINI_MODEL,
    apiKey,
    apiKeySource = "provided",
    confirmSend = false,
    temperature = 0,
    maxOutputTokens = 8192,
    thinkingBudget = null,
    baseUrl = null,
    timeoutMs = 90000,
    maxRetries = 4,
    baseBackoffMs = 1500,
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultSleep,
  } = {}
) {
  if (confirmSend !== true) {
    throw new LlmRunnerError(
      "configuration",
      "Refusing remote LLM call without explicit --confirm-send / confirmSend=true",
      { remote_calls: 0 }
    );
  }
  validateApiKeyFormat(apiKey, provider);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000) {
    throw new LlmRunnerError("configuration", `Invalid timeoutMs: ${timeoutMs}`);
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 8) {
    throw new LlmRunnerError("configuration", `Invalid maxRetries: ${maxRetries}`);
  }

  const { endpoint, body } = buildProviderPayload(request, {
    provider,
    model,
    temperature,
    maxOutputTokens,
    baseUrl,
    thinkingBudget,
  });

  const headers =
    provider === "gemini"
      ? { "Content-Type": "application/json", "x-goog-api-key": apiKey }
      : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  const attempts = [];
  const overallStart = performance.now();
  let finalRaw = null;
  let finalHttpStatus = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    const startedIso = new Date().toISOString();
    const attemptStart = performance.now();
    let response = null;

    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        redirect: "error",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (netErr) {
      const elapsedMs = Math.round(performance.now() - attemptStart);
      const canRetry = attempt <= maxRetries;
      const backoffMs = canRetry ? Math.min(baseBackoffMs * 2 ** (attempt - 1), 60000) : 0;
      attempts.push({
        attempt,
        started_at: startedIso,
        elapsed_ms: elapsedMs,
        http_status: null,
        retryable: true,
        error_code: netErr?.name === "TimeoutError" ? "timeout" : "network_error",
        error_message: sanitizeSecret(String(netErr?.message || netErr), apiKey).slice(0, 1024),
        backoff_ms: backoffMs,
      });
      if (!canRetry) {
        return {
          status: "failed_infrastructure",
          valid: false,
          provider,
          requested_model: model,
          endpoint,
          api_key_source: apiKeySource,
          total_elapsed_ms: Math.round(performance.now() - overallStart),
          attempt_count: attempts.length,
          attempts,
          raw_response: null,
          prediction: null,
          validation: null,
          error: {
            code: "network_exhausted",
            message: `Infrastructure network/timeout failures exhausted after ${attempts.length} attempt(s).`,
          },
        };
      }
      await sleepImpl(backoffMs);
      continue;
    }

    finalHttpStatus = response.status;
    let rawText = "";
    try {
      rawText = await readSafeText(response, apiKey);
    } catch (readErr) {
      const elapsedMs = Math.round(performance.now() - attemptStart);
      attempts.push({
        attempt,
        started_at: startedIso,
        elapsed_ms: elapsedMs,
        http_status: response.status,
        retryable: false,
        error_code: readErr.code || "response_read",
        error_message: sanitizeSecret(readErr.message, apiKey),
        backoff_ms: 0,
      });
      return {
        status: "failed_response_read",
        valid: false,
        provider,
        requested_model: model,
        endpoint,
        api_key_source: apiKeySource,
        total_elapsed_ms: Math.round(performance.now() - overallStart),
        attempt_count: attempts.length,
        attempts,
        raw_response: null,
        prediction: null,
        validation: null,
        error: { code: readErr.code || "response_read", message: sanitizeSecret(readErr.message, apiKey) },
      };
    }

    let parsedBody = null;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }

    if (!response.ok) {
      const elapsedMs = Math.round(performance.now() - attemptStart);
      const errObj = parsedBody?.error;
      const errStatus = typeof errObj?.status === "string" ? errObj.status : null;
      const errMsg = sanitizeSecret(
        typeof errObj?.message === "string" ? errObj.message : rawText.slice(0, 1024),
        apiKey
      ).slice(0, 1024);
      const isDailyQuotaExhausted =
        response.status === 429 && /requests per day|per day limit exceeded/i.test(errMsg);
      const retryable = RETRYABLE_HTTP_STATUSES.has(response.status) && !isDailyQuotaExhausted;
      const canRetry = retryable && attempt <= maxRetries;
      const retryAfterMs = canRetry ? parseRetryAfterMs(response) : null;
      const backoffMs = canRetry
        ? retryAfterMs ?? Math.min(baseBackoffMs * 2 ** (attempt - 1), 60000)
        : 0;

      attempts.push({
        attempt,
        started_at: startedIso,
        elapsed_ms: elapsedMs,
        http_status: response.status,
        retryable,
        error_code: `http_${response.status}`,
        error_status: errStatus,
        error_message: errMsg,
        backoff_ms: backoffMs,
      });

      if (!canRetry) {
        return {
          status: retryable ? "failed_infrastructure" : "failed_provider_http",
          valid: false,
          provider,
          requested_model: model,
          endpoint,
          api_key_source: apiKeySource,
          total_elapsed_ms: Math.round(performance.now() - overallStart),
          attempt_count: attempts.length,
          attempts,
          raw_response: parsedBody ?? { raw_text_truncated: sanitizeSecret(rawText.slice(0, 2048), apiKey) },
          prediction: null,
          validation: null,
          error: {
            code: `http_${response.status}`,
            status: errStatus,
            message: errMsg,
          },
        };
      }
      await sleepImpl(backoffMs);
      continue;
    }

    // HTTP 2xx received
    const elapsedMs = Math.round(performance.now() - attemptStart);
    attempts.push({
      attempt,
      started_at: startedIso,
      elapsed_ms: elapsedMs,
      http_status: response.status,
      retryable: false,
      error_code: null,
      error_status: null,
      error_message: null,
      backoff_ms: 0,
    });
    finalRaw = parsedBody;
    break;
  }

  const totalElapsedMs = Math.round(performance.now() - overallStart);

  let extracted;
  try {
    extracted = extractProviderTextAndMeta(provider, finalRaw);
  } catch (extractErr) {
    return {
      status: "failed_provider_output",
      valid: false,
      provider,
      requested_model: model,
      endpoint,
      api_key_source: apiKeySource,
      http_status: finalHttpStatus,
      total_elapsed_ms: totalElapsedMs,
      attempt_count: attempts.length,
      attempts,
      raw_response: finalRaw,
      prediction: null,
      validation: null,
      error: {
        code: extractErr.code || "extract_error",
        message: sanitizeSecret(extractErr.message, apiKey),
      },
    };
  }

  let prediction;
  try {
    prediction = JSON.parse(extracted.text);
  } catch (jsonErr) {
    return {
      status: "failed_invalid_json",
      valid: false,
      provider,
      requested_model: model,
      returned_model: extracted.returned_model,
      provider_response_id: extracted.provider_response_id,
      finish_reason: extracted.finish_reason,
      usage: extracted.usage,
      endpoint,
      api_key_source: apiKeySource,
      http_status: finalHttpStatus,
      total_elapsed_ms: totalElapsedMs,
      attempt_count: attempts.length,
      attempts,
      raw_response: finalRaw,
      raw_output_text: extracted.text,
      prediction: null,
      validation: null,
      error: {
        code: "invalid_json",
        message: `Model text output is not valid JSON (no repair/retry applied): ${jsonErr.message}`,
      },
    };
  }

  const validation = validatePrediction(request, prediction);
  return {
    status: validation.valid ? "ok" : "failed_validation",
    valid: validation.valid,
    provider,
    requested_model: model,
    returned_model: extracted.returned_model,
    provider_response_id: extracted.provider_response_id,
    finish_reason: extracted.finish_reason,
    usage: extracted.usage,
    endpoint,
    api_key_source: apiKeySource,
    http_status: finalHttpStatus,
    total_elapsed_ms: totalElapsedMs,
    attempt_count: attempts.length,
    attempts,
    raw_response: finalRaw,
    prediction,
    validation,
    error: validation.valid
      ? null
      : {
          code: "validation_failed",
          message: `Prediction failed ${validation.errors.length} M4 validator check(s)`,
        },
  };
}
