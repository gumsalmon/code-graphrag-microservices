#!/usr/bin/env node
/**
 * Quantitative Evaluation Orchestrator (`cia_scorer.py` + `ragas_evaluator.py`) (Milestone M7).
 *
 * Accepts one or more `--infer-run` directories (or a `--campaign-run` directory for M8),
 * automatically loads matching `B1` deterministic predictions from the linked `prepare_run_dir`,
 * verifies `BENCHMARK_LOCK.sha256` before evaluating any `test` split cases, executes Python
 * evaluation modules inside pinned `code-graphrag-env:py311`, and writes an immutable
 * `handoff-out/evaluation/<runId>/` directory with `cia_metrics.json`, `per_case_breakdown.csv`,
 * `ragas_metrics.json`, `provenance.json`, and `checksums.sha256`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEFAULT_GEMINI_MODEL, resolveApiKey } from "../pipeline/unified/llm_runner.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const LEGACY_DEV_CASE_ALIAS = {
  "dev-petclinic-p01": "PC-01",
  "dev-boutique-p04": "OB-01",
};

function makeRunId() {
  const iso = new Date().toISOString().replace(/[-:.]/g, "");
  return `${iso}-${crypto.randomUUID().slice(0, 8)}`;
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function parseArgs(argv) {
  const opts = {
    inferRuns: [],
    campaignRun: null,
    benchmarkDir: path.join(REPO_ROOT, "benchmark", "v1"),
    split: "dev",
    withRagas: false,
    withRagasLlm: false,
    configs: null,
    reps: null,
    judgeModel: DEFAULT_GEMINI_MODEL,
    judgeBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    pythonImage: "code-graphrag-env:py311",
    outBase: path.join(REPO_ROOT, "handoff-out", "evaluation"),
  };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return args[i];
    };
    if (flag === "--infer-run") {
      for (const p of next().split(",").map((s) => s.trim()).filter(Boolean)) {
        opts.inferRuns.push(path.resolve(p));
      }
    } else if (flag === "--campaign-run") opts.campaignRun = path.resolve(next());
    else if (flag === "--benchmark") opts.benchmarkDir = path.resolve(next());
    else if (flag === "--split") opts.split = next();
    else if (flag === "--with-ragas") opts.withRagas = true;
    else if (flag === "--with-ragas-llm") {
      opts.withRagas = true;
      opts.withRagasLlm = true;
    } else if (flag === "--judge-model") opts.judgeModel = next();
    else if (flag === "--configs") opts.configs = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (flag === "--reps") opts.reps = next().split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n));
    else if (flag === "--judge-base-url") opts.judgeBaseUrl = next();
    else if (flag === "--python-image") opts.pythonImage = next();
    else if (flag === "--out-base") opts.outBase = path.resolve(next());
    else throw new Error(`Unknown CLI flag: ${flag}`);
  }
  if (!opts.campaignRun && opts.inferRuns.length === 0) {
    throw new Error("Must specify --infer-run <PATH[,PATH2]> or --campaign-run <PATH>");
  }
  if (!["dev", "test", "all"].includes(opts.split)) {
    throw new Error(`Invalid --split '${opts.split}'. Expected dev, test, or all.`);
  }
  return opts;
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

function loadInferRunDirs(opts) {
  if (opts.campaignRun) {
    const manifestPath = path.join(opts.campaignRun, "campaign_manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`campaign_manifest.json not found in ${opts.campaignRun}`);
    }
    const cm = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    return (cm.infer_runs ?? []).map((r) => path.resolve(REPO_ROOT, r.run_dir));
  }
  return opts.inferRuns;
}

function main() {
  const opts = parseArgs(process.argv);

  // Strict lock check before evaluating any held-out `test` cases
  if (opts.split === "test" || opts.split === "all") {
    const lockCheck = spawnSync(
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
    if (lockCheck.status !== 0) {
      console.error("Benchmark SHA-256 lock check FAILED before evaluation:\n", lockCheck.stderr || lockCheck.stdout);
      process.exit(1);
    }
  }

  const labelsDir = path.join(opts.benchmarkDir, "labels");
  const labelsByCase = new Map();
  for (const fname of fs.readdirSync(labelsDir).filter((f) => f.endsWith(".labels.json")).sort()) {
    const lbl = JSON.parse(fs.readFileSync(path.join(labelsDir, fname), "utf-8"));
    labelsByCase.set(lbl.case_id, lbl);
  }

  const inferRunDirs = loadInferRunDirs(opts);
  const items = [];
  const includedB1Keys = new Set();

  for (const inferDir of inferRunDirs) {
    const imPath = path.join(inferDir, "infer_manifest.json");
    if (!fs.existsSync(imPath)) {
      throw new Error(`infer_manifest.json missing in ${inferDir}`);
    }
    const im = JSON.parse(fs.readFileSync(imPath, "utf-8"));
    const canonicalCaseId = LEGACY_DEV_CASE_ALIAS[im.case_id] ?? im.case_id;
    const lbl = labelsByCase.get(canonicalCaseId);
    if (!lbl) {
      throw new Error(`No benchmark label found for case_id '${im.case_id}' (mapped '${canonicalCaseId}')`);
    }
    if (opts.split !== "all" && lbl.split !== opts.split) {
      continue;
    }

    const prepDir = path.resolve(REPO_ROOT, im.prepare_run_dir);

    // 1. Add LLM inference results
    for (const r of im.results ?? []) {
      const repNum = r.repetition ?? 1;
      if (opts.configs && !opts.configs.includes(r.config_id)) continue;
      if (opts.reps && !opts.reps.includes(repNum)) continue;
      const reqObj = JSON.parse(fs.readFileSync(path.join(prepDir, r.request_file), "utf-8"));
      const predObj = r.prediction_file
        ? JSON.parse(fs.readFileSync(path.join(inferDir, r.prediction_file), "utf-8"))
        : null;
      items.push({
        config_key: r.config_id,
        method: r.method,
        seed_mode: r.seed_mode,
        max_hops: r.max_hops,
        case_id: canonicalCaseId,
        repetition: r.repetition ?? 1,
        valid: r.valid === true,
        validation_metrics: r.validation_metrics ?? null,
        prediction: predObj,
        request: reqObj,
        source_infer_run: path.relative(REPO_ROOT, inferDir).replace(/\\/g, "/"),
      });
    }

    // 2. Include matching deterministic B1 predictions from linked prepare_run_dir (deduplicated per case+config)
    for (const b1 of im.b1_reference_artifacts ?? []) {
      if (opts.configs && !opts.configs.includes(b1.config_id)) continue;
      const dedupKey = `${canonicalCaseId}::${b1.config_id}`;
      if (includedB1Keys.has(dedupKey)) continue;
      const b1File = path.join(prepDir, b1.file);
      if (!fs.existsSync(b1File)) continue;
      includedB1Keys.add(dedupKey);
      const b1Pred = JSON.parse(fs.readFileSync(b1File, "utf-8"));
      items.push({
        config_key: b1.config_id,
        method: b1.method,
        seed_mode: b1.seed_mode,
        max_hops: b1.max_hops,
        case_id: canonicalCaseId,
        repetition: 1,
        valid: true,
        validation_metrics: null,
        prediction: b1Pred,
        request: null,
        source_prepare_run: path.relative(REPO_ROOT, prepDir).replace(/\\/g, "/"),
      });
    }
  }

  if (items.length === 0) {
    throw new Error(`No evaluation items matched --split '${opts.split}'`);
  }

  const imageId = execFileSync("docker", ["image", "inspect", opts.pythonImage, "--format", "{{.Id}}"], {
    encoding: "utf-8",
  }).trim();

  const runId = makeRunId();
  const runDir = path.join(opts.outBase, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const inputManifestPath = path.join(runDir, "eval_input_bundle.json");
  fs.writeFileSync(
    inputManifestPath,
    JSON.stringify({ split: opts.split, item_count: items.length, items }, null, 2) + "\n",
    "utf-8"
  );

  // 1. Run deterministic multi-level CIA scorer offline (--network none)
  const ciaProc = spawnSync(
    "docker",
    [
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
      "/tmp:rw,size=128m",
      "-e",
      "PYTHONPATH=/work",
      "-w",
      "/work",
      "--mount",
      `type=bind,source=${path.join(REPO_ROOT, "evaluation")},target=/work/evaluation,readonly`,
      "--mount",
      `type=bind,source=${labelsDir},target=/labels,readonly`,
      "--mount",
      `type=bind,source=${runDir},target=/run`,
      opts.pythonImage,
      "python",
      "-m",
      "evaluation.cia_scorer",
      "--input-manifest",
      "/run/eval_input_bundle.json",
      "--labels-dir",
      "/labels",
      "--output-dir",
      "/run",
    ],
    { encoding: "utf-8", maxBuffer: 20 * 1024 * 1024 }
  );
  if (ciaProc.status !== 0) {
    console.error("cia_scorer FAILED:\n", ciaProc.stderr || ciaProc.stdout);
    process.exit(ciaProc.status ?? 1);
  }

  // 2. Run Ragas & Deterministic Retrieval/Faithfulness evaluator if requested
  if (opts.withRagas) {
    const dockerArgs = [
      "run",
      "--rm",
      ...(opts.withRagasLlm ? [] : ["--network", "none"]),
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--tmpfs",
      "/tmp:rw,size=256m",
      "-e",
      "PYTHONPATH=/work",
      "-w",
      "/work",
      "--mount",
      `type=bind,source=${path.join(REPO_ROOT, "evaluation")},target=/work/evaluation,readonly`,
      "--mount",
      `type=bind,source=${labelsDir},target=/labels,readonly`,
      "--mount",
      `type=bind,source=${runDir},target=/run`,
    ];

    const childEnv = { ...process.env };
    if (opts.withRagasLlm) {
      const { apiKey } = resolveApiKey({ provider: "gemini" });
      childEnv.RAGAS_JUDGE_API_KEY = apiKey;
      dockerArgs.push("-e", "RAGAS_JUDGE_API_KEY");
    }

    dockerArgs.push(
      opts.pythonImage,
      "python",
      "-m",
      "evaluation.ragas_evaluator",
      "--input-manifest",
      "/run/eval_input_bundle.json",
      "--labels-dir",
      "/labels",
      "--output-dir",
      "/run"
    );
    if (opts.withRagasLlm) {
      dockerArgs.push(
        "--run-ragas-llm",
        "--judge-model",
        opts.judgeModel,
        "--judge-base-url",
        opts.judgeBaseUrl
      );
    }

    const ragasProc = spawnSync("docker", dockerArgs, {
      encoding: "utf-8",
      env: childEnv,
      maxBuffer: 20 * 1024 * 1024,
    });
    if (ragasProc.status !== 0) {
      console.error("ragas_evaluator FAILED:\n", ragasProc.stderr || ragasProc.stdout);
      process.exit(ragasProc.status ?? 1);
    }
  }

  const repoHead = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).trim();
  const lockPath = path.join(opts.benchmarkDir, "BENCHMARK_LOCK.sha256");
  const provenance = {
    schema: "code-graphrag-evaluation-provenance/2",
    run_id: runId,
    timestamp_utc: new Date().toISOString(),
    repo_head: repoHead,
    python_image: opts.pythonImage,
    python_image_id: imageId,
    benchmark_dir: path.relative(REPO_ROOT, opts.benchmarkDir).replace(/\\/g, "/"),
    benchmark_lock_sha256: fs.existsSync(lockPath) ? sha256File(lockPath) : null,
    split: opts.split,
    with_ragas: opts.withRagas,
    with_ragas_llm: opts.withRagasLlm,
    judge_model: opts.withRagasLlm ? opts.judgeModel : null,
    infer_run_dirs: inferRunDirs.map((d) => path.relative(REPO_ROOT, d).replace(/\\/g, "/")),
    credentials_logged: false,
  };
  fs.writeFileSync(
    path.join(runDir, "provenance.json"),
    JSON.stringify(provenance, null, 2) + "\n",
    "utf-8"
  );

  // Remove heavy intermediate bundle? Keep it? Better: keep compact eval_input_bundle.json OR omit request text from checksum?
  // Keeping eval_input_bundle.json preserves 100% end-to-end provenance!
  const files = walkFilesForChecksums(runDir);
  const checksumLines = files.map(({ full, rel }) => `${sha256File(full)}  ${rel}`);
  fs.writeFileSync(path.join(runDir, "checksums.sha256"), checksumLines.join("\n") + "\n", "utf-8");

  const ciaMetrics = JSON.parse(fs.readFileSync(path.join(runDir, "cia_metrics.json"), "utf-8"));
  const ragasMetrics = opts.withRagas
    ? JSON.parse(fs.readFileSync(path.join(runDir, "ragas_metrics.json"), "utf-8"))
    : null;

  console.log(
    JSON.stringify(
      {
        status: "ok",
        run_id: runId,
        run_dir: path.relative(REPO_ROOT, runDir).replace(/\\/g, "/"),
        split: opts.split,
        total_scored_records: ciaMetrics.total_scored_records,
        checksummed_files: files.length,
        cia_summary_by_config: Object.fromEntries(
          Object.entries(ciaMetrics.summary_by_config).map(([k, v]) => [
            k,
            {
              count: v.overall.count,
              valid_rate: v.overall.valid_rate,
              method_micro_f1: v.overall.levels.method.micro.f1,
              method_macro_f1: v.overall.levels.method.macro.f1_mean,
              api_micro_f1: v.overall.levels.api.micro.f1,
              service_micro_f1: v.overall.levels.service.micro.f1,
              hop1_recall: v.overall.method_by_hop["1"].micro_recall,
              hop2_recall: v.overall.method_by_hop["2"].micro_recall,
              hop3_recall: v.overall.method_by_hop["3"].micro_recall,
              containment_specificity: v.overall.containment_specificity_micro,
            },
          ])
        ),
        ragas_summary: ragasMetrics?.summary_by_config ?? null,
      },
      null,
      2
    )
  );
}

main();
