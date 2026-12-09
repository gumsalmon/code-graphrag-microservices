/**
 * Prepare a clean pinned checkout of Google Cloud Online Boutique (microservices-demo).
 *
 * Usage:
 *   node scripts/prepare_boutique_sources.mjs --download
 *   node scripts/prepare_boutique_sources.mjs --local PATH_TO_LOCAL_CLONE
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRepository = 'https://github.com/GoogleCloudPlatform/microservices-demo.git';
const sourceCommit = '38e7348eb289eb5b87c0c6e8cb19ced0449dc389';
const usage = 'Usage: node scripts/prepare_boutique_sources.mjs --download | --local SOURCE_REPO';

function git(directory, args) {
  return execFileSync(
    'git',
    [
      '-c', 'safe.directory=' + directory.replaceAll('\\', '/'),
      '-c', 'core.autocrlf=false',
      '-c', 'core.longpaths=true',
      '-C', directory,
      ...args,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 240000,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
}

async function checkout(run, name, origin, pin, local) {
  const directory = join(run, name);
  if (local) {
    if (git(local, ['rev-parse', 'HEAD']) !== pin) {
      throw new Error(`Local input for ${name} must have HEAD at ${pin}`);
    }
    const bundle = join(run, name + '.bundle');
    git(local, ['bundle', 'create', bundle, 'HEAD']);
    await mkdir(directory);
    git(directory, ['init', '--quiet']);
    git(directory, ['fetch', '--quiet', bundle, 'HEAD']);
  } else {
    git(run, ['clone', '--no-checkout', '--', origin, directory]);
  }
  git(directory, ['config', '--local', 'core.autocrlf', 'false']);
  git(directory, ['checkout', '--detach', pin]);

  const top = resolve(git(directory, ['rev-parse', '--show-toplevel']));
  if (top.toLowerCase() !== resolve(directory).toLowerCase()) {
    throw new Error(`Checkout ${name} is not an independent Git repository`);
  }
  if (git(directory, ['rev-parse', 'HEAD']) !== pin || git(directory, ['status', '--porcelain=v1'])) {
    throw new Error(`Checkout ${name} is not clean at the required commit ${pin}`);
  }
  const protoHash = createHash('sha256')
    .update(await readFile(join(directory, 'protos', 'demo.proto')))
    .digest('hex');

  return {
    directory,
    repository: origin,
    commit: pin,
    clean: true,
    demo_proto_sha256: protoHash,
  };
}

let run;
try {
  const args = process.argv.slice(2);
  const download = args.length === 1 && args[0] === '--download';
  if (!download && !(args.length === 2 && args[0] === '--local')) {
    throw new Error(usage);
  }
  const localInput = download ? null : await realpath(resolve(args[1]));
  const project = await realpath(root);
  const outputRoot = join(project, 'handoff-out', 'boutique-source-setup');
  await mkdir(outputRoot, { recursive: true });
  const outputPath = await realpath(outputRoot);
  if (outputPath !== outputRoot || !outputPath.startsWith(project + sep)) {
    throw new Error('Source setup output must remain inside the repository handoff directory');
  }
  const runId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
  run = join(outputPath, runId);
  await mkdir(run, { recursive: false });

  const source = await checkout(run, 'source', sourceRepository, sourceCommit, localInput);
  const report = {
    schema: 'online-boutique-source-setup/1',
    run_id: runId,
    timestamp_utc: new Date().toISOString(),
    mode: download ? 'public_upstream' : 'local_git_objects',
    source,
  };
  const output = JSON.stringify(report, null, 2) + '\n';
  const sourcesPath = join(run, 'sources.json');
  await writeFile(sourcesPath, output, { flag: 'wx', encoding: 'utf8' });
  const sourcesSha = createHash('sha256').update(output, 'utf8').digest('hex');
  await writeFile(join(run, 'checksums.sha256'), `${sourcesSha}  sources.json\n`, { flag: 'wx', encoding: 'utf8' });
  process.stdout.write(output);
} catch (error) {
  const suffix = run ? ` Partial setup retained at ${run}.` : '';
  console.error(`Online Boutique source setup failed.${suffix} ${error.message}`);
  process.exitCode = 1;
}
