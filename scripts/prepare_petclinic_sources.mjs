import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRepository = 'https://github.com/spring-petclinic/spring-petclinic-microservices.git';
const configRepository = 'https://github.com/spring-petclinic/spring-petclinic-microservices-config.git';
const sourceCommit = '3858f9c630cf989bb6809a86edf47c2be78dc9f1';
const configCommit = '323993ce2519c6d02df63e08bf4458d123d3b611';
const usage = 'Usage: node scripts/prepare_petclinic_sources.mjs --download | --local SOURCE_REPO CONFIG_REPO';

function git(directory, args) {
  return execFileSync('git', [
    '-c', 'safe.directory=' + directory.replaceAll('\\', '/'),
    '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true',
    '-C', directory, ...args
  ], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

async function checkout(run, name, origin, pin, local) {
  const directory = join(run, name);
  if (local) {
    // Export committed objects under the explicit, read-only trust boundary of the input.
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
  if (git(directory, ['rev-parse', 'HEAD']) !== pin || git(directory, ['status', '--porcelain=v1'])) {
    throw new Error(`Checkout ${name} is not clean at the required commit ${pin}`);
  }
  return { directory, repository: origin, commit: pin, clean: true };
}

let run;
try {
  const args = process.argv.slice(2);
  const download = args.length === 1 && args[0] === '--download';
  if (!download && !(args.length === 3 && args[0] === '--local')) throw new Error(usage);
  const inputs = download ? [] : await Promise.all(args.slice(1).map(async input => realpath(resolve(input))));
  const project = await realpath(root);
  const outputRoot = join(project, 'handoff-out', 'petclinic-source-setup');
  await mkdir(outputRoot, { recursive: true });
  const outputPath = await realpath(outputRoot);
  if (outputPath !== outputRoot || !outputPath.startsWith(project + sep)) {
    throw new Error('Source setup output must remain inside the repository handoff directory');
  }
  run = await mkdtemp(join(outputPath, 'checkout-'));
  const source = await checkout(run, 'source', sourceRepository, sourceCommit, inputs[0]);
  const config = await checkout(run, 'config', configRepository, configCommit, inputs[1]);
  const report = { mode: download ? 'public_upstream' : 'local_git_objects', source, config };
  const output = JSON.stringify(report, null, 2) + '\n';
  await writeFile(join(run, 'sources.json'), output, { flag: 'wx' });
  process.stdout.write(output);
} catch (error) {
  const suffix = run ? ` Partial setup retained at ${run}.` : '';
  console.error(`PetClinic source setup failed.${suffix} ${error.message}`);
  process.exitCode = 1;
}
