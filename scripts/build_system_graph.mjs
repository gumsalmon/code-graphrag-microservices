/**
 * Unified System Knowledge Graph Builder & Neo4j Verifier (Milestone M2+).
 *
 * Usage:
 *   node scripts/build_system_graph.mjs --system petclinic [--source PATH] [--config PATH] [--python-image TAG]
 *
 * Produces an immutable run directory under `handoff-out/graph-<system>/<YYYYMMDDTHHMMSSZ>-<short_uuid>/`
 * containing:
 *   - graph.json
 *   - unresolved.json
 *   - import.cypher
 *   - neo4j_dump.json
 *   - neo4j_verification.json
 *   - provenance.json
 *   - cleanup.json
 *   - checksums.sha256
 *
 * Follows AGENTS.md: zero mocks, zero silent catch blocks, isolated Neo4j container, immutable artifacts.
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, readFile, readdir, lstat, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PYTHON_IMAGE = 'code-graphrag-env:py311';
const NEO4J_IMAGE = 'neo4j@sha256:5a015e53de1895e7eee1574ae0325cf8c4b89587222778108c594bdd45a474b5';
const LABEL_PREFIX = 'code-graphrag.graph-build';

const SYSTEM_CONFIGS = {
  petclinic: {
    systemId: 'petclinic',
    parserModule: 'src.graph_builder.java_spring_parser',
    outputSubdir: 'handoff-out/graph-petclinic',
    setupRootDir: 'handoff-out/petclinic-source-setup',
    pinnedSourceSha: '3858f9c630cf989bb6809a86edf47c2be78dc9f1',
    pinnedConfigSha: '323993ce2519c6d02df63e08bf4458d123d3b611',
    serviceDirs: [
      'spring-petclinic-api-gateway',
      'spring-petclinic-customers-service',
      'spring-petclinic-visits-service',
      'spring-petclinic-vets-service',
    ],
    gatewayYamls: ['spring-petclinic-api-gateway/src/main/resources/application.yml'],
    protoFile: null,
    codeFiles: [
      'src/graph_builder/schema.py',
      'src/graph_builder/java_spring_parser.py',
      'src/graph_builder/neo4j_loader.py',
      'scripts/build_system_graph.mjs',
    ],
    verifySeeds: [
      'visits-service::org.springframework.samples.petclinic.visits.model.VisitRepository#findByPetIdIn(Collection<Integer>)',
      'visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)',
      'customers-service::org.springframework.samples.petclinic.customers.model.OwnerRepository#findById(Integer)',
      'customers-service::org.springframework.samples.petclinic.customers.web.OwnerResource#findOwner(int)',
      'customers-service::org.springframework.samples.petclinic.customers.model.PetRepository#findPetTypeById(int)',
      'vets-service::org.springframework.samples.petclinic.vets.model.VetRepository#findAll()',
    ],
  },
  'online-boutique': {
    systemId: 'boutique',
    parserModule: 'src.graph_builder.boutique_builder',
    outputSubdir: 'handoff-out/graph-boutique',
    setupRootDir: 'handoff-out/boutique-source-setup',
    pinnedSourceSha: '38e7348eb289eb5b87c0c6e8cb19ced0449dc389',
    pinnedConfigSha: null,
    serviceDirs: [
      'frontend',
      'checkoutservice',
      'productcatalogservice',
      'shippingservice',
      'recommendationservice',
      'emailservice',
    ],
    gatewayYamls: [],
    protoFile: 'protos/demo.proto',
    codeFiles: [
      'src/graph_builder/schema.py',
      'src/graph_builder/proto_parser.py',
      'src/graph_builder/go_grpc_parser.py',
      'src/graph_builder/python_grpc_parser.py',
      'src/graph_builder/boutique_builder.py',
      'src/graph_builder/neo4j_loader.py',
      'scripts/build_system_graph.mjs',
    ],
    verifySeeds: [
      'productcatalogservice::productcatalogservice.main.productCatalog#GetProduct(context.Context,*pb.GetProductRequest)',
      'productcatalogservice::productcatalogservice.main.productCatalog#ListProducts(context.Context,*pb.Empty)',
      'productcatalogservice::productcatalogservice.main.productCatalog#parseCatalog()',
      'emailservice::emailservice.email_server.DummyEmailService#SendOrderConfirmation(self,request,context)',
      'shippingservice::shippingservice.main.server#ShipOrder(context.Context,*pb.ShipOrderRequest)',
      'shippingservice::shippingservice.main.server#GetQuote(context.Context,*pb.GetQuoteRequest)',
    ],
  },
};

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function runSync(program, args, { cwd = ROOT, timeout = 120000 } = {}) {
  try {
    return execFileSync(program, args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const detail = (error.stderr && String(error.stderr).trim()) || (error.stdout && String(error.stdout).trim()) || error.message;
    throw new Error(`Command failed: ${program} ${args.join(' ')}\n${detail}`);
  }
}

function git(dir, args) {
  return runSync('git', ['-c', 'safe.directory=' + dir.replaceAll('\\', '/'), '-C', dir, ...args]);
}

async function runDockerAsync(args, runDir, stageName, timeoutMs = 180000) {
  await writeFile(
    resolve(runDir, `${stageName}-command.json`),
    JSON.stringify({ executable: 'docker', args, credentials_passed: false, docker_socket_mounted: false }, null, 2) + '\n',
    { flag: 'wx', encoding: 'utf8' },
  );
  const res = await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('docker', args, { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      stdout += chunk;
    });
    child.stderr.on('data', chunk => {
      stderr += chunk;
    });
    child.on('error', err => {
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolvePromise({ exit_code: code, timed_out: timedOut, stdout, stderr });
    });
  });

  await writeFile(resolve(runDir, `${stageName}-stdout.log`), res.stdout, { flag: 'wx', encoding: 'utf8' });
  await writeFile(resolve(runDir, `${stageName}-stderr.log`), res.stderr, { flag: 'wx', encoding: 'utf8' });
  await writeFile(
    resolve(runDir, `${stageName}-exit.json`),
    JSON.stringify({ exit_code: res.exit_code, timed_out: res.timed_out }, null, 2) + '\n',
    { flag: 'wx', encoding: 'utf8' },
  );
  check(
    res.exit_code === 0 && !res.timed_out,
    `Stage '${stageName}' failed (exit=${res.exit_code}, timed_out=${res.timed_out}). Stderr:\n${res.stderr}`,
  );
  return res;
}

function parseCli(argv) {
  const opts = {
    system: 'petclinic',
    source: null,
    config: null,
    pythonImage: DEFAULT_PYTHON_IMAGE,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const val = argv[i + 1];
    check(val && !val.startsWith('--'), `Missing value for option ${flag}`);
    if (flag === '--system') opts.system = val;
    else if (flag === '--source') opts.source = resolve(ROOT, val);
    else if (flag === '--config') opts.config = resolve(ROOT, val);
    else if (flag === '--python-image') opts.pythonImage = val;
    else throw new Error(`Unknown CLI flag: ${flag}`);
  }
  check(Object.hasOwn(SYSTEM_CONFIGS, opts.system), `Unsupported system '${opts.system}'. Supported: ${Object.keys(SYSTEM_CONFIGS).join(', ')}`);
  return opts;
}

async function writeChecksums(runDir) {
  const entries = [];
  async function walk(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      check(!item.isSymbolicLink(), `Symlink not allowed in output: ${item.name}`);
      const full = resolve(dir, item.name);
      if (item.isDirectory()) await walk(full);
      else if (item.name !== 'checksums.sha256') {
        entries.push(`${sha256(await readFile(full))}  ${full.slice(runDir.length + 1).replaceAll('\\', '/')}`);
      }
    }
  }
  await walk(runDir);
  entries.sort();
  await writeFile(resolve(runDir, 'checksums.sha256'), entries.join('\n') + '\n', { flag: 'wx', encoding: 'utf8' });
}

function verifyCleanGitCheckout(dir, expectedSha, label) {
  const top = resolve(git(dir, ['rev-parse', '--show-toplevel']));
  const target = resolve(dir);
  check(
    top.toLowerCase() === target.toLowerCase(),
    `${label} directory is not an independent Git repository (toplevel=${top}, target=${target})`,
  );
  const head = git(dir, ['rev-parse', 'HEAD']);
  const status = git(dir, ['status', '--porcelain=v1', '--untracked-files=all']);
  check(head === expectedSha, `${label} SHA mismatch: expected ${expectedSha}, got ${head}`);
  check(status === '', `${label} checkout is not clean:\n${status}`);
  return head;
}

async function resolveDefaultCheckout(cfg) {
  const setupRoot = resolve(ROOT, cfg.setupRootDir);
  const entries = await readdir(setupRoot, { withFileTypes: true });
  const candidates = [];
  const skippedReasons = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const base = resolve(setupRoot, e.name);
    const src = resolve(base, 'source');
    const cdir = cfg.pinnedConfigSha ? resolve(base, 'config') : null;
    try {
      const srcReal = await realpath(src);
      verifyCleanGitCheckout(srcReal, cfg.pinnedSourceSha, 'Source');
      let cfgReal = null;
      if (cdir) {
        cfgReal = await realpath(cdir);
        verifyCleanGitCheckout(cfgReal, cfg.pinnedConfigSha, 'Config');
      }
      const stat = await lstat(base);
      candidates.push({ mtimeMs: stat.mtimeMs, sourceDir: srcReal, configDir: cfgReal });
    } catch (err) {
      skippedReasons.push(`${e.name}: ${err.message}`);
    }
  }
  check(
    candidates.length > 0,
    `No valid pinned clean checkout found under ${setupRoot}. Checked:\n  - ${skippedReasons.join('\n  - ')}`,
  );
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0];
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const cfg = SYSTEM_CONFIGS[opts.system];

  let sourceDir;
  let configDir = null;
  if (opts.source) {
    sourceDir = await realpath(opts.source);
    if (opts.config) configDir = await realpath(opts.config);
  } else {
    const found = await resolveDefaultCheckout(cfg);
    sourceDir = found.sourceDir;
    configDir = opts.config ? await realpath(opts.config) : found.configDir;
  }

  // Verify pinned SHAs & clean working trees
  const actualSourceSha = verifyCleanGitCheckout(sourceDir, cfg.pinnedSourceSha, 'Source');
  let actualConfigSha = null;
  if (configDir && cfg.pinnedConfigSha) {
    actualConfigSha = verifyCleanGitCheckout(configDir, cfg.pinnedConfigSha, 'Config');
  }

  // Verify Docker images exist locally (never auto-pull)
  const pythonImageId = runSync('docker', ['image', 'inspect', opts.pythonImage, '--format', '{{.Id}}']);
  check(/^sha256:[a-f0-9]{64}$/.test(pythonImageId), `Missing Python Docker image: ${opts.pythonImage}`);
  const neo4jImageId = runSync('docker', ['image', 'inspect', NEO4J_IMAGE, '--format', '{{.Id}}']);
  check(/^sha256:[a-f0-9]{64}$/.test(neo4jImageId), `Missing Neo4j Docker image: ${NEO4J_IMAGE}`);

  const runId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
  const runDir = resolve(ROOT, cfg.outputSubdir, runId);
  await mkdir(runDir, { recursive: true });

  const networkName = `cg-graph-${cfg.systemId}-${runId.toLowerCase()}`;
  const neoContainerName = `${networkName}-neo4j`;
  const runLabel = `${LABEL_PREFIX}=${runId}`;

  const commonMounts = [
    '--mount', `type=bind,source=${resolve(ROOT, 'src')},target=/work/src,readonly`,
    '--mount', `type=bind,source=${sourceDir},target=/source,readonly`,
    '--mount', `type=bind,source=${runDir},target=/run`,
    '--workdir', '/work',
    '--env', 'PYTHONPATH=/work',
    '--env', 'PYTHONDONTWRITEBYTECODE=1',
    '--env', 'PYTHONUNBUFFERED=1',
    '--env', 'ANONYMIZED_TELEMETRY=False',
  ];

  let neoStarted = false;
  let networkCreated = false;
  let parseOutput = null;
  let neoOutput = null;
  let runError = null;

  try {
    // Stage 1: Offline static parsing (--network none)
    const parserExtraArgs = [
      ...cfg.gatewayYamls.flatMap(y => ['--gateway-yaml', `/source/${y}`]),
      ...(cfg.protoFile ? ['--proto', cfg.protoFile] : []),
      ...(actualConfigSha ? ['--config-commit-sha', actualConfigSha] : []),
    ];
    const parseArgs = [
      'run', '--rm', '--pull', 'never',
      '--name', `${networkName}-parser`,
      '--label', runLabel,
      '--network', 'none',
      '--read-only',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--cpus', '2',
      '--memory', '2g',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
      ...commonMounts,
      pythonImageId,
      'python', '-m', cfg.parserModule,
      '--source-root', '/source',
      '--services', cfg.serviceDirs.join(','),
      ...parserExtraArgs,
      '--commit-sha', actualSourceSha,
      '--snapshot-kind', 'baseline',
      '--output-graph', '/run/graph.json',
      '--output-unresolved', '/run/unresolved.json',
    ];
    const parseRes = await runDockerAsync(parseArgs, runDir, 'parse');
    parseOutput = JSON.parse(parseRes.stdout.trim());

    // Stage 2: Fresh isolated Neo4j 5.26.0 container + double-import idempotence + 1..3-hop Cypher checks
    runSync('docker', ['network', 'create', '--internal', '--label', runLabel, networkName]);
    networkCreated = true;

    const neoArgs = [
      'run', '--rm', '--pull', 'never', '--detach',
      '--name', neoContainerName,
      '--label', runLabel,
      '--network', networkName,
      '--memory', '1g',
      '--env', 'NEO4J_AUTH=none',
      '--env', 'NEO4J_server_memory_heap_initial__size=256m',
      '--env', 'NEO4J_server_memory_heap_max__size=256m',
      '--env', 'NEO4J_server_memory_pagecache_size=128m',
      NEO4J_IMAGE,
    ];
    await writeFile(
      resolve(runDir, 'neo4j-start-command.json'),
      JSON.stringify({ executable: 'docker', args: neoArgs, published_ports: [] }, null, 2) + '\n',
      { flag: 'wx', encoding: 'utf8' },
    );
    const cid = runSync('docker', neoArgs);
    check(/^[a-f0-9]{64}$/.test(cid), `Unexpected Neo4j container ID: ${cid}`);
    neoStarted = true;

    const loaderArgs = [
      'run', '--rm', '--pull', 'never',
      '--name', `${networkName}-loader`,
      '--label', runLabel,
      '--network', networkName,
      '--read-only',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--cpus', '2',
      '--memory', '2g',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
      ...commonMounts,
      pythonImageId,
      'python', '-m', 'src.graph_builder.neo4j_loader',
      '--graph', '/run/graph.json',
      '--source-root', '/source',
      '--uri', `bolt://${neoContainerName}:7687`,
      '--output-cypher', '/run/import.cypher',
      '--output-dump', '/run/neo4j_dump.json',
      '--output-verification', '/run/neo4j_verification.json',
      ...cfg.verifySeeds.flatMap(sid => ['--verify-seed', sid]),
    ];
    const neoRes = await runDockerAsync(loaderArgs, runDir, 'neo4j-load', 240000);
    neoOutput = JSON.parse(neoRes.stdout.trim());

    const neoLog = runSync('docker', ['logs', neoContainerName]);
    await writeFile(resolve(runDir, 'neo4j-server.log'), neoLog + '\n', { flag: 'wx', encoding: 'utf8' });
  } catch (err) {
    runError = err;
    await writeFile(
      resolve(runDir, 'failure.json'),
      JSON.stringify({ error: err.message, stack: err.stack }, null, 2) + '\n',
      { encoding: 'utf8' },
    );
  } finally {
    const cleanupErrors = [];
    if (neoStarted) {
      try {
        runSync('docker', ['stop', '--time', '5', neoContainerName]);
      } catch (e) {
        cleanupErrors.push(`stop ${neoContainerName}: ${e.message}`);
      }
    }
    if (networkCreated) {
      try {
        runSync('docker', ['network', 'rm', networkName]);
      } catch (e) {
        cleanupErrors.push(`network rm ${networkName}: ${e.message}`);
      }
    }
    const residualContainers = runSync('docker', ['ps', '-a', '--filter', `label=${runLabel}`, '--format', '{{.Names}}']);
    const residualNetworks = runSync('docker', ['network', 'ls', '--filter', `label=${runLabel}`, '--format', '{{.Name}}']);
    await writeFile(
      resolve(runDir, 'cleanup.json'),
      JSON.stringify({ residual_containers: residualContainers, residual_networks: residualNetworks, errors: cleanupErrors }, null, 2) + '\n',
      { encoding: 'utf8' },
    );
  }

  const codeShaEntries = await Promise.all(
    cfg.codeFiles.map(async rel => [rel, sha256(await readFile(resolve(ROOT, rel)))]),
  );
  const provenance = {
    schema: 'code-graphrag-build-provenance/2',
    run_id: runId,
    system: cfg.systemId,
    timestamp_utc: new Date().toISOString(),
    git_head: git(ROOT, ['rev-parse', 'HEAD']),
    git_branch: git(ROOT, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git_status_porcelain: git(ROOT, ['status', '--porcelain=v1']),
    source_dir: sourceDir,
    source_commit_sha: actualSourceSha,
    config_dir: configDir,
    config_commit_sha: actualConfigSha,
    python_image_tag: opts.pythonImage,
    python_image_id: pythonImageId,
    neo4j_image_ref: NEO4J_IMAGE,
    neo4j_image_id: neo4jImageId,
    code_sha256: Object.fromEntries(codeShaEntries),
    parse_summary: parseOutput,
    neo4j_summary: neoOutput,
    status: runError ? 'failed' : 'verified_graph_and_neo4j',
  };
  await writeFile(resolve(runDir, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n', {
    flag: 'wx',
    encoding: 'utf8',
  });
  await writeChecksums(runDir);

  if (runError) {
    throw runError;
  }

  console.log(
    JSON.stringify(
      {
        status: provenance.status,
        run_id: runId,
        run_dir: runDir,
        parse_summary: parseOutput.summary,
        neo4j_summary: neoOutput,
      },
      null,
      2,
    ),
  );
}

main().catch(err => {
  console.error('build_system_graph failed:\n' + (err && err.stack ? err.stack : String(err)));
  process.exitCode = 1;
});
