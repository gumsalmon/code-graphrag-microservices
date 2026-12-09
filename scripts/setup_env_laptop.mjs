/**
 * Explicit environment setup and verification for Code GraphRAG (Milestone M1).
 *
 * Responsibilities:
 * 1. Verify Docker Desktop Linux engine and required pinned images.
 * 2. Verify Python packages and `pip check` inside the pinned Python 3.11 container.
 * 3. Prepare/verify clean sparse-checkout of pinned P01 implementation (`e9561379...`).
 * 4. Prepare/verify ONNX `all-MiniLM-L6-v2` cache (`913d7300...`).
 * 5. Emit an immutable provenance manifest + `checksums.sha256` under
 *    `handoff-out/env-verify/<YYYYMMDDTHHMMSSZ>-<short_uuid>/`.
 *
 * Follows AGENTS.md: zero mocks, zero silent catch blocks, fail closed with non-zero exit code.
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, readdir, lstat, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PYTHON_IMAGE = 'code-graphrag-env:py311';
const NEO4J_IMAGE = 'neo4j@sha256:5a015e53de1895e7eee1574ae0325cf8c4b89587222778108c594bdd45a474b5';
const IMPLEMENTATION_SHA = 'e95613795133088621117179c9fb9592dab62b16';
const ONNX_ARCHIVE_SHA = '913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3';
const ONNX_ARCHIVE_REL = 'chroma/onnx_models/all-MiniLM-L6-v2/onnx.tar.gz';
const ONNX_EXTRACTED_REL = 'chroma/onnx_models/all-MiniLM-L6-v2/onnx';
const ONNX_EXPECTED_FILES = [
  'config.json',
  'model.onnx',
  'special_tokens_map.json',
  'tokenizer_config.json',
  'tokenizer.json',
  'vocab.txt',
];
const PINNED_IMPL_HASHES = {
  'src/parser.py': '349be1e5694505e2d14d0cceed0bc3d22411406bd7708286bc15d534edbf68fb',
  'src/neo4j_importer.py': '266d956189cf8aaf73df90969a56ebda9604b20769d9f6e9df5a413baf083bfb',
  'src/chroma_baseline.py': 'b124d9516ec3b15d6cf70deed7933a077a19562486ae664c019e6253f9fb02d5',
  'verify_neo4j_live.py': 'a04cb346f57d09c0eedb99ec8a368d10f68943f4df800833adc96de1e366b0c3',
};
const REQUIRED_P01_VERSIONS = {
  'tree-sitter': '0.25.2',
  'tree-sitter-java': '0.23.5',
  'tree-sitter-go': '0.25.0',
  chromadb: '1.5.9',
  neo4j: '5.28.1',
  pytest: '9.1.1',
};
const ADDITIONAL_PACKAGES = [
  'tree-sitter-python',
  'pyyaml',
  'tiktoken',
  'numpy',
  'scipy',
  'matplotlib',
  'ragas',
];

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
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
    const stderr = error.stderr ? String(error.stderr).trim() : '';
    const stdout = error.stdout ? String(error.stdout).trim() : '';
    const detail = stderr || stdout || error.message;
    throw new Error(`Command failed: ${program} ${args.join(' ')}\n${detail}`);
  }
}

function git(dir, args, timeout = 60000) {
  return runSync('git', ['-c', 'safe.directory=' + dir.replaceAll('\\', '/'), '-C', dir, ...args], { timeout });
}

function parseCliArgs(argv) {
  const options = {
    pythonImage: DEFAULT_PYTHON_IMAGE,
    implementationDir: resolve(ROOT, 'handoff-out/p01-deps/implementation'),
    modelCacheDir: resolve(ROOT, 'handoff-out/p01-deps/model-cache'),
  };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    check(value && !value.startsWith('--'), `Missing value for option: ${flag}`);
    if (flag === '--python-image') options.pythonImage = value;
    else if (flag === '--implementation') options.implementationDir = resolve(ROOT, value);
    else if (flag === '--model-cache') options.modelCacheDir = resolve(ROOT, value);
    else throw new Error(`Unknown option: ${flag}`);
  }
  return options;
}

async function ensureImplementation(implDir) {
  const exists = await fileExists(implDir);
  let createdFresh = false;
  if (!exists) {
    await mkdir(dirname(implDir), { recursive: true });
    runSync('git', ['clone', '--no-checkout', ROOT, implDir], { timeout: 120000 });
    git(implDir, [
      'sparse-checkout',
      'set',
      '--no-cone',
      '/src/',
      '/data/baseline/',
      '/data/mutated/',
      '/verify_neo4j_live.py',
      '/requirements.txt',
    ]);
    git(implDir, [
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.longpaths=true',
      'checkout',
      '--detach',
      IMPLEMENTATION_SHA,
    ]);
    createdFresh = true;
  }

  const head = git(implDir, ['rev-parse', 'HEAD']);
  const status = git(implDir, ['status', '--porcelain=v1', '--untracked-files=all']);
  check(head === IMPLEMENTATION_SHA, `Pinned implementation HEAD mismatch: expected ${IMPLEMENTATION_SHA}, got ${head}`);
  check(status === '', `Pinned implementation working tree is not clean:\n${status}`);

  const verifiedHashes = {};
  for (const [relPath, expectedSha] of Object.entries(PINNED_IMPL_HASHES)) {
    const absPath = resolve(implDir, relPath);
    const actualSha = sha256Buffer(await readFile(absPath));
    check(
      actualSha === expectedSha,
      `Implementation hash mismatch for ${relPath}: expected ${expectedSha}, got ${actualSha}`,
    );
    verifiedHashes[relPath] = actualSha;
  }

  return {
    path: await realpath(implDir),
    created_fresh: createdFresh,
    head,
    status,
    verified_files_sha256: verifiedHashes,
  };
}

async function ensureModelCache(cacheDir, pythonImageId) {
  await mkdir(cacheDir, { recursive: true });
  const resolvedCache = await realpath(cacheDir);
  const archivePath = resolve(resolvedCache, ONNX_ARCHIVE_REL);
  let downloadedFresh = false;
  let setupStdout = '';

  if (!(await fileExists(archivePath))) {
    const pyCode = [
      'from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2',
      "e = ONNXMiniLM_L6_V2(preferred_providers=['CPUExecutionProvider'])",
      "vec = e(['M1 cache setup'])",
      "print('dimension=' + str(len(vec[0])))",
    ].join('; ');
    setupStdout = runSync(
      'docker',
      [
        'run',
        '--rm',
        '--pull',
        'never',
        '--mount',
        `type=bind,source=${resolvedCache},target=/root/.cache`,
        '--env',
        'ANONYMIZED_TELEMETRY=False',
        pythonImageId,
        'python',
        '-c',
        pyCode,
      ],
      { timeout: 300000 },
    );
    check(setupStdout.includes('dimension=384'), `Unexpected ONNX embedding output:\n${setupStdout}`);
    downloadedFresh = true;
  }

  const archiveSha = sha256Buffer(await readFile(archivePath));
  check(
    archiveSha === ONNX_ARCHIVE_SHA,
    `ONNX archive SHA-256 mismatch: expected ${ONNX_ARCHIVE_SHA}, got ${archiveSha}`,
  );

  const extractedHashes = {};
  for (const name of ONNX_EXPECTED_FILES) {
    const fPath = resolve(resolvedCache, ONNX_EXTRACTED_REL, name);
    check(await fileExists(fPath), `Missing extracted ONNX model file: ${fPath}`);
    extractedHashes[name] = sha256Buffer(await readFile(fPath));
  }

  return {
    path: resolvedCache,
    downloaded_fresh: downloadedFresh,
    setup_stdout: setupStdout || null,
    archive_sha256: archiveSha,
    extracted_files_sha256: extractedHashes,
  };
}

function inspectPythonContainer(pythonImageId) {
  const pkgList = [...Object.keys(REQUIRED_P01_VERSIONS), ...ADDITIONAL_PACKAGES];
  const probeScript = `
import importlib.metadata, json, platform, subprocess, sys
pkgs = ${JSON.stringify(pkgList)}
versions = {p: importlib.metadata.version(p) for p in pkgs}
pip_check = subprocess.run([sys.executable, "-m", "pip", "check"], capture_output=True, text=True)
if pip_check.returncode != 0:
    raise RuntimeError("pip check failed: " + (pip_check.stdout + pip_check.stderr).strip())
import tree_sitter, tree_sitter_java, tree_sitter_go, tree_sitter_python, chromadb, neo4j, tiktoken, yaml, numpy, scipy, matplotlib, ragas
enc_cl100k = tiktoken.get_encoding("cl100k_base")
enc_o200k = tiktoken.get_encoding("o200k_base")
assert len(enc_cl100k.encode("offline tiktoken check")) > 0 and len(enc_o200k.encode("offline tiktoken check")) > 0
print(json.dumps({
    "python_version": platform.python_version(),
    "platform": platform.platform(),
    "versions": versions,
    "pip_check_stdout": pip_check.stdout.strip(),
    "tiktoken_offline_encodings": ["cl100k_base", "o200k_base"]
}))
`.trim();

  const raw = runSync(
    'docker',
    [
      'run',
      '--rm',
      '--pull',
      'never',
      '--network',
      'none',
      '--env',
      'ANONYMIZED_TELEMETRY=False',
      pythonImageId,
      'python',
      '-c',
      probeScript,
    ],
    { timeout: 120000 },
  );
  const parsed = JSON.parse(raw);
  for (const [pkg, expectedVer] of Object.entries(REQUIRED_P01_VERSIONS)) {
    check(
      parsed.versions[pkg] === expectedVer,
      `Pinned P01 package mismatch for ${pkg}: expected ${expectedVer}, got ${parsed.versions[pkg]}`,
    );
  }
  return parsed;
}

async function writeChecksums(runDir) {
  const lines = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      check(!entry.isSymbolicLink(), `Symlink forbidden in run directory: ${entry.name}`);
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.name !== 'checksums.sha256') {
        const rel = fullPath.slice(runDir.length + 1).replaceAll('\\', '/');
        lines.push(`${sha256Buffer(await readFile(fullPath))}  ${rel}`);
      }
    }
  }
  await walk(runDir);
  lines.sort();
  await writeFile(resolve(runDir, 'checksums.sha256'), lines.join('\n') + '\n', { flag: 'wx', encoding: 'utf8' });
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const dockerInfoRaw = runSync('docker', [
    'info',
    '--format',
    '{"os_type":"{{.OSType}}","server_version":"{{.ServerVersion}}","operating_system":"{{.OperatingSystem}}","architecture":"{{.Architecture}}","mem_total_bytes":{{.MemTotal}}}',
  ]);
  const dockerInfo = JSON.parse(dockerInfoRaw);
  check(dockerInfo.os_type === 'linux', `Docker Linux engine required, got: ${dockerInfo.os_type}`);

  const pythonImageId = runSync('docker', ['image', 'inspect', options.pythonImage, '--format', '{{.Id}}']);
  check(/^sha256:[a-f0-9]{64}$/.test(pythonImageId), `Invalid Python image ID: ${pythonImageId}`);

  const neo4jImageId = runSync('docker', ['image', 'inspect', NEO4J_IMAGE, '--format', '{{.Id}}']);
  check(/^sha256:[a-f0-9]{64}$/.test(neo4jImageId), `Invalid Neo4j image ID: ${neo4jImageId}`);

  const containerProbe = inspectPythonContainer(pythonImageId);
  const implementation = await ensureImplementation(options.implementationDir);
  const modelCache = await ensureModelCache(options.modelCacheDir, pythonImageId);

  const runId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
  const runDir = resolve(ROOT, 'handoff-out/env-verify', runId);
  await mkdir(runDir, { recursive: true });

  const manifest = {
    schema: 'code-graphrag-env-verify/1',
    status: 'verified_laptop_environment_ready',
    run_id: runId,
    timestamp_utc: new Date().toISOString(),
    provenance: {
      git_head: git(ROOT, ['rev-parse', 'HEAD']),
      git_branch: git(ROOT, ['rev-parse', '--abbrev-ref', 'HEAD']),
      git_status_porcelain: git(ROOT, ['status', '--porcelain=v1']),
      node_version: process.version,
      host_platform: process.platform,
      dockerfile_sha256: sha256Buffer(await readFile(resolve(ROOT, 'pipeline/docker/Dockerfile.py311'))),
    },
    docker: {
      engine: dockerInfo,
      python_image_tag: options.pythonImage,
      python_image_id: pythonImageId,
      neo4j_image_ref: NEO4J_IMAGE,
      neo4j_image_id: neo4jImageId,
    },
    python_container: containerProbe,
    p01_implementation: implementation,
    onnx_model_cache: modelCache,
  };

  await writeFile(resolve(runDir, 'env_manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {
    flag: 'wx',
    encoding: 'utf8',
  });
  await writeChecksums(runDir);

  console.log(
    JSON.stringify(
      {
        status: manifest.status,
        run_id: runId,
        run_dir: runDir,
        python_image_id: pythonImageId,
        neo4j_image_id: neo4jImageId,
        onnx_archive_sha256: modelCache.archive_sha256,
        implementation_head: implementation.head,
      },
      null,
      2,
    ),
  );
}

main().catch(error => {
  console.error('Environment setup/verification failed:\n' + (error && error.stack ? error.stack : String(error)));
  process.exitCode = 1;
});
