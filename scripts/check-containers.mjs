#!/usr/bin/env node
// Static checks of the container setup: Dockerfiles, .dockerignore files and the Compose files. Needs no Docker
// daemon (only the `docker compose config` command, which reads and merges the files). Every rule of the
// containerization rubric that can be decided from the files is checked here; docs/containerization/README.md lists
// the checks. Usage: node scripts/check-containers.mjs    (prints one line per check and "Passed: N  Failed: M")
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`PASS  ${name}`); } else { failed += 1; console.log(`FAIL  ${name}${detail ? `  => ${detail}` : ''}`); }
}

// ---------------------------------------------------------------------------------------------------------------
// Dockerfiles
const NODE_SERVICES = ['identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway'];
const DOCKERFILES = {
  'services/base/Dockerfile': { context: 'services', base: true },
  ...Object.fromEntries(NODE_SERVICES.map((s) => [`services/${s}/Dockerfile`, { context: 'services', inherits: true, port: true }])),
  'services/inference/Dockerfile': { context: 'services/inference' },
  'services/assistant/Dockerfile': { context: 'services/assistant' },
  'web/Dockerfile': { context: 'web' },
  'db/Dockerfile': { context: 'db', job: true },
};
const instructions = (text) => text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const finalStage = (lines) => lines.slice(lines.map((l, i) => (/^FROM\s/i.test(l) ? i : -1)).filter((i) => i >= 0).pop());

for (const [file, o] of Object.entries(DOCKERFILES)) {
  const text = read(file);
  const lines = instructions(text);
  const final = finalStage(lines);
  check(`${file}: starts with the BuildKit syntax line`, text.split('\n')[0].startsWith('# syntax=docker/dockerfile:'));
  const froms = lines.filter((l) => /^FROM\s/i.test(l));
  check(`${file}: every base image is a tag or an ARG, never :latest`, froms.every((l) => !/:latest\b/.test(l)) && !/ARG \w+_IMAGE=[^\s:@]+\s*$/m.test(text));
  const users = final.filter((l) => /^USER\s/i.test(l)).map((l) => l.split(/\s+/)[1]);
  const user = users.pop();
  const baseUser = (read('services/base/Dockerfile').match(/^USER\s+(\S+)/m) ?? [])[1];
  const effective = user ?? (o.inherits ? baseUser : undefined);
  check(`${file}: runs as a numeric non-root user`, !!effective && !/^(root|0)(:|$)/.test(effective) && /^\d+/.test(effective), String(effective));
  const hasHealth = final.some((l) => /^HEALTHCHECK\s/i.test(l)) || (o.inherits && /^HEALTHCHECK\s/m.test(read('services/base/Dockerfile')));
  check(`${file}: ${o.job ? 'job image declares HEALTHCHECK NONE' : 'has a HEALTHCHECK (own or from the base image)'}`, o.job ? final.some((l) => /^HEALTHCHECK\s+NONE/i.test(l)) : hasHealth);
  if (!o.base && !o.job) check(`${file}: declares EXPOSE`, final.some((l) => /^EXPOSE\s/i.test(l)));
  check(`${file}: build context has a .dockerignore`, existsSync(join(root, o.context, '.dockerignore')));
  check(`${file}: no secret in ENV or ARG, no ADD from a URL`, !/^(ENV|ARG)\s+\w*(PASSWORD|SECRET|TOKEN|API_KEY)\w*=/im.test(text) && !/^ADD\s+https?:/im.test(text));
  if (!o.inherits) check(`${file}: dependency installs use a cache mount and leave no package cache in a layer`, !/(npm ci|pip install)/.test(text) || /--mount=type=cache[^\n]*(npm ci|pip install)|--mount=type=cache[^\n]*\\\n[^\n]*pip install|--mount=type=cache[^\n]*(python -m venv[^\n]*&&[^\n]*pip install)/.test(text.replace(/\\\n\s*/g, ' ')));
  check(`${file}: multi-stage or based on a shared image`, froms.length >= 2 || o.base || o.job);
}
const normalise = (s, f) => read(f).replace(/^COPY \w+\/package\.json \w+\/$/gm, '').replace(/exo-retrieval-platform/g, 'REPO').replaceAll(s, '@@').replace(/\b(3000|8080)\b/g, '@PORT@');
const reference = normalise('identity', 'services/identity/Dockerfile');
for (const s of NODE_SERVICES.slice(1)) {
  check(`services/${s}/Dockerfile differs from identity's only in name and port`, normalise(s, `services/${s}/Dockerfile`) === reference);
}
const dockerignoreServices = read('services/.dockerignore');
check('services/.dockerignore excludes node_modules, dist, coverage and the inference and assistant folders', ['node_modules', 'dist', 'coverage', 'inference', 'assistant'].every((p) => dockerignoreServices.includes(p)));
for (const py of ['inference', 'assistant']) {
  // The allow-list must admit every file the Dockerfile copies, or the build fails.
  const ignore = read(`services/${py}/.dockerignore`);
  const copied = [...read(`services/${py}/Dockerfile`).matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1].split(/\s+/)).filter((f) => !f.startsWith('--'));
  const admitted = (f) => ignore.split(/\r?\n/).includes(`!${f}`) || ignore.split(/\r?\n/).includes(`!${f}/`);
  check(`services/${py}/.dockerignore is an allow-list (tests never enter the build) that admits every file the Dockerfile copies`, /^\*$/m.test(ignore) && !/test_|tests/.test(ignore) && copied.length > 0 && copied.every(admitted));
}

// ---------------------------------------------------------------------------------------------------------------
// Compose files (merged by `docker compose config`)
const envFile = join(mkdtempSync(join(tmpdir(), 'exo-check-')), 'env');
writeFileSync(envFile, read('.env.example'));
const secretsDirMissing = !existsSync(join(root, 'secrets'));
function compose(files, extraEnv = {}) {
  const args = ['compose', '--env-file', envFile, '--profile', '*', ...files.flatMap((f) => ['-f', f]), 'config', '--format', 'json'];
  const r = spawnSync('docker', args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) return { error: (r.stderr || r.error?.message || '').trim().split('\n')[0] };
  return { config: JSON.parse(r.stdout) };
}
const BASE = 'docker-compose.yml';
const combos = {
  development: [BASE, 'docker-compose.override.yml'],
  debug: [BASE, 'docker-compose.override.yml', 'docker-compose.debug.yml'],
  test: [BASE, 'docker-compose.override.yml', 'docker-compose.test.yml'],
  production: [BASE, 'docker-compose.prod.yml'],
};
const merged = {};
for (const [name, files] of Object.entries(combos)) {
  const r = compose(files);
  check(`compose ${name}: ${files.join(' + ')} is valid`, !r.error, r.error);
  if (r.config) merged[name] = r.config;
}
// The merged files are also read with NO profile active (what `docker compose up` does). Compose 5.7 accepts a profiled
// node-base here, but an older Compose reported `service "gateway" declares unknown service "node-base"`; node-base
// therefore has no profile (replicas 0 instead), and this check keeps the normal case covered.
for (const [name, files] of Object.entries(combos)) {
  const r = spawnSync('docker', ['compose', '--env-file', envFile, ...files.flatMap((f) => ['-f', f]), 'config', '-q'], { cwd: root, encoding: 'utf8', env: { ...process.env, EXO_VERSION: read('VERSION').trim() } });
  check(`compose ${name}: valid with no profile active (the normal "up" case)`, r.status === 0, r.stderr.trim().split('\n')[0]);
}
const bakePlan = spawnSync('docker', ['compose', '--env-file', envFile, '-f', BASE, 'build', '--print'], { cwd: root, encoding: 'utf8' });
check('compose build --print without profiles: all Node services resolve the node-base context', bakePlan.status === 0 && /"base":\s*"target:node-base"/.test(bakePlan.stdout), bakePlan.stderr.trim().split('\n')[0]);
const baseOnly = compose([BASE]);
check('compose base: valid on its own (no secret or port is needed to read it)', !baseOnly.error, baseOnly.error);
const base = baseOnly.config;
const dev = merged.development;
const prod = merged.production;
const test = merged.test;

if (base) {
  const version = read('VERSION').trim();
  check('VERSION equals EXO_VERSION in .env.example and the default image tag', read('.env.example').includes(`EXO_VERSION=${version}`) && base.services.identity.image === `exo/identity:${version}`);
  const OWN = ['identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway', 'inference', 'assistant', 'web'];
  const svc = Object.entries(base.services);
  const running = svc.filter(([, s]) => !(s.profiles ?? []).length && s.deploy?.replicas !== 0);
  check('every image has an explicit tag, none is :latest', svc.every(([, s]) => /:[\w.\-]+(@sha256:[0-9a-f]{64})?$/.test(s.image) && !/:latest(@|$)/.test(s.image)), svc.filter(([, s]) => !/:[\w.\-]/.test(s.image)).map(([n]) => n).join(','));
  check('every running service has resource limits (memory and CPU)', running.every(([, s]) => s.deploy?.resources?.limits?.memory && s.deploy?.resources?.limits?.cpus), running.filter(([, s]) => !s.deploy?.resources?.limits?.memory).map(([n]) => n).join(','));
  check('every running service has a restart policy', running.every(([, s]) => s.restart === 'unless-stopped'), running.filter(([, s]) => s.restart !== 'unless-stopped').map(([n]) => n).join(','));
  const THIRD_PARTY_HEALTH_IN_IMAGE = new Set(); // none: every third-party image gets a healthcheck in Compose
  check('every running service has a healthcheck (own images: in the Dockerfile; third-party images: in Compose)', running.every(([n, s]) => OWN.includes(n) || s.healthcheck?.test || THIRD_PARTY_HEALTH_IN_IMAGE.has(n)), running.filter(([n, s]) => !OWN.includes(n) && !s.healthcheck?.test).map(([n]) => n).join(','));
  check('logging is size-limited for every service', svc.filter(([n]) => n !== 'node-base').every(([, s]) => s.logging?.options?.['max-size']));
  check('own images: read-only root (except nginx), no capabilities, no new privileges, init process', OWN.every((n) => {
    const s = base.services[n];
    return (n === 'web' || s.read_only === true) && s.cap_drop?.includes('ALL') && s.security_opt?.includes('no-new-privileges:true') && s.init === true;
  }));
  check('no service is privileged or uses the host network', svc.every(([, s]) => !s.privileged && s.network_mode !== 'host'));
  for (const net of ['app', 'data', 'monitoring', 'mail']) check(`network ${net} is internal (no route to the outside)`, base.networks[net]?.internal === true);
  check('base publishes no port and has no service on the "public" network', svc.every(([, s]) => !(s.ports ?? []).length && !('public' in (s.networks ?? {}))));
  check('persistent data has named volumes (PostgreSQL, RabbitMQ, Prometheus)', ['exo-db-data', 'exo-rabbitmq-data', 'exo-prometheus-data'].every((v) => v in base.volumes));
  check('the database is reachable only from the data network', Object.keys(base.services.db.networks).join() === 'data');
  check('the inference service has no HTTP route from the app network', !('app' in base.services.inference.networks));
  check('only the assistant is on the network "llm" (the one with a route to the Internet for a service container; published-port containers use "public"), and it is not on the data network', Object.entries(base.services).every(([n, s]) => ('llm' in (s.networks ?? {})) === (n === 'assistant')) && !('data' in base.services.assistant.networks) && !base.networks.llm?.internal);
  const nodeBaseUsers = ['identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway'].every((n) => base.services[n].build?.additional_contexts?.base === 'service:node-base');
  check('the six Node services are built on the shared base image (named context "base")', nodeBaseUsers);
  const redis = base.services.redis;
  check('redis runs as non-root user 999:1000 with read-only rootfs, no capabilities, no new privileges and init', redis?.user === '999:1000' && redis?.read_only === true && redis?.cap_drop?.includes('ALL') && redis?.security_opt?.includes('no-new-privileges:true') && redis?.init === true, JSON.stringify({ user: redis?.user, ro: redis?.read_only }));
  const cadvisor = base.services.cadvisor;
  check('cadvisor runs read-only with limits, healthcheck, no-new-privileges, monitoring network only and never privileged', !!cadvisor && !cadvisor.privileged && cadvisor.read_only === true && cadvisor.security_opt?.includes('no-new-privileges:true') && !!cadvisor.deploy?.resources?.limits?.memory && !!cadvisor.deploy?.resources?.limits?.cpus && !!cadvisor.healthcheck?.test && Object.keys(cadvisor.networks ?? {}).join() === 'monitoring');
}
const rawFiles = ['docker-compose.yml', 'docker-compose.override.yml', 'docker-compose.prod.yml', 'docker-compose.debug.yml', 'docker-compose.test.yml'].map((f) => [f, read(f)]);
check('no compose file contains a literal password, secret or token value', rawFiles.every(([, t]) => !/^\s+\w*(PASSWORD|SECRET|TOKEN)\w*:\s+(?![$"'\/{])\S+/m.test(t.replace(/#.*$/gm, ''))));
check('.gitignore keeps .env and secrets/ out of Git', /^\.env$/m.test(read('.gitignore')) && /^secrets\/$/m.test(read('.gitignore')));
check('web/Dockerfile uses current official nginx/nginx-unprivileged (not archived nginxinc/ or EOL 1.27)', /ARG NGINX_IMAGE=nginx\/nginx-unprivileged:1\.(2[89]|3\d)/.test(read('web/Dockerfile')) && !/nginxinc\//.test(read('web/Dockerfile')));
const webNginx = read('web/nginx.conf');
check('web/nginx.conf configures structured JSON access logs (escape=json + exo_json)', /log_format\s+exo_json\s+escape=json\b/.test(webNginx) && /access_log\s+\/var\/log\/nginx\/access\.log\s+exo_json;/.test(webNginx));
const promCfg = read('deploy/prometheus/prometheus.yml');
const grafanaDash = JSON.parse(read('deploy/grafana/dashboards/exo-overview.json'));
const dashExprs = (grafanaDash.panels ?? []).flatMap((p) => (p.targets ?? []).map((t) => t.expr ?? '')).join('\n');
check('Prometheus scrapes cAdvisor (cadvisor:8080) and Grafana dashboard charts container CPU and memory', /targets:\s*\["cadvisor:8080"\]/.test(promCfg) && dashExprs.includes('container_cpu_usage_seconds_total') && dashExprs.includes('container_memory_working_set_bytes'));
const ciYml = read('.github/workflows/ci.yml');
const scanScript = read('scripts/scan-images.sh');
check('CI job images scans built images with pinned Trivy (.trivyignore.yaml) before pushing', existsSync(join(root, '.trivyignore.yaml')) && /^TRIVY_IMAGE='[^']+@sha256:[0-9a-f]{64}'$/m.test(scanScript) && ciYml.includes('scripts/scan-images.sh') && ciYml.indexOf('scripts/scan-images.sh') < ciYml.indexOf('--push-only'));
check('one-command startup script scripts/stack-up.sh exists and enforces db -> migrate -> up', existsSync(join(root, 'scripts', 'stack-up.sh')) && read('scripts/stack-up.sh').includes('run --rm migrate'));
check('scripts/make-secrets.mjs restricts secrets/ directory mode to 0700', /0o700/.test(read('scripts/make-secrets.mjs')));

if (dev) {
  const published = Object.entries(dev.services).flatMap(([n, s]) => (s.ports ?? []).map((p) => [n, p]));
  check('development: every published port is bound to 127.0.0.1', published.every(([, p]) => p.host_ip === '127.0.0.1'), published.filter(([, p]) => p.host_ip !== '127.0.0.1').map(([n]) => n).join(','));
  check('development: a container is on the "public" network exactly when it publishes a port', Object.entries(dev.services).every(([, s]) => ('public' in (s.networks ?? {})) === !!(s.ports ?? []).length));
}
if (prod) {
  const published = Object.entries(prod.services).filter(([, s]) => (s.ports ?? []).length).map(([n]) => n).sort();
  check('production: only the web interface and Grafana publish a port', published.join() === 'grafana,web', published.join());
  const SECRET_KEY = /(PASSWORD|SECRET|TOKEN)$/;
  const plain = Object.entries(prod.services).flatMap(([n, s]) => Object.keys(s.environment ?? {}).filter((k) => SECRET_KEY.test(k)).map((k) => `${n}.${k}`));
  check('production: no secret is an environment variable value (only NAME_FILE references)', plain.length === 0, plain.join(','));
  const declared = new Set(Object.keys(prod.secrets ?? {}));
  const used = Object.values(prod.services).flatMap((s) => (s.secrets ?? []).map((x) => (typeof x === 'string' ? x : x.source)));
  check('production: every mounted secret is declared, every declared secret is used', used.every((u) => declared.has(u)) && [...declared].every((d) => used.includes(d)));
  const fileRefs = Object.entries(prod.services).flatMap(([, s]) => Object.entries(s.environment ?? {}).filter(([k]) => /_FILE$|__FILE$/.test(k)).map(([, v]) => v));
  check('production: every NAME_FILE points into /run/secrets and to a declared secret', fileRefs.every((v) => v.startsWith('/run/secrets/') && declared.has(v.slice('/run/secrets/'.length))));
  check('production: image versions have no default (EXO_VERSION is required)', /EXO_VERSION:\?/.test(read('docker-compose.prod.yml')));
  check('production: no development tool container (dbtools) and no database port', !('dbtools' in prod.services) && !(prod.services.db.ports ?? []).length);
  void secretsDirMissing;
}
if (test) {
  const OBS = ['jaeger', 'prometheus', 'alertmanager', 'loki', 'grafana', 'cadvisor'];
  check('test: no container restarts by itself and the observability stack is a separate profile', Object.entries(test.services).filter(([n]) => !['node-base'].includes(n) && !(test.services[n].profiles ?? []).includes('tools')).every(([n, s]) => s.restart === 'no' || (s.profiles ?? []).includes('observability') || OBS.includes(n)) && OBS.every((n) => (test.services[n].profiles ?? []).includes('observability')));
  check('test: the database is in memory (tmpfs), not in a volume', test.services.db.tmpfs?.includes('/var/lib/postgresql/data') && !(test.services.db.volumes ?? []).some((v) => v.target === '/var/lib/postgresql/data'));
}
const debug = merged.debug;
if (debug) {
  check('debug: the six Node services start with the inspector on a localhost-only port', ['identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway'].every((n) => debug.services[n].command?.some((c) => c.startsWith('--inspect')) && debug.services[n].ports.some((p) => p.host_ip === '127.0.0.1' && p.target === 9229)));
}

console.log(`\nPassed: ${passed}  Failed: ${failed}`);
process.exit(failed ? 1 : 0);
