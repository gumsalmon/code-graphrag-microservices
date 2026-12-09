#!/usr/bin/env node
/**
 * Unified Code GraphRAG Pipeline Orchestrator — `prepare` Stage (Milestone M4).
 *
 * Runs offline inside `code-graphrag-env:py311` (`--network none`, `--read-only`, `--cap-drop ALL`),
 * builds whole-slice AST ChromaDB index, resolves `known` and/or `semantic` seed(s),
 * emits deterministic 3-level `B1` predictions and fair equal-token-ceiling `B4`/`B5`/`B5_topology_only`
 * request payloads into an immutable `handoff-out/unified-prepare/<runId>/` folder,
 * runs strict Node-side invariant verification, and writes `provenance.json` + `checksums.sha256`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateB1Prediction } from "../pipeline/unified/validator.mjs";
import {
  DEFAULT_GEMINI_MODEL,
  resolveApiKey,
  runLlmRequest,
} from "../pipeline/unified/llm_runner.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const PINNED_SHAS = {
  petclinic: "3858f9c630cf989bb6809a86edf47c2be78dc9f1",
  "online-boutique": "38e7348eb289eb5b87c0c6e8cb19ced0449dc389",
};

const BUILTIN_DEV_SCENARIOS = {
  "dev-petclinic-p01": {
    case_id: "dev-petclinic-p01",
    system: "petclinic",
    seed_id:
      "visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)",
    change_description:
      "Add a required boolean query parameter `includeDetails` (without defaultValue) to visits-service GET /pets/visits so callers must explicitly pass `includeDetails`.",
    change_intent_query:
      "read visits for multiple pet IDs from visits endpoint pets/visits",
    retrieval_query:
      "GET /pets/visits read visits for petId list VisitsServiceClient getVisitsForPets ApiGatewayController getOwnerDetails",
    proposed_patch: [
      "--- a/spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/web/VisitResource.java",
      "+++ b/spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/web/VisitResource.java",
      "@@ -72,5 +72,7 @@ class VisitResource {",
      '     @GetMapping("pets/visits")',
      '-    public Visits read(@RequestParam("petId") List<Integer> petIds) {',
      '+    public Visits read(',
      '+        @RequestParam("petId") List<Integer> petIds,',
      '+        @RequestParam("includeDetails") boolean includeDetails) {',
      "         final List<Visit> byPetIdIn = visitRepository.findByPetIdIn(petIds);",
      "         return new Visits(byPetIdIn);",
      "     }",
    ].join("\n"),
  },
  "dev-boutique-p04": {
    case_id: "dev-boutique-p04",
    system: "online-boutique",
    proto_rel_path: "protos/demo.proto",
    seed_id:
      "productcatalogservice::productcatalogservice.main.productCatalog#GetProduct(context.Context,*pb.GetProductRequest)",
    change_description:
      "Change Protobuf wire field tag of `GetProductRequest.id` from `1` to `99` in `protos/demo.proto` and regenerate `productcatalogservice` stubs while upstream gRPC consumers remain on the baseline wire contract.",
    change_intent_query:
      "GetProduct gRPC handler fetch single product by id in product catalog service",
    retrieval_query:
      "ProductCatalogService GetProduct GetProductRequest protobuf id field checkoutservice frontend recommendationservice",
    proposed_patch: [
      "--- a/protos/demo.proto",
      "+++ b/protos/demo.proto",
      "@@ -93,3 +93,3 @@ message ListProductsResponse {",
      " message GetProductRequest {",
      "-    string id = 1;",
      "+    string id = 99;",
      " }",
    ].join("\n"),
  },
};

function makeRunId() {
  const iso = new Date().toISOString().replace(/[-:.]/g, "");
  const shortUuid = crypto.randomUUID().slice(0, 8);
  return `${iso}-${shortUuid}`;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log(
      "Usage:\n" +
        "  node scripts/run_unified_pipeline.mjs prepare --case <ID> [--scenario-file PATH] " +
        "[--methods B1,B4,B5,B5_topology_only] [--hops 1,2,3] [--seed-modes known,semantic] " +
        "[--token-ceiling 10000] [--vector-top-k 20] [--graph-run PATH] [--source PATH] " +
        "[--model-cache PATH] [--python-image code-graphrag-env:py311]\n" +
        "  node scripts/run_unified_pipeline.mjs infer --prepare-run <PATH> " +
        "[--provider gemini|openai-compatible] [--model gemini-2.5-flash] --confirm-send " +
        "[--configs ID1,ID2] [--repetitions 1] [--temperature 0] [--max-output-tokens 8192] " +
        "[--thinking-budget N] [--max-retries 4] [--timeout-ms 90000] [--base-url URL] [--api-key-env VAR]"
    );
    process.exit(0);
  }
  const command = args[0];
  if (command !== "prepare" && command !== "infer") {
    throw new Error(`Unsupported subcommand '${command}'. Expected 'prepare' or 'infer'.`);
  }

  if (command === "prepare") {
    const opts = {
      command: "prepare",
      caseId: null,
      scenarioFile: null,
      methods: "B1,B4,B5",
      hops: "1,2,3",
      seedModes: "known",
      tokenCeiling: 10000,
      vectorTopK: 20,
      graphRun: null,
      source: null,
      modelCache: path.join(REPO_ROOT, "handoff-out", "p01-deps", "model-cache"),
      pythonImage: "code-graphrag-env:py311",
      outBase: path.join(REPO_ROOT, "handoff-out", "unified-prepare"),
    };

    for (let i = 1; i < args.length; i += 1) {
      const flag = args[i];
      const next = () => {
        if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
        i += 1;
        return args[i];
      };
      if (flag === "--case") opts.caseId = next();
      else if (flag === "--scenario-file") opts.scenarioFile = path.resolve(next());
      else if (flag === "--methods") opts.methods = next();
      else if (flag === "--hops") opts.hops = next();
      else if (flag === "--seed-modes") opts.seedModes = next();
      else if (flag === "--token-ceiling") opts.tokenCeiling = Number.parseInt(next(), 10);
      else if (flag === "--vector-top-k") opts.vectorTopK = Number.parseInt(next(), 10);
      else if (flag === "--graph-run") opts.graphRun = path.resolve(next());
      else if (flag === "--source") opts.source = path.resolve(next());
      else if (flag === "--model-cache") opts.modelCache = path.resolve(next());
      else if (flag === "--python-image") opts.pythonImage = next();
      else if (flag === "--out-base") opts.outBase = path.resolve(next());
      else throw new Error(`Unknown CLI flag for prepare: ${flag}`);
    }

    if (!Number.isInteger(opts.tokenCeiling) || opts.tokenCeiling < 1000) {
      throw new Error(`Invalid --token-ceiling: ${opts.tokenCeiling}`);
    }
    if (!Number.isInteger(opts.vectorTopK) || opts.vectorTopK < 1) {
      throw new Error(`Invalid --vector-top-k: ${opts.vectorTopK}`);
    }
    return opts;
  }

  const opts = {
    command: "infer",
    prepareRun: null,
    provider: "gemini",
    model: DEFAULT_GEMINI_MODEL,
    confirmSend: false,
    configs: null,
    repetitions: 1,
    temperature: 0,
    maxOutputTokens: 8192,
    thinkingBudget: null,
    maxRetries: 4,
    pacingMs: 0,
    timeoutMs: 90000,
    baseUrl: null,
    apiKeyEnv: null,
    outBase: path.join(REPO_ROOT, "handoff-out", "unified-infer"),
  };

  for (let i = 1; i < args.length; i += 1) {
    const flag = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return args[i];
    };
    if (flag === "--prepare-run") opts.prepareRun = path.resolve(next());
    else if (flag === "--provider") opts.provider = next();
    else if (flag === "--model") opts.model = next();
    else if (flag === "--confirm-send") opts.confirmSend = true;
    else if (flag === "--configs") opts.configs = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (flag === "--repetitions") opts.repetitions = Number.parseInt(next(), 10);
    else if (flag === "--temperature") opts.temperature = Number.parseFloat(next());
    else if (flag === "--max-output-tokens") opts.maxOutputTokens = Number.parseInt(next(), 10);
    else if (flag === "--thinking-budget") opts.thinkingBudget = Number.parseInt(next(), 10);
    else if (flag === "--max-retries") opts.maxRetries = Number.parseInt(next(), 10);
    else if (flag === "--pacing-ms") opts.pacingMs = Number.parseInt(next(), 10);
    else if (flag === "--timeout-ms") opts.timeoutMs = Number.parseInt(next(), 10);
    else if (flag === "--base-url") opts.baseUrl = next();
    else if (flag === "--api-key-env") opts.apiKeyEnv = next();
    else if (flag === "--out-base") opts.outBase = path.resolve(next());
    else throw new Error(`Unknown CLI flag for infer: ${flag}`);
  }

  if (!opts.prepareRun) {
    throw new Error("infer requires --prepare-run <PATH>");
  }
  if (!Number.isInteger(opts.repetitions) || opts.repetitions < 1 || opts.repetitions > 10) {
    throw new Error(`Invalid --repetitions: ${opts.repetitions}`);
  }
  return opts;
}

function loadScenario(opts) {
  if (opts.scenarioFile) {
    const raw = JSON.parse(fs.readFileSync(opts.scenarioFile, "utf-8"));
    if (opts.caseId && raw.case_id !== opts.caseId) {
      throw new Error(`Scenario file case_id '${raw.case_id}' != --case '${opts.caseId}'`);
    }
    return raw;
  }
  if (!opts.caseId) {
    throw new Error("Must specify --case <ID> or --scenario-file <PATH>");
  }
  const builtIn = BUILTIN_DEV_SCENARIOS[opts.caseId];
  if (!builtIn) {
    throw new Error(
      `Unknown built-in case '${opts.caseId}'. Built-ins: ${Object.keys(BUILTIN_DEV_SCENARIOS).join(", ")}`
    );
  }
  return builtIn;
}

function verifyCleanGitCheckout(dirPath, expectedSha) {
  if (!fs.existsSync(dirPath)) return false;
  try {
    const top = execFileSync("git", ["-C", dirPath, "rev-parse", "--show-toplevel"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (path.resolve(top).toLowerCase() !== path.resolve(dirPath).toLowerCase()) {
      return false;
    }
    const head = execFileSync("git", ["-C", dirPath, "rev-parse", "HEAD"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (expectedSha && head !== expectedSha) return false;
    const dirty = execFileSync("git", ["-C", dirPath, "status", "--porcelain"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return dirty.length === 0;
  } catch {
    return false;
  }
}

function discoverLatestGraphRun(system) {
  const baseDir = path.join(
    REPO_ROOT,
    "handoff-out",
    system === "petclinic" ? "graph-petclinic" : "graph-boutique"
  );
  if (!fs.existsSync(baseDir)) {
    throw new Error(`Graph runs directory does not exist: ${baseDir}`);
  }
  const entries = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();

  for (const name of entries) {
    const candidate = path.join(baseDir, name);
    const graphJson = path.join(candidate, "graph.json");
    const neo4jVerify = path.join(candidate, "neo4j_verification.json");
    if (fs.existsSync(graphJson) && fs.existsSync(neo4jVerify)) {
      const nv = JSON.parse(fs.readFileSync(neo4jVerify, "utf-8"));
      if (
        nv.status === "neo4j_verified_idempotent_with_multihop" &&
        nv.repeat_import_idempotent === true &&
        nv.parser_neo4j_parity === true
      ) {
        return candidate;
      }
    }
  }
  throw new Error(`No verified Neo4j graph run found in ${baseDir}`);
}

function discoverCleanSourceCheckout(system) {
  const expectedSha = PINNED_SHAS[system];
  if (system === "petclinic") {
    const setupDir = path.join(REPO_ROOT, "handoff-out", "petclinic-source-setup");
    if (!fs.existsSync(setupDir)) {
      throw new Error(`PetClinic source setup dir missing: ${setupDir}`);
    }
    const dirs = fs
      .readdirSync(setupDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith("checkout-"))
      .map((d) => path.join(setupDir, d.name, "source"))
      .sort()
      .reverse();
    for (const srcDir of dirs) {
      if (verifyCleanGitCheckout(srcDir, expectedSha)) return srcDir;
    }
    throw new Error(`No clean pinned PetClinic checkout (${expectedSha}) found in ${setupDir}`);
  }

  const setupDir = path.join(REPO_ROOT, "handoff-out", "boutique-source-setup");
  if (!fs.existsSync(setupDir)) {
    throw new Error(`Online Boutique source setup dir missing: ${setupDir}`);
  }
  const dirs = fs
    .readdirSync(setupDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(setupDir, d.name, "source"))
    .sort()
    .reverse();
  for (const srcDir of dirs) {
    if (verifyCleanGitCheckout(srcDir, expectedSha)) return srcDir;
  }
  throw new Error(`No clean pinned Online Boutique checkout (${expectedSha}) found in ${setupDir}`);
}

function walkFilesForChecksums(rootDir, relPrefix = "", out = []) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name === "chroma-db" || ent.name === "checksums.sha256") continue;
    const full = path.join(rootDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      walkFilesForChecksums(full, rel, out);
    } else if (ent.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

function verifyPreparedOutputs(runDir, manifest) {
  const errors = [];
  if (manifest.labels_read !== false) {
    errors.push(`manifest.labels_read must be false, got ${manifest.labels_read}`);
  }
  if (manifest.remote_llm_calls !== 0) {
    errors.push(`manifest.remote_llm_calls must be 0, got ${manifest.remote_llm_calls}`);
  }

  const catalogsBySeedMode = new Map();
  const requests = [];
  const b1Predictions = [];

  for (const art of manifest.artifacts) {
    const absPath = path.join(runDir, art.file);
    if (!fs.existsSync(absPath)) {
      errors.push(`Missing artifact file: ${art.file}`);
      continue;
    }
    const data = JSON.parse(fs.readFileSync(absPath, "utf-8"));
    if (art.kind === "llm_request") {
      requests.push({ art, data });
      if (data.labels_read !== false) {
        errors.push(`${art.config_id}: labels_read must be false`);
      }
      if (data.remote_llm_calls !== 0) {
        errors.push(`${art.config_id}: remote_llm_calls must be 0`);
      }
      const tb = data.token_budget;
      if (tb.total_prompt_tokens > tb.token_ceiling) {
        errors.push(
          `${art.config_id}: total_prompt_tokens (${tb.total_prompt_tokens}) > token_ceiling (${tb.token_ceiling})`
        );
      }
      const catJson = JSON.stringify(data.candidate_catalog);
      if (catalogsBySeedMode.has(art.seed_mode)) {
        if (catalogsBySeedMode.get(art.seed_mode) !== catJson) {
          errors.push(
            `${art.config_id}: candidate_catalog mismatch across methods for seed_mode='${art.seed_mode}'`
          );
        }
      } else {
        catalogsBySeedMode.set(art.seed_mode, catJson);
      }

      const evKinds = new Set((data.evidence_blocks ?? []).map((b) => b.kind));
      if (data.method === "B4_vector_rag") {
        if (data.graph_assisted !== false) {
          errors.push(`${art.config_id}: B4_vector_rag must have graph_assisted=false`);
        }
        if ((data.supplied_witness_paths ?? []).length !== 0) {
          errors.push(`${art.config_id}: B4_vector_rag must not have supplied_witness_paths`);
        }
        for (const k of evKinds) {
          if (k.startsWith("graph_")) {
            errors.push(`${art.config_id}: graph evidence kind '${k}' leaked into B4_vector_rag`);
          }
        }
      } else if (data.method === "B5_code_graphrag") {
        if (data.graph_assisted !== true) {
          errors.push(`${art.config_id}: B5_code_graphrag must have graph_assisted=true`);
        }
        if (!evKinds.has("graph_with_contract")) {
          errors.push(`${art.config_id}: B5_code_graphrag missing 'graph_with_contract' evidence block`);
        }
      } else if (data.method === "B5_topology_only") {
        if (data.graph_assisted !== true) {
          errors.push(`${art.config_id}: B5_topology_only must have graph_assisted=true`);
        }
        if (!evKinds.has("graph_topology")) {
          errors.push(`${art.config_id}: B5_topology_only missing 'graph_topology' evidence block`);
        }
      }
    } else if (art.kind === "deterministic_prediction") {
      b1Predictions.push({ art, data });
    }
  }

  for (const { art, data } of b1Predictions) {
    const catJson = catalogsBySeedMode.get(art.seed_mode);
    const catalog = catJson ? JSON.parse(catJson) : null;
    if (catalog) {
      const seedId = data.seed_info?.selected_seed_id;
      const check = validateB1Prediction(data, catalog, seedId);
      if (!check.valid) {
        errors.push(`${art.config_id}: B1 validation failed: ${check.errors.join("; ")}`);
      }
    }
  }

  return { valid: errors.length === 0, errors, requestCount: requests.length, b1Count: b1Predictions.length };
}

function runPrepare(opts) {
  const scenario = loadScenario(opts);
  const system = scenario.system;
  if (!system || !PINNED_SHAS[system]) {
    throw new Error(`Unsupported system '${system}' in scenario '${scenario.case_id}'`);
  }

  const graphRunDir = opts.graphRun ?? discoverLatestGraphRun(system);
  const graphJsonPath = path.join(graphRunDir, "graph.json");
  if (!fs.existsSync(graphJsonPath)) {
    throw new Error(`graph.json not found in ${graphRunDir}`);
  }

  const sourceCheckoutDir = opts.source ?? discoverCleanSourceCheckout(system);
  if (!verifyCleanGitCheckout(sourceCheckoutDir, PINNED_SHAS[system])) {
    throw new Error(
      `Source checkout '${sourceCheckoutDir}' failed clean git SHA verification (expected ${PINNED_SHAS[system]})`
    );
  }
  if (!fs.existsSync(opts.modelCache)) {
    throw new Error(`ONNX model cache directory missing: ${opts.modelCache}`);
  }

  const imageId = execFileSync("docker", ["image", "inspect", opts.pythonImage, "--format", "{{.Id}}"], {
    encoding: "utf-8",
  }).trim();

  const runId = makeRunId();
  const runDir = path.join(opts.outBase, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const scenarioOutPath = path.join(runDir, "scenario.json");
  fs.writeFileSync(scenarioOutPath, JSON.stringify(scenario, null, 2) + "\n", "utf-8");

  const dockerArgs = [
    "run",
    "--rm",
    "--network",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--tmpfs",
    "/tmp:rw,size=256m",
    "-e",
    "PYTHONPATH=/work",
    "-e",
    "PYTHONUNBUFFERED=1",
    "-w",
    "/work",
    "--mount",
    `type=bind,source=${path.join(REPO_ROOT, "pipeline", "unified")},target=/work/pipeline/unified,readonly`,
    "--mount",
    `type=bind,source=${path.join(REPO_ROOT, "src")},target=/work/src,readonly`,
    "--mount",
    `type=bind,source=${sourceCheckoutDir},target=/source,readonly`,
    "--mount",
    `type=bind,source=${graphRunDir},target=/graph,readonly`,
    "--mount",
    `type=bind,source=${opts.modelCache},target=/root/.cache,readonly`,
    "--mount",
    `type=bind,source=${runDir},target=/run`,
    opts.pythonImage,
    "python",
    "-m",
    "pipeline.unified.prepare_cli",
    "--scenario-json",
    "/run/scenario.json",
    "--graph-json",
    "/graph/graph.json",
    "--source-root",
    "/source",
    "--output-dir",
    "/run",
    "--methods",
    opts.methods,
    "--hops",
    opts.hops,
    "--seed-modes",
    opts.seedModes,
    "--token-ceiling",
    String(opts.tokenCeiling),
    "--vector-top-k",
    String(opts.vectorTopK),
  ];

  const proc = spawnSync("docker", dockerArgs, {
    encoding: "utf-8",
    maxBuffer: 20 * 1024 * 1024,
  });

  if (proc.status !== 0) {
    fs.writeFileSync(
      path.join(runDir, "error.log"),
      `EXIT=${proc.status}\nSTDOUT:\n${proc.stdout}\nSTDERR:\n${proc.stderr}\n`,
      "utf-8"
    );
    console.error(proc.stderr || proc.stdout);
    process.exit(proc.status ?? 1);
  }

  const manifestPath = path.join(runDir, "prepare_manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  const verify = verifyPreparedOutputs(runDir, manifest);
  fs.writeFileSync(
    path.join(runDir, "verify_invariants.json"),
    JSON.stringify(verify, null, 2) + "\n",
    "utf-8"
  );
  if (!verify.valid) {
    console.error("Invariant verification FAILED:", JSON.stringify(verify.errors, null, 2));
    process.exit(2);
  }

  const repoHead = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).trim();
  const repoStatus = execFileSync("git", ["-C", REPO_ROOT, "status", "--short"], {
    encoding: "utf-8",
  })
    .split(/\r?\n/)
    .filter(Boolean);

  const provenance = {
    schema: "code-graphrag-unified-provenance/2",
    run_id: runId,
    timestamp_utc: new Date().toISOString(),
    case_id: scenario.case_id,
    system,
    repo_head: repoHead,
    repo_status_lines: repoStatus.length,
    python_image: opts.pythonImage,
    python_image_id: imageId,
    graph_run_dir: path.relative(REPO_ROOT, graphRunDir).replace(/\\/g, "/"),
    graph_json_sha256: sha256File(graphJsonPath),
    source_checkout_dir: path.relative(REPO_ROOT, sourceCheckoutDir).replace(/\\/g, "/"),
    source_commit_sha: PINNED_SHAS[system],
    cli_options: {
      methods: opts.methods,
      hops: opts.hops,
      seed_modes: opts.seedModes,
      token_ceiling: opts.tokenCeiling,
      vector_top_k: opts.vectorTopK,
    },
    invariants_verified: true,
    note_mutable_excluded_from_checksums: ["chroma-db"],
  };
  fs.writeFileSync(
    path.join(runDir, "provenance.json"),
    JSON.stringify(provenance, null, 2) + "\n",
    "utf-8"
  );

  const files = walkFilesForChecksums(runDir);
  const checksumLines = files.map(({ full, rel }) => `${sha256File(full)}  ${rel}`);
  fs.writeFileSync(path.join(runDir, "checksums.sha256"), checksumLines.join("\n") + "\n", "utf-8");

  console.log(
    JSON.stringify(
      {
        status: "ok",
        run_id: runId,
        run_dir: path.relative(REPO_ROOT, runDir).replace(/\\/g, "/"),
        case_id: scenario.case_id,
        system,
        chunk_count: manifest.index_stats.chunk_count,
        request_count: verify.requestCount,
        b1_count: verify.b1Count,
        checksummed_files: files.length,
        seed_modes: Object.fromEntries(
          Object.entries(manifest.seed_results).map(([k, v]) => [
            k,
            {
              selected_seed_id: v.selected_seed_id,
              diagnostics: v.localization_diagnostics ?? null,
            },
          ])
        ),
        token_audit: manifest.token_audit,
      },
      null,
      2
    )
  );
}

async function runInfer(opts) {
  if (!opts.confirmSend) {
    throw new Error("Refusing to call remote LLM without explicit --confirm-send flag.");
  }
  const prepareManifestPath = path.join(opts.prepareRun, "prepare_manifest.json");
  if (!fs.existsSync(prepareManifestPath)) {
    throw new Error(`prepare_manifest.json not found in ${opts.prepareRun}`);
  }
  const prepareManifest = JSON.parse(fs.readFileSync(prepareManifestPath, "utf-8"));
  if (prepareManifest.labels_read !== false) {
    throw new Error(`Refusing inference: prepare_manifest.labels_read !== false`);
  }

  const allLlmArtifacts = (prepareManifest.artifacts ?? []).filter((a) => a.kind === "llm_request");
  const selectedArtifacts = opts.configs
    ? allLlmArtifacts.filter((a) => opts.configs.includes(a.config_id))
    : allLlmArtifacts;
  if (selectedArtifacts.length === 0) {
    throw new Error(
      `No matching llm_request artifacts found in ${opts.prepareRun}` +
        (opts.configs ? ` for --configs ${opts.configs.join(",")}` : "")
    );
  }

  const { apiKey, source: apiKeySource } = resolveApiKey({
    provider: opts.provider,
    apiKeyEnv: opts.apiKeyEnv,
  });

  const runId = makeRunId();
  const runDir = path.join(opts.outBase, runId);
  const resultsDir = path.join(runDir, "results");
  fs.mkdirSync(resultsDir, { recursive: true });

  const records = [];
  let passedCount = 0;
  let failedCount = 0;
  let callIndex = 0;

  for (const art of selectedArtifacts) {
    const reqPath = path.join(opts.prepareRun, art.file);
    const reqObj = JSON.parse(fs.readFileSync(reqPath, "utf-8"));

    for (let rep = 1; rep <= opts.repetitions; rep += 1) {
      if (callIndex > 0 && opts.pacingMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, opts.pacingMs));
      }
      callIndex += 1;
      const repTag = opts.repetitions > 1 ? `__rep-${rep}` : "";
      const outPrefix = `${art.config_id}${repTag}`;
      const outcome = await runLlmRequest(reqObj, {
        provider: opts.provider,
        model: opts.model,
        apiKey,
        apiKeySource,
        confirmSend: true,
        temperature: opts.temperature,
        maxOutputTokens: opts.maxOutputTokens,
        thinkingBudget: opts.thinkingBudget,
        baseUrl: opts.baseUrl,
        timeoutMs: opts.timeoutMs,
        maxRetries: opts.maxRetries,
      });

      const rawPath = path.join(resultsDir, `${outPrefix}.raw_response.json`);
      fs.writeFileSync(
        rawPath,
        JSON.stringify(
          {
            config_id: art.config_id,
            repetition: rep,
            request_sha256: reqObj.request_sha256,
            status: outcome.status,
            provider: outcome.provider,
            requested_model: outcome.requested_model,
            returned_model: outcome.returned_model ?? null,
            provider_response_id: outcome.provider_response_id ?? null,
            finish_reason: outcome.finish_reason ?? null,
            http_status: outcome.http_status ?? null,
            total_elapsed_ms: outcome.total_elapsed_ms,
            attempt_count: outcome.attempt_count,
            attempts: outcome.attempts,
            usage: outcome.usage ?? null,
            error: outcome.error ?? null,
            raw_response: outcome.raw_response ?? null,
          },
          null,
          2
        ) + "\n",
        "utf-8"
      );

      let predRel = null;
      if (outcome.prediction !== null) {
        const predPath = path.join(resultsDir, `${outPrefix}.prediction.json`);
        fs.writeFileSync(predPath, JSON.stringify(outcome.prediction, null, 2) + "\n", "utf-8");
        predRel = `results/${outPrefix}.prediction.json`;
      }

      let valRel = null;
      if (outcome.validation !== null) {
        const valPath = path.join(resultsDir, `${outPrefix}.validation.json`);
        fs.writeFileSync(valPath, JSON.stringify(outcome.validation, null, 2) + "\n", "utf-8");
        valRel = `results/${outPrefix}.validation.json`;
      }

      if (outcome.valid) passedCount += 1;
      else failedCount += 1;

      records.push({
        config_id: art.config_id,
        method: art.method,
        seed_mode: art.seed_mode,
        max_hops: art.max_hops,
        repetition: rep,
        request_file: art.file,
        request_sha256: reqObj.request_sha256,
        status: outcome.status,
        valid: outcome.valid,
        attempt_count: outcome.attempt_count,
        total_elapsed_ms: outcome.total_elapsed_ms,
        returned_model: outcome.returned_model ?? null,
        usage: outcome.usage ?? null,
        error: outcome.error ?? null,
        raw_response_file: `results/${outPrefix}.raw_response.json`,
        prediction_file: predRel,
        validation_file: valRel,
        validation_metrics: outcome.validation?.metrics ?? null,
        validation_error_count: outcome.validation?.errors?.length ?? null,
      });
    }
  }

  const inferManifest = {
    schema: "code-graphrag-unified-infer/2",
    status: failedCount === 0 ? "ok" : "completed_with_failures",
    run_id: runId,
    case_id: prepareManifest.case_id,
    system: prepareManifest.system,
    commit_sha: prepareManifest.commit_sha,
    prepare_run_dir: path.relative(REPO_ROOT, opts.prepareRun).replace(/\\/g, "/"),
    prepare_manifest_sha256: sha256File(prepareManifestPath),
    provider: opts.provider,
    requested_model: opts.model,
    api_key_source: apiKeySource,
    temperature: opts.temperature,
    max_output_tokens: opts.maxOutputTokens,
    repetitions: opts.repetitions,
    total_calls: records.length,
    passed_count: passedCount,
    failed_count: failedCount,
    b1_reference_artifacts: (prepareManifest.artifacts ?? []).filter(
      (a) => a.kind === "deterministic_prediction"
    ),
    results: records,
    labels_read: false,
  };
  fs.writeFileSync(
    path.join(runDir, "infer_manifest.json"),
    JSON.stringify(inferManifest, null, 2) + "\n",
    "utf-8"
  );

  const repoHead = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).trim();
  const provenance = {
    schema: "code-graphrag-unified-infer-provenance/2",
    run_id: runId,
    timestamp_utc: new Date().toISOString(),
    repo_head: repoHead,
    node_version: process.version,
    prepare_run_dir: inferManifest.prepare_run_dir,
    prepare_manifest_sha256: inferManifest.prepare_manifest_sha256,
    provider: opts.provider,
    requested_model: opts.model,
    api_key_source: apiKeySource,
    credentials_logged: false,
  };
  fs.writeFileSync(
    path.join(runDir, "provenance.json"),
    JSON.stringify(provenance, null, 2) + "\n",
    "utf-8"
  );

  const files = walkFilesForChecksums(runDir);
  const checksumLines = files.map(({ full, rel }) => `${sha256File(full)}  ${rel}`);
  fs.writeFileSync(path.join(runDir, "checksums.sha256"), checksumLines.join("\n") + "\n", "utf-8");

  console.log(
    JSON.stringify(
      {
        status: inferManifest.status,
        run_id: runId,
        run_dir: path.relative(REPO_ROOT, runDir).replace(/\\/g, "/"),
        case_id: inferManifest.case_id,
        provider: opts.provider,
        requested_model: opts.model,
        total_calls: records.length,
        passed_count: passedCount,
        failed_count: failedCount,
        checksummed_files: files.length,
        results_summary: records.map((r) => ({
          config_id: r.config_id,
          rep: r.repetition,
          status: r.status,
          valid: r.valid,
          attempts: r.attempt_count,
          elapsed_ms: r.total_elapsed_ms,
          usage: r.usage,
          error: r.error,
        })),
      },
      null,
      2
    )
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.command === "prepare") {
    runPrepare(opts);
  } else {
    await runInfer(opts);
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
