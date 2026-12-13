/**
 * Read-only Data Loader for Unified M8–M9 Results & 18-Case Interactive Explorer.
 *
 * Scientific & security invariants (AGENTS.md):
 * - ZERO mock or hardcoded numbers: reads 100% real verified files from `docs/results/m9-heldout/`,
 *   `benchmark/v1/`, and (when locally available) immutable `handoff-out/` campaign & evaluation runs.
 * - Never touches `handoff-out/credentials/` or arbitrary user-supplied paths.
 * - Portable fallback: works cleanly on a fresh clone without `handoff-out/` by serving all 18
 *   scenarios, 5 verified tables, 4 PNG charts, and per-case error summaries from `docs/results/m9-heldout/`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const M9_RESULTS_DIR = path.join(REPO_ROOT, "docs", "results", "m9-heldout");
const BENCHMARK_DIR = path.join(REPO_ROOT, "benchmark", "v1");

export const ALLOWED_CHARTS = new Map([
  ["fig1_multilevel_f1_and_containment.png", path.join(M9_RESULTS_DIR, "fig1_multilevel_f1_and_containment.png")],
  ["fig2_hop_recall_decay.png", path.join(M9_RESULTS_DIR, "fig2_hop_recall_decay.png")],
  ["fig3_ablation_3axes.png", path.join(M9_RESULTS_DIR, "fig3_ablation_3axes.png")],
  ["fig4_system_and_ragas.png", path.join(M9_RESULTS_DIR, "fig4_system_and_ragas.png")],
]);

// Pinned official dev runs (from verified M5–M7 execution, used only when locally present)
const DEV_INFER_DIRS = {
  "PC-01": "handoff-out/unified-infer/20261208T015456997Z-3d1c0122",
  "PC-02": "handoff-out/unified-infer/20261207T162745077Z-329a12b2",
  "OB-01": "handoff-out/unified-infer/20261207T123414707Z-0d673db4",
  "OB-02": "handoff-out/unified-infer/20261208T023517582Z-b7bf7fc6",
};

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    const fields = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        fields.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    fields.push(cur);
    rows.push(fields);
  }
  return { headers: rows[0] ?? [], rows: rows.slice(1) };
}

function loadBenchmarkIndex() {
  const scenariosDir = path.join(BENCHMARK_DIR, "scenarios");
  const labelsDir = path.join(BENCHMARK_DIR, "labels");
  if (!fs.existsSync(scenariosDir)) return [];

  const caseIds = fs
    .readdirSync(scenariosDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^(PC|OB)-0[1-9]$/.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => {
      // Order PetClinic first (PC-01..09), then Online Boutique (OB-01..09)
      const [pa, na] = a.split("-");
      const [pb, nb] = b.split("-");
      if (pa !== pb) return pa === "PC" ? -1 : 1;
      return Number(na) - Number(nb);
    });

  const out = [];
  for (const cid of caseIds) {
    const sc = readJsonIfExists(path.join(scenariosDir, cid, "scenario.json"));
    const lbl = readJsonIfExists(path.join(labelsDir, `${cid}.labels.json`));
    if (!sc || !lbl) continue;
    out.push({
      case_id: sc.case_id,
      system: sc.system,
      split: sc.split,
      change_category: sc.change_category,
      max_structural_hop: sc.max_structural_hop,
      seed_id: sc.seed_id,
      change_description: sc.change_description,
      gold_counts: {
        methods: (lbl.impacted_methods ?? []).length,
        apis: (lbl.impacted_apis ?? []).length,
        services: (lbl.impacted_services ?? []).length,
        non_impacted_reachable: (lbl.structurally_reachable_non_impacted_methods ?? []).length,
      },
    });
  }
  return out;
}

export function loadUnifiedOverview() {
  const manifest = readJsonIfExists(path.join(M9_RESULTS_DIR, "manifest.json"));
  const errorSummary = readJsonIfExists(path.join(M9_RESULTS_DIR, "error_analysis_summary.json"));
  const provenance = readJsonIfExists(path.join(M9_RESULTS_DIR, "provenance.json"));
  const lockRaw = fs.existsSync(path.join(BENCHMARK_DIR, "BENCHMARK_LOCK.sha256"))
    ? fs.readFileSync(path.join(BENCHMARK_DIR, "BENCHMARK_LOCK.sha256"), "utf-8").trim().split(/\r?\n/).length
    : 0;

  const tables = {};
  if (manifest?.tables) {
    for (const [key, files] of Object.entries(manifest.tables)) {
      const csvPath = path.join(M9_RESULTS_DIR, files.csv);
      if (fs.existsSync(csvPath)) {
        tables[key] = parseCsv(fs.readFileSync(csvPath, "utf-8"));
      }
    }
  }

  const campaignPath = manifest?.sources?.campaign_run
    ? path.resolve(REPO_ROOT, manifest.sources.campaign_run, "campaign_manifest.json")
    : null;
  const campaign = readJsonIfExists(campaignPath);

  const charts = [...ALLOWED_CHARTS.keys()].map((name) => ({
    id: name.replace(/\.png$/, ""),
    filename: name,
    url: `/api/unified/charts/${name}`,
    exists: fs.existsSync(ALLOWED_CHARTS.get(name)),
  }));

  const cases = loadBenchmarkIndex();
  const perCaseSummary = errorSummary?.per_case_main_comparison ?? {};
  for (const c of cases) {
    c.m8_summary = perCaseSummary[c.case_id] ?? null;
  }

  return {
    schema: "code-graphrag-workbench-overview/1",
    m9_run_id: manifest?.run_id ?? null,
    sources: manifest?.sources ?? {},
    provenance: provenance ?? null,
    benchmark_locked_files: lockRaw,
    local_handoff_available: Boolean(campaign),
    campaign_telemetry: campaign?.telemetry ?? null,
    tables,
    charts,
    error_analysis: errorSummary
      ? {
          total_validation_failures: errorSummary.total_validation_failures,
          validation_failures_by_category: errorSummary.validation_failures_by_category,
          validation_failures_by_config: errorSummary.validation_failures_by_config,
          conditional_valid_only_by_config: errorSummary.conditional_valid_only_by_config,
          semantic_seed_localization: errorSummary.semantic_seed_localization,
        }
      : null,
    cases,
  };
}

function resolveInferDirsForCase(caseId, manifest) {
  const dirs = [];
  const campaignRel = manifest?.sources?.campaign_run;
  if (campaignRel) {
    const cm = readJsonIfExists(path.resolve(REPO_ROOT, campaignRel, "campaign_manifest.json"));
    if (cm?.infer_runs) {
      for (const ir of cm.infer_runs) {
        if (ir.case_id === caseId) {
          dirs.push({ group: ir.group, run_dir: ir.run_dir });
        }
      }
    }
  }
  if (dirs.length === 0 && Object.hasOwn(DEV_INFER_DIRS, caseId)) {
    const rel = DEV_INFER_DIRS[caseId];
    if (fs.existsSync(path.resolve(REPO_ROOT, rel, "infer_manifest.json"))) {
      dirs.push({ group: "dev", run_dir: rel });
    }
  }
  return dirs;
}

function computeCaseScores(prediction, label, valid) {
  if (!valid || !prediction) {
    const gm = label.impacted_methods ?? [];
    return {
      valid: false,
      method: { tp: 0, fp: 0, fn: gm.length, f1: 0, tp_ids: [], fp_ids: [], fn_ids: gm },
      api: { tp: 0, fp: 0, fn: (label.impacted_apis ?? []).length, f1: 0 },
      service: { tp: 0, fp: 0, fn: (label.impacted_services ?? []).length, f1: 0 },
    };
  }
  const scoreLvl = (items, goldList) => {
    const pred = new Set((items ?? []).filter((x) => x.behavioral_impact === "likely").map((x) => x.entity_id));
    const gold = new Set(goldList ?? []);
    const tpIds = [...pred].filter((id) => gold.has(id)).sort();
    const fpIds = [...pred].filter((id) => !gold.has(id)).sort();
    const fnIds = [...gold].filter((id) => !pred.has(id)).sort();
    if (gold.size === 0) {
      return {
        tp: 0,
        fp: fpIds.length,
        fn: 0,
        precision: fpIds.length === 0 ? 1 : 0,
        recall: 1,
        f1: fpIds.length === 0 ? 1 : 0,
        tp_ids: tpIds,
        fp_ids: fpIds,
        fn_ids: fnIds,
      };
    }
    const tp = tpIds.length;
    const fp = fpIds.length;
    const fn = fnIds.length;
    const p = tp + fp > 0 ? tp / (tp + fp) : 0;
    const r = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    return {
      tp,
      fp,
      fn,
      precision: Number(p.toFixed(4)),
      recall: Number(r.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      tp_ids: tpIds,
      fp_ids: fpIds,
      fn_ids: fnIds,
    };
  };
  return {
    valid: true,
    method: scoreLvl(prediction.method_impacts, label.impacted_methods),
    api: scoreLvl(prediction.api_impacts, label.impacted_apis),
    service: scoreLvl(prediction.service_impacts, label.impacted_services),
  };
}

export function loadUnifiedCase(caseId) {
  if (!/^(PC|OB)-0[1-9]$/.test(caseId)) {
    return null;
  }
  const scDir = path.join(BENCHMARK_DIR, "scenarios", caseId);
  const scenario = readJsonIfExists(path.join(scDir, "scenario.json"));
  const label = readJsonIfExists(path.join(BENCHMARK_DIR, "labels", `${caseId}.labels.json`));
  if (!scenario || !label) return null;

  const patchText = fs.existsSync(path.join(scDir, "change.patch"))
    ? fs.readFileSync(path.join(scDir, "change.patch"), "utf-8")
    : scenario.proposed_patch ?? "";
  const evidenceNotes = fs.existsSync(path.join(scDir, "evidence_notes.md"))
    ? fs.readFileSync(path.join(scDir, "evidence_notes.md"), "utf-8")
    : "";

  const manifest = readJsonIfExists(path.join(M9_RESULTS_DIR, "manifest.json"));
  const errorSummary = readJsonIfExists(path.join(M9_RESULTS_DIR, "error_analysis_summary.json"));
  const inferRefs = resolveInferDirsForCase(caseId, manifest);

  let prepareInfo = null;
  let witnessPaths = [];
  const sourceSnippets = {};
  const b1Predictions = {};
  const llmRuns = [];

  for (const ref of inferRefs) {
    const inferAbs = path.resolve(REPO_ROOT, ref.run_dir);
    const im = readJsonIfExists(path.join(inferAbs, "infer_manifest.json"));
    if (!im) continue;

    const prepAbs = path.resolve(REPO_ROOT, im.prepare_run_dir);
    if (!prepareInfo) {
      const pm = readJsonIfExists(path.join(prepAbs, "prepare_manifest.json"));
      if (pm) {
        prepareInfo = {
          run_dir: im.prepare_run_dir,
          token_ceiling: pm.token_ceiling,
          chunk_count: pm.index_stats?.chunk_count ?? null,
          index_elapsed_ms: pm.index_stats?.index_elapsed_ms ?? null,
          seed_results: pm.seed_results ?? {},
        };
      }
      // Load B1 deterministic predictions & extract witness paths / source excerpts from B5 hop-3 (or hop-2) request
      for (const b1 of im.b1_reference_artifacts ?? []) {
        const b1Obj = readJsonIfExists(path.join(prepAbs, b1.file));
        if (b1Obj) {
          b1Predictions[b1.config_id] = {
            config_id: b1.config_id,
            seed_mode: b1.seed_mode,
            max_hops: b1.max_hops,
            prediction: b1Obj,
            scores: computeCaseScores(b1Obj, label, true),
          };
        }
      }
      const prefB5 =
        readJsonIfExists(path.join(prepAbs, "configs", "B5_code_graphrag__seed-known__hop-3.request.json")) ??
        readJsonIfExists(path.join(prepAbs, "configs", "B5_code_graphrag__seed-known__hop-2.request.json"));
      if (prefB5) {
        witnessPaths = prefB5.supplied_witness_paths ?? [];
        for (const blk of prefB5.evidence_blocks ?? []) {
          if (blk.entity_id && !sourceSnippets[blk.entity_id]) {
            sourceSnippets[blk.entity_id] = {
              evidence_id: blk.evidence_id,
              kind: blk.kind,
              file: blk.file ?? null,
              line_start: blk.line_start ?? null,
              line_end: blk.line_end ?? null,
              text: blk.text ?? "",
            };
          } else if (blk.evidence_id === "E_GRAPH_CONTRACT" || blk.evidence_id === "E_PATCH") {
            sourceSnippets[blk.evidence_id] = {
              evidence_id: blk.evidence_id,
              kind: blk.kind,
              text: blk.text ?? "",
            };
          }
        }
      }
    }

    for (const r of im.results ?? []) {
      const predObj = r.prediction_file ? readJsonIfExists(path.join(inferAbs, r.prediction_file)) : null;
      const valObj = r.validation_file ? readJsonIfExists(path.join(inferAbs, r.validation_file)) : null;
      llmRuns.push({
        group: ref.group,
        infer_run_dir: ref.run_dir,
        config_id: r.config_id,
        method: r.method,
        seed_mode: r.seed_mode,
        max_hops: r.max_hops,
        repetition: r.repetition ?? 1,
        status: r.status,
        valid: r.valid === true,
        elapsed_ms: r.total_elapsed_ms ?? null,
        prompt_tokens: r.usage?.promptTokenCount ?? null,
        candidate_tokens: r.usage?.candidatesTokenCount ?? null,
        validation_errors: valObj?.errors ?? [],
        validation_metrics: r.validation_metrics ?? null,
        prediction: predObj,
        scores: computeCaseScores(predObj, label, r.valid === true),
      });
    }
  }

  return {
    schema: "code-graphrag-workbench-case/1",
    case_id: scenario.case_id,
    system: scenario.system,
    split: scenario.split,
    change_category: scenario.change_category,
    max_structural_hop: scenario.max_structural_hop,
    baseline_commit_sha: scenario.baseline_commit_sha,
    seed_id: scenario.seed_id,
    change_description: scenario.change_description,
    proposed_patch: patchText,
    evidence_notes: evidenceNotes,
    ground_truth: {
      impacted_methods: label.impacted_methods ?? [],
      method_hop_depths: label.method_hop_depths ?? {},
      impacted_apis: label.impacted_apis ?? [],
      impacted_services: label.impacted_services ?? [],
      structurally_reachable_non_impacted_methods: label.structurally_reachable_non_impacted_methods ?? [],
    },
    m8_summary: errorSummary?.per_case_main_comparison?.[caseId] ?? null,
    local_runs_loaded: llmRuns.length > 0,
    prepare_info: prepareInfo,
    witness_paths: witnessPaths,
    source_snippets: sourceSnippets,
    b1_predictions: b1Predictions,
    llm_runs: llmRuns,
  };
}
