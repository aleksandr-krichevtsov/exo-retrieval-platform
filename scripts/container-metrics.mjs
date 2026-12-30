#!/usr/bin/env node
// Measures the container setup on the machine where it runs and writes the result to
// docs/containerization/evidence/container-metrics-<date>.md (+ .json). Every number in docs/containerization comes
// from that file; nothing is estimated. Needs Docker with Compose v2.24+ and about 15 GB of free disk space.
//
//   node scripts/container-metrics.mjs                        build time (cold, warm, one-file change), image sizes,
//                                                             cold start, idle memory, container audit, graceful stop
//   node scripts/container-metrics.mjs --baseline b3ccb14     also builds the layout before the containerization work
//                                                             (one Dockerfile for all services, no cache mounts) for
//                                                             the "before / after" comparison; needs --yes-prune
//   node scripts/container-metrics.mjs --e2e                  also runs scripts/e2e.sh (Git Bash) before the idle
//                                                             measurement, so memory is measured after real traffic
//   node scripts/container-metrics.mjs --yes-prune            allow "docker builder prune" so builds start cold
//   node scripts/container-metrics.mjs --allow-dirty          measure a working tree with uncommitted changes
//   node scripts/container-metrics.mjs --idle-seconds 60
//
// The measured stack is an isolated Compose project (exo-metrics, high host ports, database in memory): it does not
// touch the containers, networks or volumes of the development stack. It is removed at the end.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const idleSeconds = Number(opt('--idle-seconds', 60));
const baselineRef = opt('--baseline', '');
const DAY = new Date().toISOString().slice(0, 10);
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
const outDir = join(root, 'docs', 'containerization', 'evidence');
mkdirSync(outDir, { recursive: true });
const logFile = join(outDir, `container-metrics-${DAY}.build.log`);
writeFileSync(logFile, '');

let passed = 0, failed = 0;
const rows = []; // [section, name, value, status, note]
const data = { date: DAY, version, host: {}, build: {}, sizes: [], baseline: [], startup: {}, memory: [], audit: [], stop: [] };
function record(section, name, value, ok = true, note = '') {
  rows.push([section, name, value, ok ? 'PASS' : 'FAIL', note]);
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${section}] ${name}: ${value}${note ? `  (${note})` : ''}`);
}
function run(cmd, args, opts = {}) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  writeFileSync(logFile, `$ ${cmd} ${args.join(' ')}\n${r.stdout ?? ''}${r.stderr ?? ''}\n[exit ${r.status}, ${seconds.toFixed(1)} s]\n\n`, { flag: 'a' });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim(), seconds };
}
const docker = (...a) => run('docker', a);
const fmtMiB = (b) => (b / 1048576).toFixed(1);
const fmtSec = (s) => `${s.toFixed(1)} s`;

// -------------------------------------------------------------------------------------------------------------------
// 0. Preconditions
const dv = docker('version', '--format', '{{.Server.Version}}');
if (!dv.ok) { console.error('Docker is not running or not installed:', dv.err.split('\n')[0]); process.exit(2); }
const cv = docker('compose', 'version', '--short');
data.host = { docker: dv.out, compose: cv.out, os: docker('info', '--format', '{{.OperatingSystem}} / {{.Architecture}} / {{.NCPU}} CPU / {{.MemTotal}} bytes RAM').out, node: process.version };
const git = (...a) => run('git', a);
const sha = git('rev-parse', '--short=12', 'HEAD').out;
const dirty = git('status', '--porcelain').out;
data.commit = sha;
data.dirty = !!dirty;
if (dirty && !flag('--allow-dirty')) { console.error('The working tree has uncommitted changes; commit them or use --allow-dirty (the report then says so).'); process.exit(2); }
console.log(`Docker ${data.host.docker}, Compose ${data.host.compose}, commit ${sha}${dirty ? ' (dirty)' : ''}`);

const COMPOSE_BASE = ['compose', '-f', 'docker-compose.yml'];
const BUILD = [...COMPOSE_BASE, '--profile', 'tools'];
const envFile = existsSync(join(root, '.env')) ? '.env' : '.env.example'; // the stack is throw-away: example values are fine
const STACK = ['compose', '--env-file', envFile, '-p', 'exo-metrics', '-f', 'docker-compose.yml', '-f', 'docker-compose.override.yml', '-f', 'docker-compose.test.yml'];
const stackEnv = { ...process.env, EXO_VERSION: version, TEST_DB_PORT: '25432', TEST_GATEWAY_PORT: '28080', TEST_WEB_PORT: '28081' };
const stack = (...a) => run('docker', [...STACK, ...a], { env: stackEnv });

function pruneCache() {
  if (!flag('--yes-prune')) return false;
  docker('builder', 'prune', '-af');
  return true;
}
const imageNames = ['node-base', 'identity', 'catalog', 'retrieval', 'registry', 'analytics', 'inference', 'assistant', 'gateway', 'web', 'migrate'].map((n) => `exo/${n}:${version}`);

// Streams the uncompressed rootfs tar via `docker create` + `docker export` so we get the exact unpacked size on both
// Docker 29's containerd image store (where `image inspect .Size` is compressed content size) and legacy overlay2.
async function uncompressedSizeOf(ref) {
  const created = docker('create', ref, '/bin/true');
  if (!created.ok || !created.out) return null;
  const cid = created.out.split('\n')[0].trim();
  try {
    return await new Promise((resolve) => {
      let bytes = 0;
      const p = spawn('docker', ['export', cid], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
      p.stdout.on('data', (chunk) => { bytes += chunk.length; });
      p.on('error', () => resolve(null));
      p.on('close', (code) => resolve(code === 0 ? bytes : null));
    });
  } finally {
    docker('rm', '-f', cid);
  }
}

async function inspectImages(names) {
  const out = [];
  for (const ref of names) {
    const r = docker('image', 'inspect', ref, '--format', '{{.Size}}|{{len .RootFS.Layers}}|{{.Config.User}}|{{index .Config.Labels "org.opencontainers.image.version"}}');
    if (!r.ok) { out.push({ ref, missing: true }); continue; }
    const [size, layers, user, label] = r.out.split('|');
    const disk = docker('image', 'ls', ref, '--format', '{{.Size}}').out.split('\n')[0]?.trim() || '';
    const uncompressedBytes = await uncompressedSizeOf(ref);
    out.push({ ref, bytes: Number(size), uncompressedBytes, diskUsage: disk, layers: Number(layers), user, label });
  }
  return out;
}

// -------------------------------------------------------------------------------------------------------------------
// 1. Baseline: the layout before the containerization work (optional)
if (baselineRef) {
  if (!flag('--yes-prune')) { console.error('--baseline needs --yes-prune (both builds must start with an empty cache to be comparable).'); process.exit(2); }
  const dir = mkdtempSync(join(tmpdir(), 'exo-baseline-'));
  const wt = join(dir, 'tree');
  const add = git('worktree', 'add', '--detach', wt, baselineRef);
  if (!add.ok) { console.error('git worktree failed:', add.err); process.exit(2); }
  try {
    if (existsSync(join(root, '.env'))) copyFileSync(join(root, '.env'), join(wt, '.env'));
    else copyFileSync(join(root, '.env.example'), join(wt, '.env'));
    pruneCache();
    const imgs = run('docker', ['compose', '-p', 'exo-baseline', '--profile', '*', 'config', '--images'], { cwd: wt });
    const built = run('docker', ['compose', '-p', 'exo-baseline', '--profile', '*', 'build'], { cwd: wt });
    record('baseline', `cold build of the layout at ${baselineRef}`, fmtSec(built.seconds), built.ok, built.ok ? '' : built.err.split('\n').slice(-1)[0]);
    data.build.baselineColdSeconds = built.seconds;
    const own = imgs.out.split('\n').filter((r) => r.startsWith('exo') || /^exo[-/_]/.test(r) || r.includes('exo-retrieval-platform'));
    data.baseline = (await inspectImages(own.length ? own : imgs.out.split('\n'))).filter((i) => !i.missing);
    for (const i of data.baseline) {
      const uncomp = i.uncompressedBytes ? `, uncompressed ${fmtMiB(i.uncompressedBytes)} MiB` : '';
      record('baseline', `size of ${i.ref}`, `${fmtMiB(i.bytes)} MiB content${uncomp}`, true, `${i.layers} layers, user "${i.user || 'root'}"`);
    }
  } finally {
    git('worktree', 'remove', '--force', wt);
    rmSync(dir, { recursive: true, force: true });
  }
}

// -------------------------------------------------------------------------------------------------------------------
// 2. Build time: cold, warm, one-file change
const pruned = pruneCache();
const cold = run('docker', [...BUILD, 'build', '--no-cache'], { env: { ...process.env, EXO_VERSION: version } });
record('build', 'cold build of all images (--no-cache)', fmtSec(cold.seconds), cold.ok, cold.ok ? (pruned ? 'build cache was emptied first' : 'registry layers of the base images may have been cached by Docker') : cold.err.split('\n').slice(-1)[0]);
data.build.coldSeconds = cold.seconds;
if (!cold.ok) { finish(); }
const warm = run('docker', [...BUILD, 'build'], { env: { ...process.env, EXO_VERSION: version } });
record('build', 'warm rebuild, nothing changed', fmtSec(warm.seconds), warm.ok);
data.build.warmSeconds = warm.seconds;
const touched = join(root, 'services', 'catalog', 'src', 'main.ts');
const original = readFileSync(touched, 'utf8');
let change;
try {
  writeFileSync(touched, `${original}\n// container-metrics: one-line change ${Date.now()}\n`);
  change = run('docker', [...BUILD, 'build', 'catalog'], { env: { ...process.env, EXO_VERSION: version } });
} finally { writeFileSync(touched, original); }
record('build', 'rebuild after a one-line change in the catalog service', fmtSec(change.seconds), change.ok, 'dependency layers come from the cache; only the compile and the last layers are rebuilt');
data.build.changeSeconds = change.seconds;
run('docker', [...BUILD, 'build', 'catalog'], { env: { ...process.env, EXO_VERSION: version } }); // restore the image of the unchanged source

// -------------------------------------------------------------------------------------------------------------------
// 3. Image sizes (rubric: backend < 1 GB, frontend < 500 MB — checked against both content and uncompressed size), user, version label
data.sizes = await inspectImages(imageNames);
for (const i of data.sizes) {
  if (i.missing) { record('size', i.ref, 'missing', false); continue; }
  const limit = i.ref.includes('/web:') ? 500 : 1024;
  const hasUncomp = typeof i.uncompressedBytes === 'number' && i.uncompressedBytes > 0;
  const worstBytes = hasUncomp ? Math.max(i.bytes, i.uncompressedBytes) : i.bytes;
  const uncomp = hasUncomp ? `, uncompressed ${fmtMiB(i.uncompressedBytes)} MiB` : ', uncompressed FAILED';
  const disk = i.diskUsage ? `, disk ${i.diskUsage}` : '';
  record('size', i.ref, `${fmtMiB(i.bytes)} MiB content${uncomp}${disk}, ${i.layers} layers`, hasUncomp && worstBytes / 1048576 < limit, `limit ${limit} MiB`);
  record('size', `${i.ref} user / version label`, `${i.user || 'root'} / ${i.label}`, !!i.user && !/^(root|0)/.test(i.user) && i.label === version);
}
if (data.baseline.length) {
  const sum = (l, key = 'bytes') => l.reduce((a, i) => a + (i[key] ?? 0), 0);
  const allHave = (l, key) => l.length > 0 && l.every((i) => typeof i[key] === 'number' && i[key] > 0);
  const after = data.sizes.filter((i) => !i.missing && !i.ref.includes('node-base'));
  data.build.baselineTotalBytes = sum(data.baseline);
  data.build.afterTotalBytes = sum(after);
  const uncompOk = allHave(data.baseline, 'uncompressedBytes') && allHave(after, 'uncompressedBytes');
  data.build.baselineUncompressedTotalBytes = uncompOk ? sum(data.baseline, 'uncompressedBytes') : null;
  data.build.afterUncompressedTotalBytes = uncompOk ? sum(after, 'uncompressedBytes') : null;
  const uncompSummary = uncompOk
    ? ` (${fmtMiB(data.build.baselineUncompressedTotalBytes)} -> ${fmtMiB(data.build.afterUncompressedTotalBytes)} MiB uncompressed)`
    : ' (uncompressed total unavailable)';
  record('size', 'sum of all image sizes, before -> after (shared layers counted per image)', `${fmtMiB(sum(data.baseline))} -> ${fmtMiB(sum(after))} MiB content${uncompSummary}`, uncompOk);
}

// -------------------------------------------------------------------------------------------------------------------
// 4. Cold start: images present, no containers, empty database -> every service healthy
stack('down', '-v', '--remove-orphans');
stack('pull', '--ignore-buildable', '--quiet'); // third-party images are pulled before the timer starts: "images present"
const t0 = Date.now();
const upDb = stack('up', '-d', '--no-build', '--wait', 'db');
const mig = stack('run', '--rm', 'migrate');
const load = stack('run', '--rm', 'dbtools', 'bash', 'db/scripts/load-test-data.sh'); // the e2e script needs the test data
const upAll = stack('up', '-d', '--no-build', '--wait');
const startSeconds = (Date.now() - t0) / 1000;
data.startup = { seconds: startSeconds, dbSeconds: upDb.seconds, testDataSeconds: load.seconds, migrateSeconds: mig.seconds, allSeconds: upAll.seconds };
record('startup', 'cold start to "all services healthy" (db, migrations, everything else)', fmtSec(startSeconds), upDb.ok && mig.ok && load.ok && upAll.ok, `db ${fmtSec(upDb.seconds)}, migrate ${fmtSec(mig.seconds)}, test data ${fmtSec(load.seconds)}, rest ${fmtSec(upAll.seconds)}`);
const ps = JSON.parse(`[${stack('ps', '-a', '--format', 'json').out.split('\n').filter(Boolean).join(',')}]`);
const unhealthy = ps.filter((c) => c.Service !== 'migrate' && c.Service !== 'dbtools' && (c.State !== 'running' || (c.Health && c.Health !== 'healthy')));
record('startup', 'every running container is healthy', `${ps.filter((c) => c.Health === 'healthy').length} healthy, ${unhealthy.length} not`, unhealthy.length === 0, unhealthy.map((c) => c.Service).join(','));

// -------------------------------------------------------------------------------------------------------------------
// 5. Optional end-to-end traffic, then idle memory and CPU
if (flag('--e2e')) {
  const e2e = run('bash', ['scripts/e2e.sh', 'http://localhost:28080'], { env: stackEnv });
  record('e2e', 'scripts/e2e.sh against the measured stack', e2e.out.split('\n').filter((l) => /Passed:/.test(l)).pop() ?? 'no summary line', e2e.ok);
}
await new Promise((r) => setTimeout(r, idleSeconds * 1000));
const statsRaw = docker('stats', '--no-stream', '--format', '{{json .}}').out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((s) => s.Name.startsWith('exo-metrics-'));
const toMiB = (t) => { const m = /([\d.]+)\s*(B|KiB|MiB|GiB)/.exec(t); return m ? Number(m[1]) * { B: 1 / 1048576, KiB: 1 / 1024, MiB: 1, GiB: 1024 }[m[2]] : NaN; };
let totalMem = 0;
for (const s of statsRaw) {
  const [used, limit] = s.MemUsage.split('/').map((x) => toMiB(x));
  totalMem += used;
  data.memory.push({ name: s.Name.replace(/^exo-metrics-/, '').replace(/-1$/, ''), usedMiB: used, limitMiB: limit, cpu: s.CPUPerc });
  record('memory', `${s.Name.replace(/^exo-metrics-/, '')} after ${idleSeconds} s idle${flag('--e2e') ? ' (after e2e traffic)' : ''}`, `${used.toFixed(1)} MiB of ${limit.toFixed(0)} MiB limit, CPU ${s.CPUPerc}`, used < limit * 0.9, 'must stay below 90% of the limit');
}
data.totalIdleMiB = totalMem;
record('memory', 'sum over all running containers', `${totalMem.toFixed(0)} MiB`, true);

// -------------------------------------------------------------------------------------------------------------------
// 6. Audit of the running containers against the declared setup
for (const c of ps.filter((x) => x.State === 'running')) {
  const r = docker('inspect', c.ID, '--format', '{{.HostConfig.RestartPolicy.Name}}|{{.HostConfig.Memory}}|{{.HostConfig.NanoCpus}}|{{.Config.User}}|{{.HostConfig.ReadonlyRootfs}}|{{.HostConfig.Privileged}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{json .HostConfig.CapDrop}}');
  const [restart, mem, cpus, user, ro, priv, health, caps] = r.out.split('|');
  const a = { service: c.Service, restart, memoryMiB: Number(mem) / 1048576, cpus: Number(cpus) / 1e9, user: user || 'image default', readOnly: ro === 'true', privileged: priv === 'true', health, capDrop: caps };
  data.audit.push(a);
  // the test overlay turns restarts off on purpose; the production policy is checked statically by check-containers
  record('audit', `${c.Service}`, `memory limit ${a.memoryMiB.toFixed(0)} MiB, cpus ${a.cpus}, user ${a.user}, read-only ${a.readOnly}, health ${a.health}`, !a.privileged && a.memoryMiB > 0 && a.health === 'healthy', 'limits applied by the engine, not privileged');
}

// -------------------------------------------------------------------------------------------------------------------
// 7. Graceful stop: SIGTERM, then the exit code of every container (0 or 143 = handled; 137 = killed after the grace period)
const stopStart = Date.now();
stack('stop');
data.stop = [];
const psStop = JSON.parse(`[${stack('ps', '-a', '--format', 'json').out.split('\n').filter(Boolean).join(',')}]`);
for (const c of psStop) {
  if (['migrate', 'dbtools'].includes(c.Service)) continue;
  const code = Number(c.ExitCode);
  data.stop.push({ service: c.Service, exitCode: code });
  record('stop', `${c.Service} exit code after "docker compose stop"`, String(code), code === 0 || code === 143, '0 or 143 = shut down on SIGTERM; 137 = killed after the grace period');
}
data.stopSeconds = (Date.now() - stopStart) / 1000;
record('stop', 'time to stop the whole stack', fmtSec(data.stopSeconds), true);
finish();

function finish() {
  stack('down', '-v', '--remove-orphans');
  const md = [
    `# Container metrics, ${DAY}`,
    '',
    `Produced by \`node scripts/container-metrics.mjs\` at commit \`${data.commit}\`${data.dirty ? ' (working tree with uncommitted changes)' : ''}, image version \`${version}\`.`,
    `Host: Docker ${data.host.docker}, Compose ${data.host.compose}, ${data.host.os}, Node ${data.host.node}.`,
    `Idle time before the memory measurement: ${idleSeconds} s${flag('--e2e') ? ', after the end-to-end run' : ''}. Isolated Compose project \`exo-metrics\`, test overlay (database in memory).`,
    '',
    '| Section | Measurement | Value | Result | Note |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.map((x) => String(x).replaceAll('|', '/')).join(' | ')} |`),
    '',
    `Passed: ${passed}  Failed: ${failed}`,
  ].join('\n');
  writeFileSync(join(outDir, `container-metrics-${DAY}.md`), `${md}\n`);
  writeFileSync(join(outDir, `container-metrics-${DAY}.json`), `${JSON.stringify(data, null, 2)}\n`);
  console.log(`\nReport: docs/containerization/evidence/container-metrics-${DAY}.md\nPassed: ${passed}  Failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}
