import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Broker, JsonLogger, QUEUES } from '@exo/common';
import {
  MODEL_VERSION,
  RunningService,
  SKIP,
  USERS,
  call,
  startInProcess,
  tokenFor,
} from '@exo/common/dist/testing/integration';

/**
 * Integration test for Real-time Analytics against real RabbitMQ and real Redis (CI integration job):
 *  - publishes real analytics-bound domain events onto exo.events (JobQueued, TrainingEpochReported)
 *    so no orphaned commands or inference messages are left in retrieval/registry queues
 *  - verifies the analytics service consumes them from `analytics.pipeline-events`, strips PII, persists to Redis
 *    ZSET, updates sliding-window aggregates, and pushes live SSE frames within the <= 2 s latency budget.
 */
describe('analytics service (integration)', { skip: SKIP }, () => {
  let svc: RunningService;
  let publisher: Broker;

  before(async () => {
    process.env.JWT_SECRET ??= 'integration-test-jwt-secret-0123456789abcdef';
    process.env.INTERNAL_TOKEN ??= 'integration-test-internal-token-0123456789';
    process.env.ANALYTICS_ANON_SALT = 'integration-test-salt';
    delete process.env.METRICS_PORT;
    const { AppModule } = await import('./app.module');
    svc = await startInProcess(AppModule, 'analytics');
    publisher = new Broker('analytics-int-pub', process.env.AMQP_URL!, new JsonLogger('analytics-int-pub'));
    publisher.start();
    for (let i = 0; i < 40 && !publisher.connected; i++) await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 40; i++) {
      const r = await call(`${svc.url}/health/ready`);
      if (r.status === 200) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  after(async () => {
    await publisher?.close();
    await svc?.close();
  });

  test('consumes real RabbitMQ pipeline events, strips PII, updates sliding windows and pushes SSE under 2 s', async () => {
    const tom = tokenFor(USERS.tom);
    const anna = tokenFor(USERS.anna);
    assert.equal((await call(`${svc.url}/v1/diagnostics`, { token: tom })).status, 403);
    assert.equal((await call(`${svc.url}/v1/diagnostics`, { token: anna })).status, 200);

    const ac = new AbortController();
    const sse = await fetch(`${svc.url}/v1/stream?window=5m`, {
      headers: { authorization: `Bearer ${tom}`, accept: 'text/event-stream' },
      signal: ac.signal,
    });
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    const decoder = new TextDecoder();

    let buf = '';
    const waitForText = async (needle: string) => {
      const deadline = Date.now() + 5_000;
      while (!buf.includes(needle) && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
      return buf;
    };

    await waitForText('event: snapshot');

    const jobId = randomUUID();
    const runId = `int-run-${randomUUID().slice(0, 8)}`;
    const t0 = Date.now();
    await publisher.publish('JobQueued', {
      jobId,
      modelVersionId: MODEL_VERSION.usable,
      ownerUserId: USERS.tom.id,
      spectrumBins: 8,
      queuedAt: new Date(t0).toISOString(),
    });
    await publisher.publish('TrainingEpochReported', {
      runId,
      modelId: 'M3-int-check',
      epoch: 1,
      totalEpochs: 5,
      trainNll: -1.4,
      valNll: -1.3,
      bestValNll: -1.3,
      epochDurationMs: 120,
      reportedAt: new Date(t0 + 20).toISOString(),
    });

    await waitForText(jobId);
    const streamText = await waitForText(runId);
    const elapsedMs = Date.now() - t0;
    assert.ok(streamText.includes('event: update'), 'received live SSE update frame');
    assert.ok(streamText.includes(jobId), 'JobQueued propagated over RabbitMQ -> SSE');
    assert.ok(streamText.includes(runId), 'TrainingEpochReported propagated over RabbitMQ -> SSE');
    assert.equal(streamText.includes(USERS.tom.id), false, 'raw user UUID never appears in SSE stream');
    assert.ok(elapsedMs < 2_000, `end-to-end RabbitMQ -> analytics -> SSE latency ${elapsedMs} ms must be < 2000 ms`);

    // Poll snapshot briefly so Redis connection & ZSET persistence have settled on CI runners.
    let snap = await call(`${svc.url}/v1/snapshot?window=5m`, { token: anna });
    for (let i = 0; i < 30; i++) {
      const redisOk = !process.env.REDIS_URL || snap.body?.staffDiagnostics?.redisState === 'connected';
      if (snap.status === 200 && snap.body.summary.jobsQueued >= 1 && snap.body.trainingRuns.length >= 1 && redisOk) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
      snap = await call(`${svc.url}/v1/snapshot?window=5m`, { token: anna });
    }
    assert.equal(snap.status, 200);
    assert.ok(snap.body.summary.jobsQueued >= 1);
    assert.ok(snap.body.trainingRuns.some((r: { runId: string }) => r.runId === runId));
    assert.equal(snap.body.staffDiagnostics.brokerConnected, true);
    if (process.env.REDIS_URL) {
      assert.equal(snap.body.staffDiagnostics.redisState, 'connected');
    }
    assert.equal(QUEUES.analyticsPipelineEvents.name, 'analytics.pipeline-events');

    ac.abort();
    await reader.cancel().catch(() => undefined);
  });
});
