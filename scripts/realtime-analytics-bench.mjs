#!/usr/bin/env node
/**
 * Empirical Real-time Analytics benchmark (Criterion 9):
 *
 * Runs the real compiled `services/analytics` NestJS application behind the real compiled
 * `services/gateway` Express proxy (real JWT auth, real SSE proxy streaming, real ingestion
 * anonymizer and sliding-window processor) and measures:
 *   1. End-to-end event -> anonymizer -> sliding-window processor -> SSE hub -> gateway -> client
 *      delivery latency across 1, 10, 25, and 50 concurrent SSE clients (target <= 2,000 ms).
 *   2. Zero-PII verification across 100 % of captured SSE frames (raw user UUIDs & emails absent).
 *   3. Disconnect -> missed-events -> reconnect + snapshot resync recovery time.
 *   4. Live RBAC & gateway security checks (401 unauth, 403 researcher diagnostics, 200 curator,
 *      404 internal endpoint blocked at gateway).
 *
 * Usage:
 *   node scripts/realtime-analytics-bench.mjs --write
 *   node scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const LIVE_IDX = process.argv.indexOf('--live-url');
const LIVE_URL = LIVE_IDX >= 0 ? process.argv[LIVE_IDX + 1] : null;

const servicesRequire = createRequire(join(ROOT, 'services', 'package.json'));

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(values) {
  const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  return {
    samples: values.length,
    minMs: values.length ? Number(Math.min(...values).toFixed(2)) : 0,
    meanMs: Number(mean.toFixed(2)),
    p50Ms: percentile(values, 50),
    p95Ms: percentile(values, 95),
    p99Ms: percentile(values, 99),
    maxMs: values.length ? Number(Math.max(...values).toFixed(2)) : 0,
  };
}

function createSseClient(url, token) {
  const ac = new AbortController();
  const waiters = new Map();
  const arrived = new Map();
  let snapshotReceived = false;
  let snapshotResolve;
  const snapshotReady = new Promise((r) => {
    snapshotResolve = r;
  });
  let totalBytes = 0;
  let piiLeaks = 0;
  const forbiddenStrings = [];

  const done = (async () => {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
      signal: ac.signal,
    });
    if (res.status !== 200 || !res.body) {
      throw new Error(`SSE connect failed with HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done: eof } = await reader.read();
        if (eof) break;
        const text = decoder.decode(value, { stream: true });
        totalBytes += text.length;
        for (const s of forbiddenStrings) {
          if (text.includes(s)) piiLeaks += 1;
        }
        buffer += text;
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const data = block
            .split(/\r?\n/)
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trimStart())
            .join('\n');
          if (!data) continue;
          const frame = JSON.parse(data);
          if (frame.type === 'snapshot' && !snapshotReceived) {
            snapshotReceived = true;
            snapshotResolve(frame.snapshot);
          } else if (frame.type === 'update' && frame.event?.jobId) {
            const nowTs = performance.now();
            const w = waiters.get(frame.event.jobId);
            if (w) {
              waiters.delete(frame.event.jobId);
              w(nowTs);
            } else if (!arrived.has(frame.event.jobId)) {
              arrived.set(frame.event.jobId, nowTs);
            }
          }
        }
      }
    } catch (e) {
      if (!ac.signal.aborted) throw e;
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  })();

  return {
    snapshotReady,
    addForbidden(str) {
      if (!forbiddenStrings.includes(str)) forbiddenStrings.push(str);
    },
    waitForJob(jobId, timeoutMs = 10_000) {
      if (arrived.has(jobId)) {
        const ts = arrived.get(jobId);
        arrived.delete(jobId);
        return Promise.resolve(ts);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(jobId);
          reject(new Error(`Timed out after ${timeoutMs} ms waiting for SSE frame ${jobId}`));
        }, timeoutMs);
        waiters.set(jobId, (ts) => {
          clearTimeout(timer);
          resolve(ts);
        });
      });
    },
    stats() {
      return { totalBytes, piiLeaks };
    },
    async close() {
      ac.abort();
      await done.catch(() => undefined);
    },
  };
}

async function runLocalBenchmark() {
  const jwt = servicesRequire('jsonwebtoken');
  const common = servicesRequire('./common/dist/index.js');
  const { AppModule } = servicesRequire('./analytics/dist/app.module.js');
  const { AnalyticsService } = servicesRequire('./analytics/dist/analytics.service.js');
  const { createGateway } = servicesRequire('./gateway/dist/app.js');

  const JWT_SECRET = 'bench-jwt-secret-0123456789abcdef0123456789abcdef';
  const INTERNAL_TOKEN = 'bench-internal-token-0123456789abcdef';
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.ANALYTICS_ANON_SALT = 'bench-salt-2026-12-16';
  process.env.ANALYTICS_MAX_CLIENTS = '200';
  process.env.ANALYTICS_HEARTBEAT_MS = '30000';
  delete process.env.AMQP_URL;
  delete process.env.REDIS_URL;

  const app = await common.createService(AppModule, 'analytics', 'Analytics bench', 'Bench');
  await app.listen(0, '127.0.0.1');
  const analyticsPort = app.getHttpServer().address().port;
  const analyticsUrl = `http://127.0.0.1:${analyticsPort}`;
  const service = app.get(AnalyticsService);

  const { app: gwApp } = createGateway({
    routes: { analytics: analyticsUrl },
    routeTimeoutsMs: { analytics: 3_600_000 },
    optionalRoutes: ['analytics'],
    jwtSecret: JWT_SECRET,
    ratePerMinute: 10_000,
    burst: 1_000,
  });
  const gwServer = createServer(gwApp);
  await new Promise((resolve) => gwServer.listen(0, '127.0.0.1', resolve));
  const gwUrl = `http://127.0.0.1:${gwServer.address().port}`;

  const rawUserUuid = '99999999-8888-4777-8666-555555555555';
  const rawEmail = 'sensitive.researcher@example.org';
  const mvId = '00000000-0000-4000-8000-000000000211';

  const researcherToken = jwt.sign({ roles: ['researcher'] }, JWT_SECRET, {
    algorithm: 'HS256',
    subject: rawUserUuid,
    issuer: 'exo-identity',
    expiresIn: 600,
  });
  const curatorToken = jwt.sign({ roles: ['curator'] }, JWT_SECRET, {
    algorithm: 'HS256',
    subject: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    issuer: 'exo-identity',
    expiresIn: 600,
  });

  try {
    // 1. Live security & RBAC checks through the real Gateway
    const unauthStatus = (await fetch(`${gwUrl}/api/analytics/v1/snapshot`)).status;
    const researcherDiagStatus = (
      await fetch(`${gwUrl}/api/analytics/v1/diagnostics`, { headers: { authorization: `Bearer ${researcherToken}` } })
    ).status;
    const curatorDiagStatus = (
      await fetch(`${gwUrl}/api/analytics/v1/diagnostics`, { headers: { authorization: `Bearer ${curatorToken}` } })
    ).status;
    const internalBlockedStatus = (
      await fetch(`${gwUrl}/api/analytics/internal/events/training-epoch`, {
        method: 'POST',
        headers: { authorization: `Bearer ${curatorToken}`, 'content-type': 'application/json' },
        body: '{}',
      })
    ).status;

    const securityChecks = {
      unauthenticatedSnapshotStatus: unauthStatus,
      researcherDiagnosticsStatus: researcherDiagStatus,
      curatorDiagnosticsStatus: curatorDiagStatus,
      gatewayInternalBlockedStatus: internalBlockedStatus,
      allPassed:
        unauthStatus === 401 &&
        researcherDiagStatus === 403 &&
        curatorDiagStatus === 200 &&
        internalBlockedStatus === 404,
    };

    // 2. Multi-client SSE fan-out latency benchmark (1, 10, 25, 50 concurrent clients)
    const tiers = [1, 10, 25, 50];
    const eventsPerTier = 20;
    const tierResults = [];
    let totalPiiLeaks = 0;
    let totalBytesInspected = 0;

    for (const clientCount of tiers) {
      const clients = Array.from({ length: clientCount }, () =>
        createSseClient(`${gwUrl}/api/analytics/v1/stream?window=5m`, researcherToken),
      );
      for (const c of clients) {
        c.addForbidden(rawUserUuid);
        c.addForbidden(rawEmail);
      }
      await Promise.all(clients.map((c) => c.snapshotReady));

      const latencies = [];
      const tierStart = performance.now();

      for (let i = 0; i < eventsPerTier; i++) {
        const jobId = randomUUID();
        const queuedAt = new Date().toISOString();
        const startedAt = new Date().toISOString();
        const finishedAt = new Date(Date.now() + 180).toISOString();

        const waits = clients.map((c) => c.waitForJob(jobId));
        const t0 = performance.now();
        await service.handleBrokerEvent(
          'JobQueued',
          { jobId, modelVersionId: mvId, ownerUserId: rawUserUuid, email: rawEmail, spectrumBins: 52, queuedAt },
          { messageId: randomUUID(), type: 'JobQueued', queue: 'analytics.pipeline-events', attempt: 1 },
        );
        const arrivals = await Promise.all(waits);
        for (const tEnd of arrivals) latencies.push(tEnd - t0);

        // Also complete the job so sliding-window aggregates reflect real lifecycle metrics
        await service.handleBrokerEvent(
          'InferenceStarted',
          { jobId, startedAt },
          { messageId: randomUUID(), type: 'InferenceStarted', queue: 'analytics.pipeline-events', attempt: 1 },
        );
        await service.handleBrokerEvent(
          'InferenceCompleted',
          {
            jobId,
            startedAt,
            finishedAt,
            oodScore: i % 5 === 0 ? 13.4 : 4.2,
            oodThreshold: 11.65,
            softwareVersion: 'surrogate-maf5-0.1.0',
            parameters: [{ code: 'temperature', median: 1200, ci68: [1100, 1300], ci95: [1000, 1400] }],
          },
          { messageId: randomUUID(), type: 'InferenceCompleted', queue: 'analytics.pipeline-events', attempt: 1 },
        );
      }

      const tierDurationMs = performance.now() - tierStart;
      for (const c of clients) {
        const st = c.stats();
        totalPiiLeaks += st.piiLeaks;
        totalBytesInspected += st.totalBytes;
        await c.close();
      }

      const summary = summarize(latencies);
      tierResults.push({
        concurrentClients: clientCount,
        eventsPublished: eventsPerTier,
        totalFrameDeliveries: latencies.length,
        durationMs: Number(tierDurationMs.toFixed(1)),
        deliveredFramesPerSec: Number(((latencies.length / tierDurationMs) * 1000).toFixed(1)),
        latency: summary,
        within2000msTarget: summary.p95Ms <= 2000 && summary.maxMs <= 2000,
      });
    }

    // 3. Disconnect & reconnect resync benchmark
    const c1 = createSseClient(`${gwUrl}/api/analytics/v1/stream?window=5m`, researcherToken);
    await c1.snapshotReady;
    await c1.close(); // simulate sudden network disconnect

    const missedJobIds = [randomUUID(), randomUUID()];
    for (const jid of missedJobIds) {
      await service.handleBrokerEvent(
        'JobQueued',
        { jobId: jid, modelVersionId: mvId, ownerUserId: rawUserUuid, spectrumBins: 52, queuedAt: new Date().toISOString() },
        { messageId: randomUUID(), type: 'JobQueued', queue: 'analytics.pipeline-events', attempt: 1 },
      );
    }

    const tReconnect0 = performance.now();
    const c2 = createSseClient(`${gwUrl}/api/analytics/v1/stream?window=5m`, researcherToken);
    const resyncedSnap = await c2.snapshotReady;
    const reconnectResyncMs = Number((performance.now() - tReconnect0).toFixed(2));
    await c2.close();

    const recoveredIds = new Set(resyncedSnap.recentEvents.map((e) => e.jobId));
    const reconnectCheck = {
      missedEventsIngestedWhileOffline: missedJobIds.length,
      allMissedEventsPresentInResyncedSnapshot: missedJobIds.every((id) => recoveredIds.has(id)),
      reconnectAndResyncMs: reconnectResyncMs,
      within2000msTarget: reconnectResyncMs <= 2000,
    };

    return {
      generatedAt: new Date().toISOString(),
      mode: 'in-process-gateway-and-analytics-service',
      environment: {
        node: process.version,
        os: `${platform()} ${release()}`,
        cpuCount: cpus().length,
        totalRamGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
      },
      targetLatencyMs: 2000,
      securityChecks,
      piiAudit: {
        bytesInspected: totalBytesInspected,
        rawPiiLeaksFound: totalPiiLeaks,
        passed: totalPiiLeaks === 0 && totalBytesInspected > 0,
      },
      fanOutTiers: tierResults,
      reconnectCheck,
      allPassed:
        securityChecks.allPassed &&
        totalPiiLeaks === 0 &&
        tierResults.every((t) => t.within2000msTarget) &&
        reconnectCheck.allMissedEventsPresentInResyncedSnapshot &&
        reconnectCheck.within2000msTarget,
    };
  } finally {
    gwServer.close();
    await app.close();
  }
}

async function runLiveDockerCheck(baseUrl) {
  const loginRes = await fetch(`${baseUrl}/api/identity/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'tom.novak@example.org', password: 'Test-password-1' }),
  });
  if (!loginRes.ok) throw new Error(`Login failed on ${baseUrl}: HTTP ${loginRes.status}`);
  const { accessToken } = await loginRes.json();

  const models = await (
    await fetch(`${baseUrl}/api/catalog/model-versions?usable=true`, {
      headers: { authorization: `Bearer ${accessToken}` },
    })
  ).json();
  const grid = await (
    await fetch(`${baseUrl}/api/retrieval/grid`, {
      headers: { authorization: `Bearer ${accessToken}` },
    })
  ).json();

  const sse = createSseClient(`${baseUrl}/api/analytics/v1/stream?window=5m`, accessToken);
  await sse.snapshotReady;

  const latencies = [];
  for (let i = 0; i < 5; i++) {
    const rows = grid.bins.map((b) => `${b.wavelengthUm},${(0.0145 + Math.random() * 1e-4).toFixed(7)},0.00004`);
    const form = new FormData();
    form.append('source', 'Simulation, analytics benchmark');
    form.append('reductionPipeline', 'none: generated by the script');
    form.append('file', new Blob([['wavelength_um,depth,depth_err', ...rows].join('\n') + '\n'], { type: 'text/csv' }), `rt-${i}.csv`);
    const up = await (
      await fetch(`${baseUrl}/api/retrieval/spectra`, {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: form,
      })
    ).json();

    const t0 = performance.now();
    const jobRes = await fetch(`${baseUrl}/api/retrieval/jobs`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ spectrumId: up.id, modelVersionId: models[0].id }),
    });
    const job = await jobRes.json();
    const arrivedAt = await sse.waitForJob(job.id);
    latencies.push(arrivedAt - t0);
  }
  await sse.close();

  const summary = summarize(latencies);
  return {
    generatedAt: new Date().toISOString(),
    mode: 'live-docker-compose-stack',
    targetUrl: baseUrl,
    targetLatencyMs: 2000,
    endToEndJobSubmitToSseDelivery: summary,
    within2000msTarget: summary.p95Ms <= 2000,
    allPassed: summary.p95Ms <= 2000 && summary.samples === 5,
  };
}

function renderMarkdown(data) {
  const lines = [
    '# Real-time Analytics Benchmark Evidence',
    '',
    `- **Generated (UTC):** \`${data.generatedAt}\``,
    `- **Mode:** \`${data.mode}\``,
    `- **Host:** Node \`${data.environment.node}\`, \`${data.environment.os}\`, \`${data.environment.cpuCount}\` CPUs, \`${data.environment.totalRamGiB} GiB\` RAM`,
    `- **Application Target End-to-End Latency:** \`<= ${data.targetLatencyMs} ms\``,
    `- **Overall Verdict:** **${data.allPassed ? 'PASS' : 'FAIL'}**`,
    '',
    '## 1. Multi-Client SSE Fan-Out Latency (through real Express Gateway + NestJS Analytics)',
    '',
    '| Concurrent SSE clients | Events published | Delivered frames | Throughput (frames/s) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target `<= 2,000 ms` |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---|',
    ...data.fanOutTiers.map(
      (t) =>
        `| ${t.concurrentClients} | ${t.eventsPublished} | ${t.totalFrameDeliveries} | ${t.deliveredFramesPerSec} | ${t.latency.p50Ms} | ${t.latency.p95Ms} | ${t.latency.p99Ms} | ${t.latency.maxMs} | ${t.within2000msTarget ? 'PASS' : 'FAIL'} |`,
    ),
    '',
    '## 2. PII Anonymization Audit on Captured SSE Traffic',
    '',
    `- **SSE payload bytes inspected:** \`${data.piiAudit.bytesInspected.toLocaleString('en-US')}\``,
    `- **Raw user UUIDs / e-mails detected:** \`${data.piiAudit.rawPiiLeaksFound}\``,
    `- **Status:** **${data.piiAudit.passed ? 'PASS' : 'FAIL'}**`,
    '',
    '## 3. Disconnect & Reconnect Resync Recovery',
    '',
    `- **Events ingested while client offline:** \`${data.reconnectCheck.missedEventsIngestedWhileOffline}\``,
    `- **All missed events restored in resynced snapshot:** \`${data.reconnectCheck.allMissedEventsPresentInResyncedSnapshot}\``,
    `- **Reconnect + full snapshot resync time:** \`${data.reconnectCheck.reconnectAndResyncMs} ms\``,
    '',
    '## 4. Live Gateway Security & RBAC Verification',
    '',
    `- Unauthenticated \`GET /api/analytics/v1/snapshot\`: HTTP \`${data.securityChecks.unauthenticatedSnapshotStatus}\` (expected \`401\`)`,
    `- Researcher \`GET /api/analytics/v1/diagnostics\`: HTTP \`${data.securityChecks.researcherDiagnosticsStatus}\` (expected \`403\`)`,
    `- Curator \`GET /api/analytics/v1/diagnostics\`: HTTP \`${data.securityChecks.curatorDiagnosticsStatus}\` (expected \`200\`)`,
    `- Gateway blocked \`POST /api/analytics/internal/events/training-epoch\`: HTTP \`${data.securityChecks.gatewayInternalBlockedStatus}\` (expected \`404\`)`,
    '',
  ];
  return lines.join('\n');
}

const result = LIVE_URL ? await runLiveDockerCheck(LIVE_URL) : await runLocalBenchmark();

if (WRITE && !LIVE_URL) {
  const dir = join(ROOT, 'docs', 'realtime-analytics', 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'benchmark-results.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  writeFileSync(join(dir, 'benchmark-results.md'), `${renderMarkdown(result)}\n`, 'utf8');
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.allPassed ? 0 : 1);
