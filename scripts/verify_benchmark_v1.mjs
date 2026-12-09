#!/usr/bin/env node
/**
 * Strict Automated Verifier & SHA-256 Locker for Microservice Impact Benchmark v1.0 (Milestone M6).
 *
 * Enforces all scientific integrity invariants (AGENTS.md Rules 2 & 4):
 * 1. Exact benchmark inventory: 18 cases (9 PetClinic + 9 Online Boutique; 4 dev + 14 test).
 * 2. Zero variant_family overlap between `dev` and `test`.
 * 3. Every `change.patch` applies cleanly (`git apply --check`) against the real pinned baseline SHA.
 * 4. Every `scenario.json` has zero leaked gold label keys and valid canonical `seed_id`.
 * 5. Every label file (`labels/<CASE_ID>.labels.json`) has zero seed leakage, 100% membership in
 *    `universe.json`, consistent `method_hop_depths`, and 3-level consistency.
 * 6. `REVIEW_LOG.json` covers all 18 cases with explicit independent source-annotation provenance.
 * 7. `--write-lock` emits `BENCHMARK_LOCK.sha256`; `--verify-lock` checks existing lock strictly.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const PINNED_SHAS = {
  petclinic: "3858f9c630cf989bb6809a86edf47c2be78dc9f1",
  "online-boutique": "38e7348eb289eb5b87c0c6e8cb19ced0449dc389",
};

const ALLOWED_CATEGORIES = new Set([
  "breaking_input",
  "breaking_response_schema",
  "behavioral_fallback",
  "non_breaking_negative",
]);

const FORBIDDEN_SCENARIO_KEYS = new Set([
  "impacted_methods",
  "impacted_apis",
  "impacted_services",
  "gold_labels",
  "labels",
  "ground_truth",
  "structurally_reachable_non_impacted_methods",
]);

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function parseArgs(argv) {
  const opts = {
    benchmarkDir: path.join(REPO_ROOT, "benchmark", "v1"),
    strict: false,
    writeLock: false,
    verifyLock: false,
    petclinicSource: null,
    boutiqueSource: null,
  };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === "--benchmark") opts.benchmarkDir = path.resolve(args[++i]);
    else if (flag === "--strict") opts.strict = true;
    else if (flag === "--write-lock") opts.writeLock = true;
    else if (flag === "--verify-lock") opts.verifyLock = true;
    else if (flag === "--petclinic-source") opts.petclinicSource = path.resolve(args[++i]);
    else if (flag === "--boutique-source") opts.boutiqueSource = path.resolve(args[++i]);
    else throw new Error(`Unknown CLI flag: ${flag}`);
  }
  return opts;
}

function verifyCleanGitCheckout(dirPath, expectedSha) {
  if (!fs.existsSync(dirPath)) return false;
  try {
    const top = execFileSync("git", ["-C", dirPath, "rev-parse", "--show-toplevel"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (path.resolve(top).toLowerCase() !== path.resolve(dirPath).toLowerCase()) return false;
    const head = execFileSync("git", ["-C", dirPath, "rev-parse", "HEAD"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (head !== expectedSha) return false;
    const dirty = execFileSync("git", ["-C", dirPath, "status", "--porcelain"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return dirty.length === 0;
  } catch {
    return false;
  }
}

function discoverCleanSource(system) {
  const expectedSha = PINNED_SHAS[system];
  if (system === "petclinic") {
    const setupDir = path.join(REPO_ROOT, "handoff-out", "petclinic-source-setup");
    const dirs = fs
      .readdirSync(setupDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith("checkout-"))
      .map((d) => path.join(setupDir, d.name, "source"))
      .sort()
      .reverse();
    for (const d of dirs) {
      if (verifyCleanGitCheckout(d, expectedSha)) return d;
    }
    throw new Error(`No clean pinned PetClinic checkout (${expectedSha}) found`);
  }
  const setupDir = path.join(REPO_ROOT, "handoff-out", "boutique-source-setup");
  const dirs = fs
    .readdirSync(setupDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(setupDir, d.name, "source"))
    .sort()
    .reverse();
  for (const d of dirs) {
    if (verifyCleanGitCheckout(d, expectedSha)) return d;
  }
  throw new Error(`No clean pinned Online Boutique checkout (${expectedSha}) found`);
}

function walkBenchmarkFiles(rootDir, relPrefix = "", out = []) {
  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name === "BENCHMARK_LOCK.sha256") continue;
    const full = path.join(rootDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) walkBenchmarkFiles(full, rel, out);
    else if (ent.isFile()) out.push({ full, rel });
  }
  return out;
}

function main() {
  const opts = parseArgs(process.argv);
  const errors = [];
  const bmDir = opts.benchmarkDir;

  const protocolPath = path.join(bmDir, "PROTOCOL.md");
  const reviewLogPath = path.join(bmDir, "REVIEW_LOG.json");
  const scenariosRoot = path.join(bmDir, "scenarios");
  const labelsRoot = path.join(bmDir, "labels");

  for (const p of [protocolPath, reviewLogPath, scenariosRoot, labelsRoot]) {
    if (!fs.existsSync(p)) {
      errors.push(`Missing required benchmark path: ${path.relative(REPO_ROOT, p)}`);
    }
  }
  if (errors.length > 0) {
    console.error(JSON.stringify({ status: "failed", errors }, null, 2));
    process.exit(1);
  }

  const sources = {
    petclinic: opts.petclinicSource ?? discoverCleanSource("petclinic"),
    "online-boutique": opts.boutiqueSource ?? discoverCleanSource("online-boutique"),
  };

  const caseIds = fs
    .readdirSync(scenariosRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const reviewLog = JSON.parse(fs.readFileSync(reviewLogPath, "utf-8"));
  const reviewByCase = new Map((reviewLog.cases ?? []).map((c) => [c.case_id, c]));

  const stats = {
    total_cases: caseIds.length,
    by_system: { petclinic: 0, "online-boutique": 0 },
    by_split: { dev: 0, test: 0 },
    by_category: {},
    by_max_hop: { 1: 0, 2: 0, 3: 0 },
    patches_checked: 0,
    patches_clean: 0,
  };

  const devFamilies = new Set();
  const testFamilies = new Set();
  const allFamilies = new Set();

  for (const caseId of caseIds) {
    const cDir = path.join(scenariosRoot, caseId);
    const scenarioPath = path.join(cDir, "scenario.json");
    const patchPath = path.join(cDir, "change.patch");
    const universePath = path.join(cDir, "universe.json");
    const notesPath = path.join(cDir, "evidence_notes.md");
    const labelPath = path.join(labelsRoot, `${caseId}.labels.json`);

    for (const f of [scenarioPath, patchPath, universePath, notesPath, labelPath]) {
      if (!fs.existsSync(f)) {
        errors.push(`${caseId}: missing file ${path.relative(bmDir, f)}`);
      }
    }
    if (!fs.existsSync(scenarioPath) || !fs.existsSync(universePath) || !fs.existsSync(labelPath)) {
      continue;
    }

    const scenario = JSON.parse(fs.readFileSync(scenarioPath, "utf-8"));
    const universe = JSON.parse(fs.readFileSync(universePath, "utf-8"));
    const label = JSON.parse(fs.readFileSync(labelPath, "utf-8"));
    const patchText = fs.readFileSync(patchPath, "utf-8");

    if (scenario.case_id !== caseId) {
      errors.push(`${caseId}: scenario.case_id '${scenario.case_id}' != directory name`);
    }
    if (!PINNED_SHAS[scenario.system]) {
      errors.push(`${caseId}: invalid system '${scenario.system}'`);
      continue;
    }
    if (scenario.baseline_commit_sha !== PINNED_SHAS[scenario.system]) {
      errors.push(
        `${caseId}: baseline_commit_sha '${scenario.baseline_commit_sha}' != pinned '${PINNED_SHAS[scenario.system]}'`
      );
    }
    if (scenario.split !== "dev" && scenario.split !== "test") {
      errors.push(`${caseId}: invalid split '${scenario.split}'`);
    }
    if (!ALLOWED_CATEGORIES.has(scenario.change_category)) {
      errors.push(`${caseId}: invalid change_category '${scenario.change_category}'`);
    }
    if (!scenario.variant_family || typeof scenario.variant_family !== "string") {
      errors.push(`${caseId}: missing variant_family`);
    } else {
      if (allFamilies.has(scenario.variant_family)) {
        errors.push(`${caseId}: duplicate variant_family '${scenario.variant_family}'`);
      }
      allFamilies.add(scenario.variant_family);
      if (scenario.split === "dev") devFamilies.add(scenario.variant_family);
      if (scenario.split === "test") testFamilies.add(scenario.variant_family);
    }

    // Zero leakage check on scenario.json
    for (const k of Object.keys(scenario)) {
      if (FORBIDDEN_SCENARIO_KEYS.has(k)) {
        errors.push(`${caseId}: forbidden label key '${k}' leaked into scenario.json`);
      }
    }
    if (!scenario.change_intent_query || scenario.change_intent_query.trim().length < 10) {
      errors.push(`${caseId}: change_intent_query missing or too short`);
    }
    if (!scenario.retrieval_query || scenario.retrieval_query.trim().length < 10) {
      errors.push(`${caseId}: retrieval_query missing or too short`);
    }
    if ((scenario.proposed_patch || "").trim() !== patchText.trim()) {
      errors.push(`${caseId}: scenario.proposed_patch does not match change.patch verbatim`);
    }

    // Check git apply --check on clean pinned baseline checkout
    stats.patches_checked += 1;
    const applyRes = spawnSync("git", ["-C", sources[scenario.system], "apply", "--check", patchPath], {
      encoding: "utf-8",
    });
    if (applyRes.status !== 0) {
      errors.push(
        `${caseId}: git apply --check FAILED on ${scenario.system}: ${(applyRes.stderr || applyRes.stdout).trim()}`
      );
    } else {
      stats.patches_clean += 1;
    }

    // Verify universe & label invariants
    const uMethods = new Set(universe.methods ?? []);
    const uApis = new Set(universe.apis ?? []);
    const uServices = new Set(universe.services ?? []);

    if (uMethods.has(scenario.seed_id)) {
      errors.push(`${caseId}: seed_id '${scenario.seed_id}' MUST NOT appear in universe.methods`);
    }
    if (label.case_id !== caseId) {
      errors.push(`${caseId}: label.case_id mismatch`);
    }
    if (label.seed_id !== scenario.seed_id) {
      errors.push(`${caseId}: label.seed_id != scenario.seed_id`);
    }

    const impactedMethods = label.impacted_methods ?? [];
    const impactedApis = label.impacted_apis ?? [];
    const impactedServices = label.impacted_services ?? [];
    const hopMap = label.method_hop_depths ?? {};
    const nonImpactedReachable = label.structurally_reachable_non_impacted_methods ?? [];

    for (const m of impactedMethods) {
      if (m === scenario.seed_id) errors.push(`${caseId}: seed leaked into impacted_methods`);
      if (!uMethods.has(m)) errors.push(`${caseId}: impacted method '${m}' not in universe.methods`);
      const h = hopMap[m];
      if (!Number.isInteger(h) || h < 1 || h > 3) {
        errors.push(`${caseId}: invalid hop depth for '${m}': ${h}`);
      }
    }
    for (const k of Object.keys(hopMap)) {
      if (!impactedMethods.includes(k)) {
        errors.push(`${caseId}: method_hop_depths has extra key '${k}' not in impacted_methods`);
      }
    }
    for (const m of nonImpactedReachable) {
      if (!uMethods.has(m)) {
        errors.push(`${caseId}: structurally_reachable_non_impacted '${m}' not in universe.methods`);
      }
      if (impactedMethods.includes(m)) {
        errors.push(`${caseId}: method '${m}' listed as BOTH impacted and non-impacted`);
      }
    }
    for (const a of impactedApis) {
      if (!uApis.has(a)) errors.push(`${caseId}: impacted API '${a}' not in universe.apis`);
    }
    for (const s of impactedServices) {
      if (!uServices.has(s)) errors.push(`${caseId}: impacted service '${s}' not in universe.services`);
    }
    if (scenario.change_category === "non_breaking_negative") {
      if (impactedMethods.length !== 0 || impactedApis.length !== 0 || impactedServices.length !== 0) {
        errors.push(`${caseId}: non_breaking_negative must have empty impacted sets`);
      }
      if (nonImpactedReachable.length === 0) {
        errors.push(`${caseId}: non_breaking_negative must document structurally_reachable_non_impacted_methods`);
      }
    }

    // Check review log entry
    const rev = reviewByCase.get(caseId);
    if (!rev) {
      errors.push(`${caseId}: missing entry in REVIEW_LOG.json`);
    } else if (rev.independent_of_parser_and_llm !== true || !rev.annotator || !rev.reviewer) {
      errors.push(`${caseId}: incomplete independent review record in REVIEW_LOG.json`);
    }

    stats.by_system[scenario.system] += 1;
    stats.by_split[scenario.split] += 1;
    stats.by_category[scenario.change_category] = (stats.by_category[scenario.change_category] ?? 0) + 1;
    if (stats.by_max_hop[scenario.max_structural_hop] !== undefined) {
      stats.by_max_hop[scenario.max_structural_hop] += 1;
    }
  }

  // Strict global invariants
  if (opts.strict) {
    if (stats.total_cases !== 18) errors.push(`Expected exactly 18 cases, found ${stats.total_cases}`);
    if (stats.by_system.petclinic !== 9) errors.push(`Expected 9 petclinic cases, found ${stats.by_system.petclinic}`);
    if (stats.by_system["online-boutique"] !== 9) {
      errors.push(`Expected 9 online-boutique cases, found ${stats.by_system["online-boutique"]}`);
    }
    if (stats.by_split.dev !== 4) errors.push(`Expected 4 dev cases, found ${stats.by_split.dev}`);
    if (stats.by_split.test !== 14) errors.push(`Expected 14 test cases, found ${stats.by_split.test}`);
    for (const fam of devFamilies) {
      if (testFamilies.has(fam)) {
        errors.push(`variant_family '${fam}' overlaps between dev and test splits`);
      }
    }
  }

  const lockPath = path.join(bmDir, "BENCHMARK_LOCK.sha256");
  const files = walkBenchmarkFiles(bmDir);
  const computedLines = files.map(({ full, rel }) => `${sha256File(full)}  ${rel}`);
  const lockContent = computedLines.join("\n") + "\n";

  if (opts.verifyLock) {
    if (!fs.existsSync(lockPath)) {
      errors.push(`Lock file missing: ${path.relative(REPO_ROOT, lockPath)}`);
    } else {
      const existing = fs.readFileSync(lockPath, "utf-8").replace(/\r\n/g, "\n");
      if (existing !== lockContent) {
        errors.push("BENCHMARK_LOCK.sha256 mismatch! Benchmark files were modified after locking.");
      }
    }
  }

  if (errors.length > 0) {
    console.error(JSON.stringify({ status: "failed", stats, error_count: errors.length, errors }, null, 2));
    process.exit(1);
  }

  if (opts.writeLock) {
    fs.writeFileSync(lockPath, lockContent, "utf-8");
  }

  console.log(
    JSON.stringify(
      {
        status: "ok",
        benchmark_dir: path.relative(REPO_ROOT, bmDir).replace(/\\/g, "/"),
        stats,
        locked_files: files.length,
        lock_file: opts.writeLock || opts.verifyLock ? path.relative(REPO_ROOT, lockPath).replace(/\\/g, "/") : null,
        lock_sha256: crypto.createHash("sha256").update(lockContent).digest("hex"),
      },
      null,
      2
    )
  );
}

main();
