#!/usr/bin/env node
/**
 * Official Held-Out Experiment Campaign & 3-Axis Ablation Orchestrator (Milestone M8).
 *
 * Scientific invariants (AGENTS.md):
 * - ALWAYS verifies `benchmark/v1/BENCHMARK_LOCK.sha256` strictly before running any `test` split.
 * - Requires `--confirm-budget` before sending any remote LLM requests (supports `--dry-run`).
 * - Creates an immutable `handoff-out/campaign/<runId>/` folder with `campaign_manifest.json`,
 *   `campaign_progress.jsonl`, `provenance.json`, and `checksums.sha256`. Never modifies old runs.
 * - Supports read-only `--reuse-campaign <PREV_CAMPAIGN_DIR>` to carry forward already-completed
 *   immutable `prepare` / `infer` run references into a NEW campaign folder without mutating history.
 * - Compatible 1-to-1 with `node scripts/run_evaluation.mjs --campaign-run <CAMPAIGN_DIR>`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const MAIN_CONFIGS = [
  "B4_vector_rag__seed-known__hop-na",
  "B5_code_graphrag__seed-known__hop-3",
];

const ABLATION_CONFIGS = [
  "B5_code_graphrag__seed-known__hop-1",
  "B5_code_graphrag__seed-known__hop-2",
  "B5_topology_only__seed-known__hop-3",
  "B4_vector_rag__seed-semantic__hop-na",
  "B5_code_graphrag__seed-semantic__hop-3",
];

function makeRunId() {
  const iso = new Date().toISOString().replace(/[-:.]/g, "");
  return `${iso}-${crypto.randomUUID().slice(0, 8)}`;
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function walkFilesForChecksums(rootDir, relPrefix = "", out = []) {
  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name === "checksums.sha256") continue;
    const full = path.join(rootDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) walkFilesForChecksums(full, rel, out);
    else if (ent.isFile()) out.push({ full, rel });
  }
  return out;
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage:\n" +
        "  node scripts/run_experiment_campaign.mjs --benchmark benchmark/v1 --split test \\\n" +
        "    --lock-file benchmark/v1/BENCHMARK_LOCK.sha256 [--provider gemini] \\\n" +
        "    [--model gemini-3.5-flash-lite] [--main-reps 3] [--ablation-reps 1] \\\n" +
        "    [--token-ceiling 10000] [--vector-top-k 40] [--temperature 0] \\\n" +
        "    [--max-retries 8] [--pacing-ms 3500] [--cases ID1,ID2] \\\n" +
        "    [--skip-ablations] [--reuse-campaign PREV_DIR] [--dry-run] [--confirm-budget]"
    );
    process.exit(0);
  }

  const opts = {
    benchmarkDir: path.join(REPO_ROOT, "benchmark", "v1"),
    split: "test",
    lockFile: null,
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    mainReps: 3,
    ablationReps: 1,
    tokenCeiling: 10000,
    vectorTopK: 40,
    temperature: 0,
    maxOutputTokens: 8192,
    maxRetries: 8,
    pacingMs: 3500,
    timeoutMs: 90000,
    cases: null,
    skipAblations: false,
    reuseCampaign: null,
    dryRun: false,
    confirmBudget: false,
    outBase: path.join(REPO_ROOT, "handoff-out", "campaign"),
  };

  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return args[i];
    };
    if (flag === "--benchmark") opts.benchmarkDir = path.resolve(next());
    else if (flag === "--split") opts.split = next();
    else if (flag === "--lock-file") opts.lockFile = path.resolve(next());
    else if (flag === "--provider") opts.provider = next();
    else if (flag === "--model") opts.model = next();
    else if (flag === "--main-reps") opts.mainReps = Number.parseInt(next(), 10);
    else if (flag === "--ablation-reps") opts.ablationReps = Number.parseInt(next(), 10);
    else if (flag === "--token-ceiling") opts.tokenCeiling = Number.parseInt(next(), 10);
    else if (flag === "--vector-top-k") opts.vectorTopK = Number.parseInt(next(), 10);
    else if (flag === "--temperature") opts.temperature = Number.parseFloat(next());
    else if (flag === "--max-output-tokens") opts.maxOutputTokens = Number.parseInt(next(), 10);
    else if (flag === "--max-retries") opts.maxRetries = Number.parseInt(next(), 10);
    else if (flag === "--pacing-ms") opts.pacingMs = Number.parseInt(next(), 10);
    else if (flag === "--timeout-ms") opts.timeoutMs = Number.parseInt(next(), 10);
    else if (flag === "--cases") opts.cases = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (flag === "--skip-ablations") opts.skipAblations = true;
    else if (flag === "--reuse-campaign") opts.reuseCampaign = path.resolve(next());
    else if (flag === "--dry-run") opts.dryRun = true;
    else if (flag === "--confirm-budget") opts.confirmBudget = true;
    else if (flag === "--out-base") opts.outBase = path.resolve(next());
    else throw new Error(`Unknown CLI flag: ${flag}`);
  }

  if (!opts.lockFile) {
    opts.lockFile = path.join(opts.benchmarkDir, "BENCHMARK_LOCK.sha256");
  }
  if (!["dev", "test", "all"].includes(opts.split)) {
    throw new Error(`Invalid --split '${opts.split}'. Expected dev, test, or all.`);
  }
  if (!Number.isInteger(opts.mainReps) || opts.mainReps < 1 || opts.mainReps > 10) {
    throw new Error(`Invalid --main-reps: ${opts.mainReps}`);
  }
  if (!Number.isInteger(opts.ablationReps) || opts.ablationReps < 1 || opts.ablationReps > 10) {
    throw new Error(`Invalid --ablation-reps: ${opts.ablationReps}`);
  }
  return opts;
}

function verifyBenchmarkLock(opts) {
  if (!fs.existsSync(opts.lockFile)) {
    throw new Error(`Benchmark lock file not found: ${opts.lockFile}`);
  }
  const proc = spawnSync(
    "node",
    [
      path.join(REPO_ROOT, "scripts", "verify_benchmark_v1.mjs"),
      "--benchmark",
      opts.benchmarkDir,
      "--strict",
      "--verify-lock",
    ],
    { encoding: "utf-8" }
  );
  if (proc.status !== 0) {
    throw new Error(
      `Benchmark SHA-256 lock verification FAILED (exit ${proc.status}):\n${proc.stderr || proc.stdout}`
    );
  }
  const parsed = JSON.parse(proc.stdout);
  const actualLockSha = sha256File(opts.lockFile);
  if (parsed.lock_sha256 !== actualLockSha) {
    throw new Error(`Lock file SHA-256 mismatch: expected ${parsed.lock_sha256}, got ${actualLockSha}`);
  }
  return parsed;
}

function loadScenarios(opts) {
  const scenariosRoot = path.join(opts.benchmarkDir, "scenarios");
  const caseDirs = fs
    .readdirSync(scenariosRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const out = [];
  for (const cid of caseDirs) {
    const scPath = path.join(scenariosRoot, cid, "scenario.json");
    if (!fs.existsSync(scPath)) continue;
    const sc = JSON.parse(fs.readFileSync(scPath, "utf-8"));
    if (opts.split !== "all" && sc.split !== opts.split) continue;
    if (opts.cases && !opts.cases.includes(sc.case_id)) continue;
    out.push({
      case_id: sc.case_id,
      system: sc.system,
      split: sc.split,
      change_category: sc.change_category,
      max_structural_hop: sc.max_structural_hop,
      scenario_file: path.relative(REPO_ROOT, scPath).replace(/\\/g, "/"),
      scenario_abs: scPath,
    });
  }
  if (out.length === 0) {
    throw new Error(`No scenarios matched split='${opts.split}'` + (opts.cases ? ` cases=${opts.cases.join(",")}` : ""));
  }
  return out;
}

function loadReuseMap(reuseDir) {
  const prepByCase = new Map();
  const inferByKey = new Map(); // key = `${case_id}::${group}`
  if (!reuseDir) return { prepByCase, inferByKey };
  const manifestPath = path.join(reuseDir, "campaign_manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`--reuse-campaign manifest not found: ${manifestPath}`);
  }
  const prev = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  for (const p of prev.prepare_runs ?? []) {
    if (p.status === "ok" && p.run_dir && fs.existsSync(path.join(REPO_ROOT, p.run_dir, "prepare_manifest.json"))) {
      prepByCase.set(p.case_id, p);
    }
  }
  for (const r of prev.infer_runs ?? []) {
    const key = `${r.case_id}::${r.group}`;
    const imPath = path.join(REPO_ROOT, r.run_dir, "infer_manifest.json");
    if (!fs.existsSync(imPath)) continue;
    const im = JSON.parse(fs.readFileSync(imPath, "utf-8"));
    // Only reuse if zero infrastructure failures (validation failures are real model outputs, kept intact unless re-run)
    const hasInfraFail = (im.results ?? []).some((x) => x.status === "failed_infrastructure");
    if (!hasInfraFail) {
      inferByKey.set(key, r);
    }
  }
  return { prepByCase, inferByKey };
}

function parseLastJsonObject(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    return null;
  }
}

function gitMeta() {
  let head = "unknown";
  let status = "";
  try {
    head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf-8" }).trim();
    status = execFileSync("git", ["status", "--short"], { cwd: REPO_ROOT, encoding: "utf-8" }).trim();
  } catch {
    // Non-fatal fallback if git unavailable
  }
  return { git_head: head, git_status_short: status };
}

function main() {
  const opts = parseArgs(process.argv);
  const lockInfo = verifyBenchmarkLock(opts);
  const scenarios = loadScenarios(opts);
  const reuse = loadReuseMap(opts.reuseCampaign);

  const plannedMainCalls = scenarios.length * MAIN_CONFIGS.length * opts.mainReps;
  const plannedAblationCalls = opts.skipAblations
    ? 0
    : scenarios.length * ABLATION_CONFIGS.length * opts.ablationReps;
  const plannedTotalCalls = plannedMainCalls + plannedAblationCalls;

  const planSummary = {
    benchmark_dir: path.relative(REPO_ROOT, opts.benchmarkDir).replace(/\\/g, "/"),
    lock_sha256: lockInfo.lock_sha256,
    locked_files: lockInfo.locked_files,
    split: opts.split,
    case_count: scenarios.length,
    cases: scenarios.map((s) => s.case_id),
    provider: opts.provider,
    model: opts.model,
    temperature: opts.temperature,
    token_ceiling: opts.tokenCeiling,
    vector_top_k: opts.vectorTopK,
    pacing_ms: opts.pacingMs,
    max_retries: opts.maxRetries,
    main_configs: MAIN_CONFIGS,
    main_reps: opts.mainReps,
    ablation_configs: opts.skipAblations ? [] : ABLATION_CONFIGS,
    ablation_reps: opts.skipAblations ? 0 : opts.ablationReps,
    planned_main_llm_calls: plannedMainCalls,
    planned_ablation_llm_calls: plannedAblationCalls,
    planned_total_llm_calls: plannedTotalCalls,
    reusable_prepare_runs: reuse.prepByCase.size,
    reusable_infer_runs: reuse.inferByKey.size,
  };

  if (opts.dryRun) {
    console.log(JSON.stringify({ status: "dry_run_ok", plan: planSummary }, null, 2));
    return;
  }

  if (!opts.confirmBudget) {
    console.error(
      `Refusing to execute ${plannedTotalCalls} remote LLM calls on split='${opts.split}' without --confirm-budget.\n` +
        `Re-run with --dry-run to inspect the plan or add --confirm-budget to execute.`
    );
    process.exit(2);
  }

  const runId = makeRunId();
  const campaignDir = path.join(opts.outBase, runId);
  fs.mkdirSync(campaignDir, { recursive: true });
  const progressPath = path.join(campaignDir, "campaign_progress.jsonl");

  const logEvent = (ev) => {
    const line = JSON.stringify({ ts_utc: new Date().toISOString(), ...ev });
    fs.appendFileSync(progressPath, line + "\n", "utf-8");
    console.error(`[M8 ${ev.stage}] ${ev.case_id ?? "campaign"} ${ev.group ?? ""} -> ${ev.status}${ev.detail ? ` (${ev.detail})` : ""}`);
  };

  const campaignStartedAt = Date.now();
  logEvent({ stage: "init", status: "started", detail: `${scenarios.length} cases, ${plannedTotalCalls} planned calls` });

  const prepareRuns = [];
  const inferRuns = [];
  const telemetry = {
    total_prepare_runs: 0,
    reused_prepare_runs: 0,
    total_index_elapsed_ms: 0,
    total_infer_runs: 0,
    reused_infer_runs: 0,
    total_llm_calls: 0,
    passed_validation_calls: 0,
    failed_validation_calls: 0,
    failed_infrastructure_calls: 0,
    other_failed_calls: 0,
    total_prompt_tokens: 0,
    total_candidate_tokens: 0,
    total_tokens: 0,
    total_llm_elapsed_ms: 0,
  };

  const recordInferTelemetry = (inferDirRel, reused) => {
    const im = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, inferDirRel, "infer_manifest.json"), "utf-8"));
    telemetry.total_infer_runs += 1;
    if (reused) telemetry.reused_infer_runs += 1;
    for (const r of im.results ?? []) {
      telemetry.total_llm_calls += 1;
      if (r.valid === true) telemetry.passed_validation_calls += 1;
      else if (r.status === "failed_validation") telemetry.failed_validation_calls += 1;
      else if (r.status === "failed_infrastructure") telemetry.failed_infrastructure_calls += 1;
      else telemetry.other_failed_calls += 1;

      telemetry.total_llm_elapsed_ms += Number(r.total_elapsed_ms || 0);
      if (r.usage) {
        telemetry.total_prompt_tokens += Number(r.usage.promptTokenCount || 0);
        telemetry.total_candidate_tokens += Number(r.usage.candidatesTokenCount || 0);
        telemetry.total_tokens += Number(r.usage.totalTokenCount || 0);
      }
    }
    return im;
  };

  for (const sc of scenarios) {
    // 1. Prepare stage (all methods B1,B4,B5,B5_topology_only x hops 1,2,3 x known,semantic)
    let prepEntry = reuse.prepByCase.get(sc.case_id);
    if (prepEntry) {
      const pm = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, prepEntry.run_dir, "prepare_manifest.json"), "utf-8"));
      telemetry.total_prepare_runs += 1;
      telemetry.reused_prepare_runs += 1;
      telemetry.total_index_elapsed_ms += Number(pm.index_stats?.index_elapsed_ms || 0);
      prepareRuns.push({ ...prepEntry, reused: true });
      logEvent({ stage: "prepare", case_id: sc.case_id, status: "reused", detail: prepEntry.run_dir });
    } else {
      const prepArgs = [
        path.join(REPO_ROOT, "scripts", "run_unified_pipeline.mjs"),
        "prepare",
        "--scenario-file",
        sc.scenario_abs,
        "--methods",
        "B1,B4,B5,B5_topology_only",
        "--hops",
        "1,2,3",
        "--seed-modes",
        "known,semantic",
        "--token-ceiling",
        String(opts.tokenCeiling),
        "--vector-top-k",
        String(opts.vectorTopK),
      ];
      const prepStart = Date.now();
      const proc = spawnSync("node", prepArgs, { cwd: REPO_ROOT, encoding: "utf-8", maxBuffer: 20 * 1024 * 1024 });
      const prepElapsed = Date.now() - prepStart;
      if (proc.status !== 0) {
        logEvent({ stage: "prepare", case_id: sc.case_id, status: "failed", detail: (proc.stderr || proc.stdout).slice(0, 400) });
        throw new Error(`Prepare FAILED for ${sc.case_id} (exit ${proc.status}):\n${proc.stderr || proc.stdout}`);
      }
      const parsed = parseLastJsonObject(proc.stdout);
      if (!parsed || !parsed.run_dir) {
        throw new Error(`Could not parse prepare stdout JSON for ${sc.case_id}:\n${proc.stdout}`);
      }
      const pm = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, parsed.run_dir, "prepare_manifest.json"), "utf-8"));
      telemetry.total_prepare_runs += 1;
      telemetry.total_index_elapsed_ms += Number(pm.index_stats?.index_elapsed_ms || 0);
      prepEntry = {
        case_id: sc.case_id,
        system: sc.system,
        split: sc.split,
        status: "ok",
        run_id: parsed.run_id,
        run_dir: parsed.run_dir,
        chunk_count: parsed.chunk_count,
        index_elapsed_ms: pm.index_stats?.index_elapsed_ms ?? null,
        wall_elapsed_ms: prepElapsed,
        reused: false,
      };
      prepareRuns.push(prepEntry);
      logEvent({ stage: "prepare", case_id: sc.case_id, status: "ok", detail: `${parsed.run_dir} (${prepElapsed}ms)` });
    }

    // 2. Infer groups: Main (R=mainReps) + Ablation (R=ablationReps)
    const groups = [
      { group: "main", configs: MAIN_CONFIGS, reps: opts.mainReps },
      ...(opts.skipAblations ? [] : [{ group: "ablation", configs: ABLATION_CONFIGS, reps: opts.ablationReps }]),
    ];

    for (const g of groups) {
      const reuseKey = `${sc.case_id}::${g.group}`;
      const reusedInfer = reuse.inferByKey.get(reuseKey);
      if (reusedInfer) {
        const im = recordInferTelemetry(reusedInfer.run_dir, true);
        inferRuns.push({
          ...reusedInfer,
          reused: true,
          passed_count: im.passed_count,
          failed_count: im.failed_count,
          total_calls: im.total_calls,
        });
        logEvent({
          stage: "infer",
          case_id: sc.case_id,
          group: g.group,
          status: "reused",
          detail: `${reusedInfer.run_dir} (${im.passed_count}/${im.total_calls} valid)`,
        });
        continue;
      }

      const inferArgs = [
        path.join(REPO_ROOT, "scripts", "run_unified_pipeline.mjs"),
        "infer",
        "--prepare-run",
        path.join(REPO_ROOT, prepEntry.run_dir),
        "--provider",
        opts.provider,
        "--model",
        opts.model,
        "--configs",
        g.configs.join(","),
        "--repetitions",
        String(g.reps),
        "--temperature",
        String(opts.temperature),
        "--max-output-tokens",
        String(opts.maxOutputTokens),
        "--max-retries",
        String(opts.maxRetries),
        "--pacing-ms",
        String(opts.pacingMs),
        "--timeout-ms",
        String(opts.timeoutMs),
        "--confirm-send",
      ];
      const inferStart = Date.now();
      const proc = spawnSync("node", inferArgs, { cwd: REPO_ROOT, encoding: "utf-8", maxBuffer: 30 * 1024 * 1024 });
      const inferElapsed = Date.now() - inferStart;
      const parsed = parseLastJsonObject(proc.stdout);
      if (!parsed || !parsed.run_dir) {
        logEvent({
          stage: "infer",
          case_id: sc.case_id,
          group: g.group,
          status: "fatal_error",
          detail: (proc.stderr || proc.stdout).slice(0, 400),
        });
        throw new Error(
          `Infer crashed without manifest for ${sc.case_id} (${g.group}), exit ${proc.status}:\n${proc.stderr || proc.stdout}`
        );
      }

      const im = recordInferTelemetry(parsed.run_dir, false);
      const entry = {
        case_id: sc.case_id,
        system: sc.system,
        split: sc.split,
        group: g.group,
        configs: g.configs,
        repetitions: g.reps,
        run_id: parsed.run_id,
        run_dir: parsed.run_dir,
        prepare_run_dir: prepEntry.run_dir,
        status: im.status,
        total_calls: im.total_calls,
        passed_count: im.passed_count,
        failed_count: im.failed_count,
        wall_elapsed_ms: inferElapsed,
        reused: false,
      };
      inferRuns.push(entry);
      logEvent({
        stage: "infer",
        case_id: sc.case_id,
        group: g.group,
        status: im.status,
        detail: `${parsed.run_dir} (${im.passed_count}/${im.total_calls} valid, ${inferElapsed}ms)`,
      });

      // Persist in-progress manifest snapshot inside this active run folder for crash recovery
      fs.writeFileSync(
        path.join(campaignDir, "campaign_manifest.json"),
        JSON.stringify(
          {
            schema: "code-graphrag-experiment-campaign/1",
            run_id: runId,
            status: "in_progress",
            created_utc: new Date().toISOString(),
            wall_elapsed_ms: Date.now() - campaignStartedAt,
            benchmark_lock: {
              lock_file: path.relative(REPO_ROOT, opts.lockFile).replace(/\\/g, "/"),
              lock_sha256: lockInfo.lock_sha256,
              locked_files: lockInfo.locked_files,
              verified_before_run: true,
            },
            plan: planSummary,
            telemetry,
            prepare_runs: prepareRuns,
            infer_runs: inferRuns,
            labels_read: false,
          },
          null,
          2
        ) + "\n",
        "utf-8"
      );

      // Gentle inter-group pacing before next subprocess
      if (opts.pacingMs > 0) {
        const until = Date.now() + opts.pacingMs;
        while (Date.now() < until) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(250, until - Date.now()));
        }
      }
    }
  }

  const totalWallMs = Date.now() - campaignStartedAt;
  const campaignManifest = {
    schema: "code-graphrag-experiment-campaign/1",
    run_id: runId,
    status:
      telemetry.failed_infrastructure_calls === 0 && telemetry.other_failed_calls === 0
        ? telemetry.failed_validation_calls === 0
          ? "ok"
          : "completed_with_validation_failures"
        : "completed_with_infrastructure_failures",
    created_utc: new Date().toISOString(),
    wall_elapsed_ms: totalWallMs,
    benchmark_lock: {
      lock_file: path.relative(REPO_ROOT, opts.lockFile).replace(/\\/g, "/"),
      lock_sha256: lockInfo.lock_sha256,
      locked_files: lockInfo.locked_files,
      verified_before_run: true,
    },
    plan: planSummary,
    telemetry,
    prepare_runs: prepareRuns,
    infer_runs: inferRuns,
    labels_read: false,
  };
  fs.writeFileSync(
    path.join(campaignDir, "campaign_manifest.json"),
    JSON.stringify(campaignManifest, null, 2) + "\n",
    "utf-8"
  );

  const provenance = {
    schema: "code-graphrag-provenance/1",
    stage: "experiment_campaign_m8",
    run_id: runId,
    created_utc: new Date().toISOString(),
    node_version: process.version,
    ...gitMeta(),
    cli_args: process.argv.slice(2),
    reused_from_campaign: opts.reuseCampaign
      ? path.relative(REPO_ROOT, opts.reuseCampaign).replace(/\\/g, "/")
      : null,
  };
  fs.writeFileSync(
    path.join(campaignDir, "provenance.json"),
    JSON.stringify(provenance, null, 2) + "\n",
    "utf-8"
  );

  const files = walkFilesForChecksums(campaignDir);
  const checksumLines = files.map((f) => `${sha256File(f.full)}  ${f.rel}`);
  fs.writeFileSync(path.join(campaignDir, "checksums.sha256"), checksumLines.join("\n") + "\n", "utf-8");

  logEvent({ stage: "complete", status: campaignManifest.status, detail: `wall=${totalWallMs}ms` });

  console.log(
    JSON.stringify(
      {
        status: campaignManifest.status,
        run_id: runId,
        run_dir: path.relative(REPO_ROOT, campaignDir).replace(/\\/g, "/"),
        lock_sha256: lockInfo.lock_sha256,
        wall_elapsed_ms: totalWallMs,
        telemetry,
        checksummed_files: files.length,
      },
      null,
      2
    )
  );
  if (telemetry.failed_infrastructure_calls > 0 || telemetry.other_failed_calls > 0) {
    process.exit(1);
  }
}

main();
