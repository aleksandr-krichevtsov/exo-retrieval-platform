#!/usr/bin/env node
/**
 * Executable HTTP load and stress benchmark for the Exo Retrieval platform.
 *
 * Runs three reproducible load experiments locally without Docker or external network:
 *   1. Real Express API Gateway (`services/gateway/dist/app.js`) concurrency curve at
 *      1, 5, 10, 20 and 40 simultaneous virtual users (100–200 requests per stage, real JWT HS256
 *      verification, correlation IDs, Prometheus histogram, HTTP proxy to a local stub upstream).
 *   2. Real Express API Gateway rate-limiter stress test at production defaults (120 rpm, burst 30):
 *      60 concurrent burst requests from Client A (expects 30 HTTP 200 + 30 HTTP 429 with
 *      Retry-After >= 1) while Client B concurrently sends 10 requests (expects 10/10 HTTP 200).
 *   3. Real FastAPI inference service (`services/inference`, uvicorn HTTP server):
 *      - `MODEL_BACKEND=stub` (8-bin demo grid) at concurrency 1, 5, 10 (30–40 requests/stage);
 *      - `MODEL_BACKEND=surrogate` (52-bin trained 5-flow ensemble `surrogate-abc-v1.npz`,
 *        single CPU thread per BA K1) at concurrency 1, 2, 4 (20 requests/stage).
 *
 * Usage:
 *   node scripts/load-test-platform.mjs            # print summary
 *   node scripts/load-test-platform.mjs --write    # also write docs/testing/evidence/load-test-results.{json,md}
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, platform, release, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');

// Load built gateway and jsonwebtoken from services/.
const requireFromGateway = createRequire(resolve(ROOT, 'services/gateway/package.json'));
const requireFromCommon = createRequire(resolve(ROOT, 'services/common/package.json'));
const { createGateway } = requireFromGateway('./dist/app.js');
const jwt = requireFromCommon('jsonwebtoken');

const JWT_SECRET = 'loadtest-jwt-secret-0123456789abcdef0123456789abcdef';

function makeToken(sub, roles = ['researcher']) {
  return jwt.sign({ sub, roles }, JWT_SECRET, {
    algorithm: 'HS256',
    issuer: 'exo-identity',
    expiresIn: '1h',
  });
}

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  // Nearest-rank percentile (consistent with k6 / NIST R-3 upper-tail conservative reporting).
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(latenciesMs, statuses, wallMs) {
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const total = latenciesMs.length;
  const ok200 = statuses[200] ?? 0;
  return {
    requests: total,
    wallMs: Number(wallMs.toFixed(1)),
    rps: Number((total / (wallMs / 1000)).toFixed(1)),
    meanMs: Number((sum / Math.max(1, total)).toFixed(2)),
    p50Ms: pct(sorted, 50),
    p95Ms: pct(sorted, 95),
    p99Ms: pct(sorted, 99),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    statuses,
    errorRatePct: Number(((100 * (total - ok200)) / Math.max(1, total)).toFixed(2)),
  };
}

async function runPool(concurrency, totalRequests, fn) {
  const latencies = [];
  const statuses = {};
  let nextIdx = 0;
  const startedAll = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) return;
      const t0 = performance.now();
      const status = await fn(idx);
      latencies.push(performance.now() - t0);
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return summarize(latencies, statuses, performance.now() - startedAll);
}

function listen(server) {
  return new Promise((res) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      res({ port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((res) => server.close(() => res()));
}

async function runGatewayExperiments() {
  // Fast local JSON upstream standing in for catalog/registry/identity/retrieval behind the real Express gateway.
  const payload = JSON.stringify([
    {
      id: '00000000-0000-4000-8000-000000000211',
      model: 'surrogate-maf5',
      stage: 2,
      version: '0.1.0',
      status: 'active',
      calibrationPassed: true,
    },
  ]);
  const upstream = createServer((req, res) => {
    if (req.url === '/health/ready') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(payload);
  });
  const up = await listen(upstream);

  // 1. Concurrency curve (high rate limit so pure gateway overhead + JWT + proxy latency is measured).
  const { app: gwCurveApp } = createGateway({
    routes: { catalog: up.url, identity: up.url, retrieval: up.url, registry: up.url },
    jwtSecret: JWT_SECRET,
    ratePerMinute: 100_000,
    burst: 100_000,
  });
  const gwCurveServer = createServer(gwCurveApp);
  const gwCurve = await listen(gwCurveServer);

  const tokens = Array.from({ length: 40 }, (_, i) => makeToken(`vu-${i}`));
  // Warmup
  await fetch(`${gwCurve.url}/api/catalog/model-versions?usable=true`, {
    headers: { authorization: `Bearer ${tokens[0]}` },
  });

  const gatewayStages = [];
  for (const vus of [1, 5, 10, 20, 40]) {
    const reqs = Math.max(100, vus * 5);
    const stats = await runPool(vus, reqs, async (idx) => {
      const r = await fetch(`${gwCurve.url}/api/catalog/model-versions?usable=true`, {
        headers: { authorization: `Bearer ${tokens[idx % vus]}` },
      });
      await r.arrayBuffer();
      return r.status;
    });
    gatewayStages.push({ vus, ...stats });
    console.log(
      `[gateway] VUs=${String(vus).padStart(2)} reqs=${stats.requests} rps=${stats.rps} p50=${stats.p50Ms}ms p95=${stats.p95Ms}ms p99=${stats.p99Ms}ms err=${stats.errorRatePct}%`,
    );
  }
  await closeServer(gwCurveServer);

  // 2. Rate-limiter stress test at production defaults (120 rpm, burst 30).
  const { app: gwLimitApp } = createGateway({
    routes: { catalog: up.url, identity: up.url, retrieval: up.url, registry: up.url },
    jwtSecret: JWT_SECRET,
    ratePerMinute: 120,
    burst: 30,
  });
  const gwLimitServer = createServer(gwLimitApp);
  const gwLimit = await listen(gwLimitServer);

  const floodToken = makeToken('flood-user');
  const normalToken = makeToken('normal-user');
  const retryAfterValues = [];
  const floodStatuses = {};
  const normalStatuses = {};

  const floodReqs = Array.from({ length: 60 }, async () => {
    const r = await fetch(`${gwLimit.url}/api/catalog/model-versions`, {
      headers: { authorization: `Bearer ${floodToken}` },
    });
    const ra = r.headers.get('retry-after');
    if (r.status === 429 && ra) retryAfterValues.push(Number(ra));
    await r.arrayBuffer();
    floodStatuses[r.status] = (floodStatuses[r.status] ?? 0) + 1;
  });
  const normalReqs = Array.from({ length: 10 }, async () => {
    const r = await fetch(`${gwLimit.url}/api/catalog/model-versions`, {
      headers: { authorization: `Bearer ${normalToken}` },
    });
    await r.arrayBuffer();
    normalStatuses[r.status] = (normalStatuses[r.status] ?? 0) + 1;
  });
  await Promise.all([...floodReqs, ...normalReqs]);
  await closeServer(gwLimitServer);
  await closeServer(upstream);

  const rateLimitStress = {
    configuredRpm: 120,
    configuredBurst: 30,
    floodClientTotal: 60,
    floodStatuses,
    retryAfterMinSec: retryAfterValues.length ? Math.min(...retryAfterValues) : 0,
    retryAfterMaxSec: retryAfterValues.length ? Math.max(...retryAfterValues) : 0,
    isolatedClientTotal: 10,
    isolatedStatuses: normalStatuses,
    passed:
      (floodStatuses[200] ?? 0) === 30 &&
      (floodStatuses[429] ?? 0) === 30 &&
      retryAfterValues.length === 30 &&
      retryAfterValues.every((v) => v >= 1) &&
      (normalStatuses[200] ?? 0) === 10,
  };
  console.log(
    `[rate-limit] flood=${JSON.stringify(floodStatuses)} isolated=${JSON.stringify(normalStatuses)} passed=${rateLimitStress.passed}`,
  );
  return { gatewayStages, rateLimitStress };
}

function findInferencePython() {
  const win = resolve(ROOT, 'services/inference/.venv/Scripts/python.exe');
  if (existsSync(win)) return win;
  const nix = resolve(ROOT, 'services/inference/.venv/bin/python');
  if (existsSync(nix)) return nix;
  return 'python3';
}

function parseHeldoutCsv() {
  const raw = readFileSync(resolve(ROOT, 'docs/ml/examples/abc_heldout_planet_4.csv'), 'utf8');
  return raw
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [w, d, e] = line.split(',').map(Number);
      return { wavelength_um: w, depth: d, depth_err: e };
    });
}

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/health/live`);
      if (r.ok) return true;
    } catch {
      // retry until up
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function runInferenceBackendLoad(backendName, port, bodyObj, stageDefs) {
  const py = findInferencePython();
  const env = {
    ...process.env,
    http_proxy: '',
    https_proxy: '',
    NO_PROXY: '127.0.0.1,localhost',
    OMP_NUM_THREADS: '1',
    OPENBLAS_NUM_THREADS: '1',
    MKL_NUM_THREADS: '1',
    MODEL_BACKEND: backendName,
    PORT: String(port),
    AMQP_URL: '',
  };
  // Launch uvicorn without the RabbitMQ worker thread so pure HTTP POST /infer is measured.
  const code = [
    'import os, uvicorn',
    'import model_backend, surrogate_backend',
    'from service import InferenceService',
    'from api import create_app',
    'backend = model_backend.create_backend(os.environ["MODEL_BACKEND"])',
    'backend.load()',
    'app = create_app(InferenceService(backend))',
    'uvicorn.run(app, host="127.0.0.1", port=int(os.environ["PORT"]), log_level="warning")',
  ].join('; ');

  const proc = spawn(py, ['-c', code], {
    cwd: resolve(ROOT, 'services/inference'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const up = await waitForHealth(baseUrl, 25_000);
    if (!up) throw new Error(`Inference server (${backendName}) failed to start: ${stderr}`);

    const modelInfo = await (await fetch(`${baseUrl}/model`)).json();
    const payloadStr = JSON.stringify(bodyObj);
    // Warmup call
    const warm = await fetch(`${baseUrl}/infer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payloadStr,
    });
    if (!warm.ok) throw new Error(`Warmup /infer failed (${warm.status}): ${await warm.text()}`);

    const stages = [];
    for (const { vus, requests } of stageDefs) {
      const stats = await runPool(vus, requests, async () => {
        const r = await fetch(`${baseUrl}/infer`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payloadStr,
        });
        await r.arrayBuffer();
        return r.status;
      });
      stages.push({ vus, ...stats });
      console.log(
        `[inference:${backendName}] VUs=${vus} reqs=${stats.requests} rps=${stats.rps} p50=${stats.p50Ms}ms p95=${stats.p95Ms}ms max=${stats.maxMs}ms err=${stats.errorRatePct}%`,
      );
    }
    return { modelInfo, stages };
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function main() {
  const { gatewayStages, rateLimitStress } = await runGatewayExperiments();

  const stubBody = {
    spectrum: [1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3].map((w) => ({
      wavelength_um: w,
      depth: 0.0145,
      depth_err: 0.00004,
    })),
    parameters: ['temperature', 'log_h2o', 'log_ch4'],
  };
  const surrogateBody = {
    spectrum: parseHeldoutCsv(),
    parameters: ['temperature', 'log_h2o', 'log_co2', 'log_ch4', 'log_co', 'log_nh3'],
  };

  const inferenceStub = await runInferenceBackendLoad('stub', 18081, stubBody, [
    { vus: 1, requests: 30 },
    { vus: 5, requests: 30 },
    { vus: 10, requests: 40 },
  ]);
  const inferenceSurrogate = await runInferenceBackendLoad('surrogate', 18082, surrogateBody, [
    { vus: 1, requests: 20 },
    { vus: 2, requests: 20 },
    { vus: 4, requests: 20 },
  ]);

  const payload = {
    generatedAtUtc: new Date().toISOString(),
    environment: {
      os: `${platform()} ${release()}`,
      cpuModel: (cpus()[0]?.model ?? 'unknown').trim(),
      cpuCores: cpus().length,
      memoryGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
      nodeVersion: process.version,
    },
    gatewayConcurrency: gatewayStages,
    rateLimitStress,
    inferenceStub,
    inferenceSurrogate,
  };

  if (WRITE) {
    const evDir = resolve(ROOT, 'docs/testing/evidence');
    mkdirSync(evDir, { recursive: true });
    writeFileSync(join(evDir, 'load-test-results.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');

    const md = [
      '# Platform Load and Stress Test Results (`scripts/load-test-platform.mjs`)',
      '',
      `Measured on ${payload.generatedAtUtc.slice(0, 10)} (${payload.environment.os}, ${payload.environment.cpuModel}, ${payload.environment.cpuCores} logical cores, ${payload.environment.memoryGiB} GiB RAM, Node ${payload.environment.nodeVersion}).`,
      '',
      '## 1. Real Express API Gateway concurrency curve',
      '',
      'Authenticated `GET /api/catalog/model-versions?usable=true` through `services/gateway` (real HS256 JWT check, correlation ID, Prometheus histogram, HTTP proxy to a local JSON upstream; rate limit raised so pure proxy overhead is measured).',
      '',
      '| Concurrent VUs | Requests | Throughput (req/s) | Mean (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Error rate |',
      '|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...gatewayStages.map(
        (s) =>
          `| ${s.vus} | ${s.requests} | ${s.rps} | ${s.meanMs} | ${s.p50Ms} | ${s.p95Ms} | ${s.p99Ms} | ${s.maxMs} | ${s.errorRatePct} % |`,
      ),
      '',
      '## 2. Gateway rate-limiter stress test (production defaults: 120 rpm, burst 30)',
      '',
      `- Flood client (60 concurrent requests): \`200\` = **${rateLimitStress.floodStatuses[200] ?? 0}**, \`429\` = **${rateLimitStress.floodStatuses[429] ?? 0}** (\`Retry-After\`: ${rateLimitStress.retryAfterMinSec}–${rateLimitStress.retryAfterMaxSec} s).`,
      `- Concurrent isolated client (10 requests): \`200\` = **${rateLimitStress.isolatedStatuses[200] ?? 0} / 10**.`,
      `- Verdict: **${rateLimitStress.passed ? 'PASS' : 'FAIL'}**.`,
      '',
      '## 3. Real FastAPI inference service (`POST /infer`, `OMP_NUM_THREADS=1`)',
      '',
      `### 3a. StubBackend (\`${inferenceStub.modelInfo.softwareVersion}\`, 8-bin demo spectrum)`,
      '',
      '| Concurrent VUs | Requests | Throughput (req/s) | p50 (ms) | p95 (ms) | Max (ms) | Error rate |',
      '|---:|---:|---:|---:|---:|---:|---:|',
      ...inferenceStub.stages.map(
        (s) => `| ${s.vus} | ${s.requests} | ${s.rps} | ${s.p50Ms} | ${s.p95Ms} | ${s.maxMs} | ${s.errorRatePct} % |`,
      ),
      '',
      `### 3b. SurrogateBackend (\`${inferenceSurrogate.modelInfo.softwareVersion}\`, 52-bin ABC held-out Planet 4, 2,000 posterior samples + OOD flag)`,
      '',
      '`InferenceService` deliberately serialises model runs behind one lock (one CPU core per worker, BA K1), so concurrent requests queue cleanly with 0 % error rate while per-request wait scales with queue depth.',
      '',
      '| Concurrent VUs | Requests | Throughput (req/s) | p50 (ms) | p95 (ms) | Max (ms) | Error rate |',
      '|---:|---:|---:|---:|---:|---:|---:|',
      ...inferenceSurrogate.stages.map(
        (s) => `| ${s.vus} | ${s.requests} | ${s.rps} | ${s.p50Ms} | ${s.p95Ms} | ${s.maxMs} | ${s.errorRatePct} % |`,
      ),
      '',
    ].join('\n');
    writeFileSync(join(evDir, 'load-test-results.md'), md, 'utf8');
    console.log('Wrote docs/testing/evidence/load-test-results.{json,md}');
  }

  if (!rateLimitStress.passed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
