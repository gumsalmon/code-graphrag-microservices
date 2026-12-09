#!/usr/bin/env node
/**
 * Independent Zero-Mismatch Paper Artifact Auditor (Milestone M9).
 *
 * Independently verifies every artifact in `handoff-out/paper-artifacts/<RUN_ID>/`:
 * 1. Re-verifies every SHA-256 hash in `checksums.sha256` and source file hashes in `manifest.json`.
 * 2. Independently recomputes expected numeric cells from raw `cia_metrics.json`, `ragas_metrics.json`,
 *    `campaign_manifest.json`, and `neo4j_verification.json` — checking ALL 5 `.csv` tables AND
 *    verifying 1-to-1 parity between `.csv` and LaTeX `.tex` rows.
 * 3. Validates non-empty `.png` (PNG signature) and `.pdf` (%PDF- signature) files for all 4 figures.
 * 4. Fails closed with `exit code 1` on ANY mismatch (`mismatches > 0`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function parseArgs(argv) {
  const opts = {
    paperRun: null,
    evalRun: null,
  };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return args[i];
    };
    if (flag === "--paper-run") opts.paperRun = path.resolve(next());
    else if (flag === "--eval-run") opts.evalRun = path.resolve(next());
    else if (flag === "--help" || flag === "-h") {
      console.log(
        "Usage:\n" +
          "  node scripts/audit_paper_numbers.mjs --paper-run handoff-out/paper-artifacts/<RUN_ID>\n" +
          "  node scripts/audit_paper_numbers.mjs --eval-run handoff-out/evaluation/<EVAL_RUN_ID>"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI flag: ${flag}`);
    }
  }
  return opts;
}

function findLatestPaperRunForEval(evalRunDir) {
  const base = path.join(REPO_ROOT, "handoff-out", "paper-artifacts");
  if (!fs.existsSync(base)) {
    throw new Error(`Paper artifacts base directory not found: ${base}`);
  }
  const relEval = path.relative(REPO_ROOT, evalRunDir).replace(/\\/g, "/");
  const candidates = fs
    .readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();

  for (const name of candidates) {
    const mfPath = path.join(base, name, "manifest.json");
    if (!fs.existsSync(mfPath)) continue;
    const mf = JSON.parse(fs.readFileSync(mfPath, "utf-8"));
    if (mf.sources?.eval_run === relEval) {
      return path.join(base, name);
    }
  }
  throw new Error(`No paper-artifacts run found matching --eval-run '${relEval}'`);
}

function parseCsvSimple(text) {
  const lines = text.trim().split(/\r?\n/);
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

function fmtFloat(val, digits = 3) {
  if (val === null || val === undefined) return "N/A";
  return Number(val).toFixed(digits);
}

function unescapeTexCell(cell) {
  return cell
    .trim()
    .replace(/\\textbackslash\{\}/g, "\\")
    .replace(/\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\\\$/g, "$")
    .replace(/\\#/g, "#")
    .replace(/\\_/g, "_")
    .replace(/\\\{/g, "{")
    .replace(/\\\}/g, "}")
    .replace(/\$\\pm\$/g, "+/-");
}

function parseTexDataRows(texText) {
  const lines = texText.split(/\r?\n/);
  let inBody = false;
  const rows = [];
  for (const raw of lines) {
    const ln = raw.trim();
    if (ln === "\\midrule") {
      inBody = true;
      continue;
    }
    if (ln === "\\bottomrule") {
      inBody = false;
      break;
    }
    if (!inBody || !ln || ln.startsWith("%")) continue;
    const stripped = ln.endsWith("\\\\") ? ln.slice(0, -2) : ln;
    // Split on unescaped `&`
    const cells = stripped.split(/(?<!\\)&/).map(unescapeTexCell);
    rows.push(cells);
  }
  return rows;
}

function main() {
  const opts = parseArgs(process.argv);
  const paperRunDir = opts.paperRun
    ? opts.paperRun
    : opts.evalRun
      ? findLatestPaperRunForEval(opts.evalRun)
      : null;

  if (!paperRunDir) {
    throw new Error("Must specify --paper-run <PATH> or --eval-run <PATH>");
  }

  const manifestPath = path.join(paperRunDir, "manifest.json");
  const checksumPath = path.join(paperRunDir, "checksums.sha256");
  if (!fs.existsSync(manifestPath) || !fs.existsSync(checksumPath)) {
    throw new Error(`Missing manifest.json or checksums.sha256 in ${paperRunDir}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  const mismatches = [];
  let checkedAssertions = 0;

  const expectEq = (label, actual, expected) => {
    checkedAssertions += 1;
    if (String(actual) !== String(expected)) {
      mismatches.push({ check: label, actual: String(actual), expected: String(expected) });
    }
  };

  // 1. Verify every SHA-256 entry in checksums.sha256
  const csLines = fs.readFileSync(checksumPath, "utf-8").trim().split(/\r?\n/).filter(Boolean);
  for (const ln of csLines) {
    const m = /^([a-f0-9]{64})\s+(.+)$/.exec(ln);
    if (!m) {
      mismatches.push({ check: "checksums.sha256_format", actual: ln, expected: "<sha256>  <rel>" });
      continue;
    }
    const [, expectedHash, relFile] = m;
    const full = path.join(paperRunDir, relFile);
    if (!fs.existsSync(full)) {
      mismatches.push({ check: `checksum_exists:${relFile}`, actual: "missing", expected: expectedHash });
      continue;
    }
    expectEq(`checksum:${relFile}`, sha256File(full), expectedHash);
  }

  // 2. Load raw source JSONs and verify source SHA-256 bindings
  const evalDir = path.resolve(REPO_ROOT, manifest.sources.eval_run);
  const ciaPath = path.join(evalDir, "cia_metrics.json");
  const ragasMainPath = path.join(evalDir, "ragas_metrics.json");
  expectEq("source:cia_metrics_sha256", sha256File(ciaPath), manifest.sources.cia_metrics_sha256);
  expectEq("source:ragas_main_sha256", sha256File(ragasMainPath), manifest.sources.ragas_main_sha256);

  const cia = JSON.parse(fs.readFileSync(ciaPath, "utf-8"));
  const ragasMain = JSON.parse(fs.readFileSync(ragasMainPath, "utf-8"));

  let ragasLlm = null;
  if (manifest.sources.ragas_llm_run) {
    const rlPath = path.resolve(REPO_ROOT, manifest.sources.ragas_llm_run, "ragas_metrics.json");
    expectEq("source:ragas_llm_sha256", sha256File(rlPath), manifest.sources.ragas_llm_sha256);
    ragasLlm = JSON.parse(fs.readFileSync(rlPath, "utf-8"));
  }

  let campaignManifest = null;
  if (manifest.sources.campaign_run) {
    const cmPath = path.resolve(REPO_ROOT, manifest.sources.campaign_run, "campaign_manifest.json");
    expectEq("source:campaign_manifest_sha256", sha256File(cmPath), manifest.sources.campaign_manifest_sha256);
    campaignManifest = JSON.parse(fs.readFileSync(cmPath, "utf-8"));
  }

  // 3. Check 1-to-1 CSV <-> LaTeX .tex parity for every table
  for (const [tName, tFiles] of Object.entries(manifest.tables ?? {})) {
    const csvObj = parseCsvSimple(fs.readFileSync(path.join(paperRunDir, tFiles.csv), "utf-8"));
    const texRows = parseTexDataRows(fs.readFileSync(path.join(paperRunDir, tFiles.tex), "utf-8"));
    expectEq(`tex_row_count:${tName}`, texRows.length, csvObj.rows.length);
    for (let r = 0; r < Math.min(csvObj.rows.length, texRows.length); r += 1) {
      expectEq(`tex_col_count:${tName}:r${r}`, texRows[r].length, csvObj.rows[r].length);
      for (let c = 0; c < csvObj.rows[r].length; c += 1) {
        expectEq(`tex_vs_csv:${tName}:r${r}:c${c}`, texRows[r][c], csvObj.rows[r][c]);
      }
    }
  }

  // 4. Independently audit Table 1 (Neo4j system graphs) against neo4j_verification.json
  if (manifest.tables?.table1_system_graphs && manifest.sources.graph_petclinic && manifest.sources.graph_boutique) {
    const t1 = parseCsvSimple(fs.readFileSync(path.join(paperRunDir, manifest.tables.table1_system_graphs.csv), "utf-8"));
    const pc = JSON.parse(
      fs.readFileSync(path.resolve(REPO_ROOT, manifest.sources.graph_petclinic, "neo4j_verification.json"), "utf-8")
    );
    const ob = JSON.parse(
      fs.readFileSync(path.resolve(REPO_ROOT, manifest.sources.graph_boutique, "neo4j_verification.json"), "utf-8")
    );
    const expectedGraphs = [
      {
        row: 0,
        nodes: pc.total_nodes,
        edges: pc.total_relationships,
        methods: pc.node_counts_by_label.Method,
        endpoints: pc.node_counts_by_label.Endpoint,
        cross: (pc.relationship_counts_by_type.INVOKES_API ?? 0) + (pc.relationship_counts_by_type.ROUTES_TO ?? 0),
        spanErr: pc.source_provenance_check.errors,
      },
      {
        row: 1,
        nodes: ob.total_nodes,
        edges: ob.total_relationships,
        methods: ob.node_counts_by_label.Method,
        endpoints: ob.node_counts_by_label.Endpoint,
        cross: ob.relationship_counts_by_type.INVOKES_RPC ?? 0,
        spanErr: ob.source_provenance_check.errors,
      },
    ];
    for (const g of expectedGraphs) {
      const r = t1.rows[g.row];
      expectEq(`t1:r${g.row}:methods`, r[4], g.methods);
      expectEq(`t1:r${g.row}:endpoints`, r[5], g.endpoints);
      expectEq(`t1:r${g.row}:total_nodes`, r[6], g.nodes);
      expectEq(`t1:r${g.row}:total_edges`, r[7], g.edges);
      expectEq(`t1:r${g.row}:cross_edges`, r[8], g.cross);
      expectEq(`t1:r${g.row}:span_errors`, r[9], g.spanErr);
      expectEq(`t1:r${g.row}:build_llm_tokens`, r[11], 0);
    }
  }

  // 5. Independently audit Table 2 (Main Comparison: Overall + PetClinic + Online Boutique)
  const s = cia.summary_by_config;
  const t2 = parseCsvSimple(fs.readFileSync(path.join(paperRunDir, manifest.tables.table2_main_comparison.csv), "utf-8"));
  const mainCfgs = [
    "B1_graph_only__seed-known__hop-3",
    "B4_vector_rag__seed-known__hop-na",
    "B5_code_graphrag__seed-known__hop-3",
  ];
  const scopes = [null, "petclinic", "online-boutique"];
  let rowIdx = 0;
  for (const sysKey of scopes) {
    for (const cfg of mainCfgs) {
      const agg = sysKey === null ? s[cfg].overall : s[cfg].by_system[sysKey];
      const r = t2.rows[rowIdx];
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:count`, r[2], agg.count);
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:valid_rate`, r[3], fmtFloat(agg.valid_rate));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:method_micro_f1`, r[4], fmtFloat(agg.levels.method.micro.f1));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:method_macro_f1`, r[5], fmtFloat(agg.levels.method.macro.f1_mean));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:api_micro_f1`, r[6], fmtFloat(agg.levels.api.micro.f1));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:service_micro_f1`, r[7], fmtFloat(agg.levels.service.micro.f1));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:hop1_rec`, r[8], fmtFloat(agg.method_by_hop["1"].micro_recall));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:hop2_rec`, r[9], fmtFloat(agg.method_by_hop["2"].micro_recall));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:hop3_rec`, r[10], fmtFloat(agg.method_by_hop["3"].micro_recall));
      expectEq(`t2:${sysKey ?? "all"}:${cfg}:containment`, r[11], fmtFloat(agg.containment_specificity_micro));
      rowIdx += 1;
    }
  }

  // 6. Independently audit Table 3 (Ablations + exact paired permutation p-values)
  const t3 = parseCsvSimple(
    fs.readFileSync(path.join(paperRunDir, manifest.tables.table3_ablation_and_significance.csv), "utf-8")
  );
  const ablationCfgs = [
    "B5_code_graphrag__seed-known__hop-1",
    "B5_code_graphrag__seed-known__hop-2",
    "B5_code_graphrag__seed-known__hop-3",
    "B5_topology_only__seed-known__hop-3",
    "B4_vector_rag__seed-known__hop-na",
    "B4_vector_rag__seed-semantic__hop-na",
    "B5_code_graphrag__seed-semantic__hop-3",
    "B1_graph_only__seed-semantic__hop-3",
  ];
  const refCfg = "B5_code_graphrag__seed-known__hop-3";
  for (let i = 0; i < ablationCfgs.length; i += 1) {
    const cfg = ablationCfgs[i];
    const agg = s[cfg].overall;
    const r = t3.rows[i];
    expectEq(`t3:${cfg}:count`, r[2], agg.count);
    expectEq(`t3:${cfg}:valid_rate`, r[3], fmtFloat(agg.valid_rate));
    expectEq(`t3:${cfg}:method_micro_f1`, r[4], fmtFloat(agg.levels.method.micro.f1));
    expectEq(`t3:${cfg}:method_macro_f1`, r[5], fmtFloat(agg.levels.method.macro.f1_mean));
    expectEq(`t3:${cfg}:api_micro_f1`, r[6], fmtFloat(agg.levels.api.micro.f1));
    expectEq(`t3:${cfg}:service_micro_f1`, r[7], fmtFloat(agg.levels.service.micro.f1));
    expectEq(`t3:${cfg}:hop3_rec`, r[8], fmtFloat(agg.method_by_hop["3"].micro_recall));
    expectEq(`t3:${cfg}:containment`, r[9], fmtFloat(agg.containment_specificity_micro));
    if (cfg === refCfg) {
      expectEq(`t3:${cfg}:p_value`, r[10], "ref");
    } else {
      const pair =
        cia.paired_significance_tests[`${cfg}__vs__${refCfg}`] ??
        cia.paired_significance_tests[`${refCfg}__vs__${cfg}`];
      expectEq(`t3:${cfg}:p_value`, r[10], fmtFloat(pair?.method?.p_value, 4));
    }
  }

  // 7. Independently audit Table 4 (Ragas 0.4.4 & Efficiency including Median/Mean Latency)
  const t4 = parseCsvSimple(
    fs.readFileSync(path.join(paperRunDir, manifest.tables.table4_ragas_and_efficiency.csv), "utf-8")
  );
  const latenciesByCfg = new Map();
  if (campaignManifest) {
    for (const ir of campaignManifest.infer_runs ?? []) {
      const imPath = path.resolve(REPO_ROOT, ir.run_dir, "infer_manifest.json");
      if (!fs.existsSync(imPath)) continue;
      const im = JSON.parse(fs.readFileSync(imPath, "utf-8"));
      for (const rec of im.results ?? []) {
        if (!latenciesByCfg.has(rec.config_id)) latenciesByCfg.set(rec.config_id, []);
        latenciesByCfg.get(rec.config_id).push(Number(rec.total_elapsed_ms ?? 0));
      }
    }
  }
  const calcMedian = (arr) => {
    if (!arr || arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const ragasCfgs = [
    "B4_vector_rag__seed-known__hop-na",
    "B5_code_graphrag__seed-known__hop-3",
    "B5_code_graphrag__seed-known__hop-2",
    "B5_code_graphrag__seed-known__hop-1",
    "B5_topology_only__seed-known__hop-3",
    "B4_vector_rag__seed-semantic__hop-na",
    "B5_code_graphrag__seed-semantic__hop-3",
  ];
  for (let i = 0; i < ragasCfgs.length; i += 1) {
    const cfg = ragasCfgs[i];
    const rm = ragasMain.summary_by_config[cfg] ?? {};
    const rl = ragasLlm?.summary_by_config?.[cfg] ?? {};
    const r = t4.rows[i];
    expectEq(`t4:${cfg}:llm_faith`, r[3], fmtFloat(rl.ragas_llm_faithfulness_mean));
    expectEq(`t4:${cfg}:llm_cp`, r[4], fmtFloat(rl.ragas_llm_context_precision_mean));
    expectEq(`t4:${cfg}:id_cp`, r[5], fmtFloat(rm.ragas_id_context_precision_mean));
    expectEq(`t4:${cfg}:id_cr`, r[6], fmtFloat(rm.ragas_id_context_recall_mean));
    expectEq(`t4:${cfg}:ir_ap`, r[7], fmtFloat(rm.deterministic_context_precision_ap_mean));
    expectEq(`t4:${cfg}:cit_faith`, r[8], fmtFloat(rm.deterministic_citation_faithfulness_mean));
    const lats = latenciesByCfg.get(cfg);
    if (lats && lats.length > 0) {
      expectEq(`t4:${cfg}:median_lat_s`, r[11], fmtFloat(Math.round(calcMedian(lats) * 10) / 10 / 1000, 2));
      const meanMs = Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 10) / 10;
      expectEq(`t4:${cfg}:mean_lat_s`, r[12], fmtFloat(meanMs / 1000, 2));
    }
  }

  // 8. Independently audit Table 5 (By Category)
  const t5 = parseCsvSimple(fs.readFileSync(path.join(paperRunDir, manifest.tables.table5_by_category.csv), "utf-8"));
  const cats = ["breaking_input", "breaking_response_schema", "behavioral_fallback", "non_breaking_negative"];
  let t5Idx = 0;
  for (const cat of cats) {
    for (const cfg of mainCfgs) {
      const agg = s[cfg].by_category[cat];
      if (!agg) continue;
      const r = t5.rows[t5Idx];
      expectEq(`t5:${cat}:${cfg}:count`, r[2], agg.count);
      expectEq(`t5:${cat}:${cfg}:method_micro_f1`, r[3], fmtFloat(agg.levels.method.micro.f1));
      expectEq(`t5:${cat}:${cfg}:method_macro_f1`, r[4], fmtFloat(agg.levels.method.macro.f1_mean));
      expectEq(`t5:${cat}:${cfg}:api_micro_f1`, r[5], fmtFloat(agg.levels.api.micro.f1));
      expectEq(`t5:${cat}:${cfg}:containment`, r[6], fmtFloat(agg.containment_specificity_micro));
      t5Idx += 1;
    }
  }

  // 9. Independently verify Error Analysis validation failure count vs campaign_manifest telemetry
  if (campaignManifest) {
    const errSum = JSON.parse(
      fs.readFileSync(path.join(paperRunDir, manifest.error_analysis.summary_json), "utf-8")
    );
    expectEq(
      "error_analysis:total_validation_failures",
      errSum.total_validation_failures,
      campaignManifest.telemetry.failed_validation_calls
    );
  }

  // 10. Validate all 4 figures (.png + .pdf headers & non-zero size)
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const [figName, figFiles] of Object.entries(manifest.figures ?? {})) {
    const pngBuf = fs.readFileSync(path.join(paperRunDir, figFiles.png));
    const pdfBuf = fs.readFileSync(path.join(paperRunDir, figFiles.pdf));
    expectEq(`fig_png_magic:${figName}`, pngBuf.subarray(0, 8).equals(PNG_SIG), true);
    expectEq(`fig_png_nonempty:${figName}`, pngBuf.length > 5000, true);
    expectEq(`fig_pdf_magic:${figName}`, pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");
    expectEq(`fig_pdf_nonempty:${figName}`, pdfBuf.length > 2000, true);
  }

  const report = {
    status: mismatches.length === 0 ? "ok" : "audit_failed",
    paper_artifacts_dir: path.relative(REPO_ROOT, paperRunDir).replace(/\\/g, "/"),
    eval_run: manifest.sources.eval_run,
    checked_assertions: checkedAssertions,
    mismatches_count: mismatches.length,
    mismatches,
  };
  console.log(JSON.stringify(report, null, 2));
  if (mismatches.length > 0) {
    process.exit(1);
  }
}

main();
