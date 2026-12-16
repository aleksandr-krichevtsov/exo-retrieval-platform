import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AddressInfo } from 'node:net';
import * as jwt from 'jsonwebtoken';
import { INestApplication, Module } from '@nestjs/common';
import { AuthGuard, JsonLogger, authGuardProvider, createService } from '@exo/common';
import { AnalyticsController } from './analytics.controller';
import {
  ANALYTICS_ANONYMIZER,
  ANALYTICS_BROKER,
  ANALYTICS_HUB,
  ANALYTICS_PROCESSOR,
  ANALYTICS_REDIS,
  AnalyticsService,
} from './analytics.service';
import { PiiAnonymizer, redactSensitiveText } from './anonymizer';
import { AnalyticsHealthController } from './health.controller';
import { AnalyticsProcessor, computeLatencyStats, percentile } from './processor';
import { AnalyticsRedisStore, RedisCommandClient, RedisSubscriberClient } from './redis-store';
import { AnalyticsStreamHub, formatSseFrame } from './stream-hub';
import { NormalizedAnalyticsEvent } from './types';

const JWT_SECRET = 'analytics-test-jwt-secret-0123456789abcdef0123456789';
const INTERNAL_TOKEN = 'analytics-test-internal-token-0123456789abcdef';
const MV_A = '00000000-0000-4000-8000-000000000211';
const MV_B = '00000000-0000-4000-8000-000000000212';
const USER_TOM = '11111111-1111-4111-8111-111111111111';
const USER_LEA = '22222222-2222-4222-8222-222222222222';
const JOB_1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const JOB_2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const JOB_3 = 'aaaaaaaa-0000-4000-8000-000000000003';

function signToken(sub: string, roles: string[]): string {
  return jwt.sign({ roles }, JWT_SECRET, {
    algorithm: 'HS256',
    subject: sub,
    issuer: 'exo-identity',
    expiresIn: 300,
  });
}

function makeFakeRedis(opts: { ready?: boolean; fail?: boolean } = {}) {
  const zset = new Map<string, number>();
  const published: { channel: string; message: string }[] = [];
  const listeners = new Map<string, (msg: string) => void>();
  let ready = opts.ready ?? true;
  let fail = opts.fail ?? false;

  const cmd: RedisCommandClient = {
    get isReady() {
      return ready;
    },
    async zAdd(_key, member) {
      if (fail) throw new Error('redis write error');
      zset.set(member.value, member.score);
      return 1;
    },
    async zRemRangeByScore(_key, _min, max) {
      if (fail) throw new Error('redis prune error');
      const maxNum = Number(max);
      for (const [val, score] of [...zset.entries()]) {
        if (score <= maxNum) zset.delete(val);
      }
      return 1;
    },
    async zRangeByScore(_key, min) {
      if (fail) throw new Error('redis read error');
      const minNum = Number(min);
      return [...zset.entries()]
        .filter(([, score]) => score >= minNum)
        .sort((a, b) => a[1] - b[1])
        .map(([val]) => val);
    },
    async expire() {
      if (fail) throw new Error('redis expire error');
      return 1;
    },
    async publish(channel, message) {
      if (fail) throw new Error('redis publish error');
      published.push({ channel, message });
      return 1;
    },
    async close() {
      ready = false;
    },
  };

  const sub: RedisSubscriberClient = {
    get isReady() {
      return ready;
    },
    async subscribe(channel, listener) {
      if (fail) throw new Error('redis subscribe error');
      listeners.set(channel, listener);
    },
    async unsubscribe(channel) {
      listeners.delete(channel);
    },
    async close() {
      ready = false;
    },
  };

  return {
    cmd,
    sub,
    zset,
    published,
    emit(channel: string, raw: string) {
      listeners.get(channel)?.(raw);
    },
    setReady(v: boolean) {
      ready = v;
    },
    setFail(v: boolean) {
      fail = v;
    },
  };
}

test('PiiAnonymizer strips raw user IDs and emails and emits salted non-reversible pseudonyms', () => {
  const anon = new PiiAnonymizer('unit-test-salt-value');
  const t0 = Date.parse('2026-12-16T12:00:00.000Z');

  const queued = anon.normalize(
    'JobQueued',
    {
      jobId: JOB_1,
      modelVersionId: MV_A,
      ownerUserId: USER_TOM,
      email: 'tom.novak@example.org',
      fullName: 'Tom Novak',
      spectrumBins: 52,
      queuedAt: '2026-12-16T11:59:59.800Z',
    },
    { eventId: 'ev-1', receivedAtMs: t0 },
  );

  assert.match(queued.actorAnonId ?? '', /^anon_[0-9a-f]{12}$/);
  assert.equal(queued.processingLagMs, 200);
  const serialized = JSON.stringify(queued);
  assert.equal(serialized.includes(USER_TOM), false, 'raw ownerUserId never stored');
  assert.equal(serialized.includes('tom.novak@example.org'), false, 'raw email never stored');
  assert.equal(serialized.includes('Tom Novak'), false, 'raw name never stored');

  // Same user hashes consistently under one salt, differently for another user or salt.
  const other = anon.pseudonymize(USER_LEA);
  assert.notEqual(queued.actorAnonId, other);
  assert.equal(anon.pseudonymize(USER_TOM), queued.actorAnonId);
  assert.notEqual(new PiiAnonymizer('other-salt').pseudonymize(USER_TOM), queued.actorAnonId);
  assert.equal(anon.pseudonymize(''), undefined);

  // Error text redaction strips emails, JWT tokens, and raw UUIDs.
  const redacted = redactSensitiveText(
    `Failed for tom.novak@example.org (${USER_TOM}) with Bearer abc.def.ghi\nnext line`,
  );
  assert.equal(redacted?.includes('tom.novak@example.org'), false);
  assert.equal(redacted?.includes(USER_TOM), false);
  assert.equal(redacted?.includes('abc.def.ghi'), false);
  assert.match(redacted ?? '', /\[redacted-email\]/);
  assert.match(redacted ?? '', /\[redacted-id\]/);
  assert.match(redacted ?? '', /Bearer \[redacted\]/);

  // ResultProduced strips provenance.agentUserId and raw ownerUserId.
  const produced = anon.normalize(
    'ResultProduced',
    {
      jobId: JOB_1,
      ownerUserId: USER_TOM,
      modelVersionId: MV_A,
      isInDistribution: false,
      oodScore: 14.2,
      oodThreshold: 11.65,
      parameters: [{ parameterId: 1 }],
      provenance: {
        agentUserId: USER_TOM,
        softwareVersion: 'surrogate-maf5-0.1.0',
        activityStartedAt: '2026-12-16T11:59:59.850Z',
        activityEndedAt: '2026-12-16T12:00:00.000Z',
      },
    },
    { eventId: 'ev-2', receivedAtMs: t0 },
  );
  assert.equal(JSON.stringify(produced).includes(USER_TOM), false);
  assert.equal(produced.isInDistribution, false);
  assert.equal(produced.inferenceDurationMs, 150);
  assert.equal(produced.parameterCount, 1);

  // InferenceFailed redacts sensitive reason text.
  const failed = anon.normalize(
    'InferenceFailed',
    { jobId: JOB_2, reason: `User tom.novak@example.org error ${USER_TOM}`, finishedAt: '2026-12-16T12:00:00.000Z' },
    { eventId: 'ev-3', receivedAtMs: t0 },
  );
  assert.equal(JSON.stringify(failed).includes('tom.novak@example.org'), false);
  assert.equal(JSON.stringify(failed).includes(USER_TOM), false);

  // TrainingEpochReported normalizes cleanly.
  const epoch = anon.normalize(
    'TrainingEpochReported',
    {
      runId: 'run-1',
      modelId: 'M4-flow0',
      epoch: 4,
      totalEpochs: 20,
      trainNll: -1.8,
      valNll: -1.65,
      bestValNll: -1.7,
      epochDurationMs: 320.5,
      reportedAt: '2026-12-16T12:00:00.000Z',
    },
    { eventId: 'ev-4', receivedAtMs: t0 },
  );
  assert.equal(epoch.training?.epoch, 4);
  assert.equal(epoch.training?.modelId, 'M4-flow0');
});

test('AnalyticsProcessor computes sliding windows, percentiles, queue depth, OOD/failure rates, dedup and filters', () => {
  let clock = Date.parse('2026-12-16T12:00:00.000Z');
  const anon = new PiiAnonymizer('proc-salt');
  const proc = new AnalyticsProcessor(() => clock);

  assert.equal(percentile([], 95), null);
  assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 50);
  assert.deepEqual(computeLatencyStats([]), { avg: null, p50: null, p95: null, max: null, samples: 0 });

  // Job 1 full lifecycle (in-distribution, MV_A): queued -> started (wait 100ms) -> completed (infer 200ms) -> stored (e2e 350ms)
  const evQueued1 = anon.normalize(
    'JobQueued',
    {
      jobId: JOB_1,
      modelVersionId: MV_A,
      ownerUserId: USER_TOM,
      spectrumBins: 52,
      queuedAt: new Date(clock).toISOString(),
    },
    { eventId: 'm-q1', receivedAtMs: clock },
  );
  assert.ok(proc.ingest(evQueued1));
  assert.equal(proc.ingest(evQueued1), null, 'duplicate eventId is deduplicated');
  assert.equal(proc.deduplicatedEvents, 1);
  assert.deepEqual(proc.liveCounts(clock), { queueDepth: 1, inFlightJobs: 0 });

  clock += 100;
  proc.ingest(
    anon.normalize(
      'InferenceStarted',
      { jobId: JOB_1, startedAt: new Date(clock).toISOString() },
      { eventId: 'm-s1', receivedAtMs: clock },
    ),
  );
  assert.deepEqual(proc.liveCounts(clock), { queueDepth: 0, inFlightJobs: 1 });

  clock += 200;
  proc.ingest(
    anon.normalize(
      'InferenceCompleted',
      {
        jobId: JOB_1,
        startedAt: new Date(clock - 200).toISOString(),
        finishedAt: new Date(clock).toISOString(),
        oodScore: 4.5,
        oodThreshold: 11.65,
        softwareVersion: 'surrogate-maf5-0.1.0',
        parameters: [{ code: 'temperature' }],
      },
      { eventId: 'm-c1', receivedAtMs: clock },
    ),
  );
  assert.deepEqual(proc.liveCounts(clock), { queueDepth: 0, inFlightJobs: 0 });

  clock += 50;
  proc.ingest(
    anon.normalize('ResultStored', { jobId: JOB_1, resultId: 'res-1' }, { eventId: 'm-r1', receivedAtMs: clock }),
  );

  // Job 2 (OOD flagged, MV_B, inference 600ms)
  clock += 1000;
  proc.ingest(
    anon.normalize(
      'JobQueued',
      {
        jobId: JOB_2,
        modelVersionId: MV_B,
        ownerUserId: USER_LEA,
        spectrumBins: 52,
        queuedAt: new Date(clock).toISOString(),
      },
      { eventId: 'm-q2', receivedAtMs: clock },
    ),
  );
  clock += 50;
  proc.ingest(
    anon.normalize(
      'InferenceStarted',
      { jobId: JOB_2, startedAt: new Date(clock).toISOString() },
      { eventId: 'm-s2', receivedAtMs: clock },
    ),
  );
  clock += 600;
  proc.ingest(
    anon.normalize(
      'InferenceCompleted',
      {
        jobId: JOB_2,
        startedAt: new Date(clock - 600).toISOString(),
        finishedAt: new Date(clock).toISOString(),
        oodScore: 15.5,
        oodThreshold: 11.65,
        softwareVersion: 'surrogate-maf5-0.1.0',
        parameters: [{ code: 'temperature' }],
      },
      { eventId: 'm-c2', receivedAtMs: clock },
    ),
  );

  // Job 3 (Failed, MV_A)
  clock += 500;
  proc.ingest(
    anon.normalize(
      'JobQueued',
      {
        jobId: JOB_3,
        modelVersionId: MV_A,
        ownerUserId: USER_TOM,
        spectrumBins: 52,
        queuedAt: new Date(clock).toISOString(),
      },
      { eventId: 'm-q3', receivedAtMs: clock },
    ),
  );
  clock += 20;
  proc.ingest(
    anon.normalize(
      'InferenceFailed',
      { jobId: JOB_3, reason: 'model NaN', finishedAt: new Date(clock).toISOString() },
      { eventId: 'm-f3', receivedAtMs: clock },
    ),
  );

  // Real training epoch event
  proc.ingest(
    anon.normalize(
      'TrainingEpochReported',
      {
        runId: 'run-maf-1',
        modelId: 'M3-flow0',
        epoch: 5,
        totalEpochs: 50,
        trainNll: -2.1,
        valNll: -1.95,
        bestValNll: -1.95,
        epochDurationMs: 410,
        reportedAt: new Date(clock).toISOString(),
      },
      { eventId: 'm-t1', receivedAtMs: clock },
    ),
  );

  const snap5m = proc.snapshot({ window: '5m' }, undefined, clock);
  assert.equal(snap5m.buckets.length, 30);
  assert.equal(snap5m.summary.jobsQueued, 3);
  assert.equal(snap5m.summary.jobsCompleted, 2);
  assert.equal(snap5m.summary.jobsFailed, 1);
  assert.equal(snap5m.summary.resultsStored, 1);
  assert.equal(snap5m.summary.inferenceLatencyMs.avg, 400);
  assert.equal(snap5m.summary.inferenceLatencyMs.p95, 600);
  assert.equal(snap5m.summary.queueWaitMs.avg, 75);
  assert.equal(snap5m.summary.endToEndLatencyMs.avg, 350);
  assert.equal(snap5m.summary.oodFlaggedCount, 1);
  assert.equal(snap5m.summary.oodEvaluatedCount, 2);
  assert.equal(snap5m.summary.oodRatePct, 50);
  assert.equal(snap5m.summary.meanOodScore, 10);
  assert.equal(snap5m.summary.failureRatePct, 33.3);
  assert.equal(snap5m.byModelVersion.length, 2);
  assert.equal(snap5m.trainingRuns.length, 1);
  assert.equal(snap5m.trainingRuns[0].progressPct, 10);

  // Filters: modelVersionId, reliability, eventType
  const mvASnap = proc.snapshot({ window: '5m', modelVersionId: MV_A }, undefined, clock);
  assert.equal(mvASnap.summary.jobsCompleted, 1);
  assert.equal(mvASnap.summary.jobsFailed, 1);

  const oodOnly = proc.snapshot({ window: '5m', reliability: 'oodFlagged' }, undefined, clock);
  assert.equal(oodOnly.summary.jobsCompleted, 1);
  assert.equal(oodOnly.summary.oodFlaggedCount, 1);

  const failedOnly = proc.snapshot({ window: '5m', reliability: 'failed' }, undefined, clock);
  assert.equal(failedOnly.summary.jobsFailed, 1);
  assert.equal(failedOnly.summary.jobsCompleted, 0);

  // Sliding-window eviction: advance 2 minutes -> 1m window drops earlier events while 5m keeps them.
  clock += 120_000;
  const snap1mAfter = proc.snapshot({ window: '1m' }, undefined, clock);
  assert.equal(snap1mAfter.summary.eventsTotal, 0);
  assert.equal(snap1mAfter.buckets.length, 6);
  const snap5mAfter = proc.snapshot({ window: '5m' }, undefined, clock);
  assert.equal(snap5mAfter.summary.jobsCompleted, 2);

  // Advance 16 minutes -> max retention evicts all stale events and training runs.
  clock += 16 * 60_000;
  const snap15mAfter = proc.snapshot({ window: '15m' }, undefined, clock);
  assert.equal(snap15mAfter.summary.eventsTotal, 0);
  assert.equal(snap15mAfter.trainingRuns.length, 0);
});

test('AnalyticsStreamHub enforces capacity, broadcasts cached frames, drops slow clients and sends heartbeats', () => {
  const hub = new AnalyticsStreamHub({ maxClients: 2, heartbeatMs: 0, maxBackpressureStrikes: 2 });
  const proc = new AnalyticsProcessor(() => 1_700_000_000_000);
  const snap = proc.snapshot({ window: '5m' });

  const makeMockRes = (backpressure = false) => {
    const chunks: string[] = [];
    let ended = false;
    return {
      chunks,
      get writableEnded() {
        return ended;
      },
      destroyed: false,
      write(chunk: string) {
        chunks.push(chunk);
        return !backpressure;
      },
      end() {
        ended = true;
      },
    };
  };

  const c1 = makeMockRes(false);
  const c2 = makeMockRes(true);
  const c3 = makeMockRes(false);

  const id1 = hub.subscribe(c1 as never, { window: '5m' }, false, snap);
  const id2 = hub.subscribe(c2 as never, { window: '5m' }, false, snap);
  const id3 = hub.subscribe(c3 as never, { window: '5m' }, false, snap);
  assert.ok(id1 && id2);
  assert.equal(id3, null, 'third client refused when maxClients=2');
  assert.equal(hub.activeClients, 2);
  assert.match(c1.chunks[0], /^event: snapshot\ndata: /);

  const ev: NormalizedAnalyticsEvent = {
    eventId: 'ev-live',
    type: 'InferenceStarted',
    occurredAt: '2026-12-16T12:00:00.000Z',
    occurredAtMs: 1_700_000_000_000,
    receivedAt: '2026-12-16T12:00:00.005Z',
    receivedAtMs: 1_700_000_000_005,
    processingLagMs: 5,
    jobId: JOB_1,
  };

  // c2 already took 1 strike on snapshot write; second write triggers slow-client eviction.
  const delivered = hub.broadcast(ev, (f) => proc.snapshot(f));
  assert.equal(delivered, 1);
  assert.equal(hub.activeClients, 1);
  assert.equal(hub.droppedSlowClients, 1);
  assert.equal(c2.writableEnded, true);
  assert.match(c1.chunks[1], /^event: update\ndata: /);

  assert.equal(hub.sendHeartbeat('2026-12-16T12:00:15.000Z'), 1);
  assert.match(c1.chunks[2], /^: heartbeat /);
  assert.match(formatSseFrame('test', { a: 1 }), /^event: test\ndata: \{"a":1\}\n\n$/);

  hub.closeAll();
  assert.equal(hub.activeClients, 0);
  assert.equal(c1.writableEnded, true);
});

test('AnalyticsRedisStore hydrates ZSET, fans out Pub/Sub from peer replicas, ignores self-echo and fails open', async () => {
  const logger = new JsonLogger('analytics-test');
  const fake = makeFakeRedis({ ready: true });
  const storeA = new AnalyticsRedisStore(fake.cmd, fake.sub, logger, 'replica-A');
  const storeB = new AnalyticsRedisStore(fake.cmd, fake.sub, logger, 'replica-B');

  const receivedByB: NormalizedAnalyticsEvent[] = [];
  await storeB.startSubscriber((ev) => receivedByB.push(ev));

  const ev: NormalizedAnalyticsEvent = {
    eventId: 'ev-pub-1',
    type: 'JobQueued',
    occurredAt: '2026-12-16T12:00:00.000Z',
    occurredAtMs: Date.now(),
    receivedAt: '2026-12-16T12:00:00.002Z',
    receivedAtMs: Date.now() + 2,
    processingLagMs: 2,
    jobId: JOB_1,
    modelVersionId: MV_A,
    actorAnonId: 'anon_0123456789ab',
  };

  assert.equal(await storeA.persistAndBroadcast(ev), true);
  assert.equal(storeA.pubsubPublished, 1);
  assert.equal(fake.published.length, 1);

  // Deliver replica-A's broadcast to replica-B -> accepted!
  fake.emit(fake.published[0].channel, fake.published[0].message);
  assert.equal(receivedByB.length, 1);
  assert.equal(receivedByB[0].eventId, 'ev-pub-1');
  assert.equal(storeB.pubsubReceived, 1);

  // Self-echo from replica-B is ignored.
  fake.emit(fake.published[0].channel, JSON.stringify({ originInstanceId: 'replica-B', event: ev }));
  assert.equal(receivedByB.length, 1);

  // Warm-up loadRecent reads stored event from ZSET.
  const loaded = await storeB.loadRecent();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].eventId, 'ev-pub-1');

  // Fail-open when Redis errors or disconnects.
  fake.setFail(true);
  assert.equal(await storeA.persistAndBroadcast(ev), false);
  assert.deepEqual(await storeB.loadRecent(), []);
  fake.setReady(false);
  assert.equal(storeA.state, 'degraded');
  assert.equal(await storeA.persistAndBroadcast(ev), false);

  const disabled = new AnalyticsRedisStore(null, null, logger);
  assert.equal(disabled.state, 'disabled');
  assert.equal(await disabled.persistAndBroadcast(ev), false);
  await storeA.close();
  await storeB.close();
});

const apps: INestApplication[] = [];
after(async () => {
  for (const app of apps) await app.close();
});

test('HTTP API: auth (401), RBAC (403 researcher vs 200 curator), internal training ingest, live SSE frames and health', async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.INTERNAL_TOKEN = INTERNAL_TOKEN;
  const fakeRedis = makeFakeRedis({ ready: true });
  const logger = new JsonLogger('analytics-http-test');
  const fakeBroker = {
    connected: true,
    subscribe: async () => undefined,
    start: () => undefined,
    close: async () => undefined,
  };

  @Module({
    controllers: [AnalyticsController, AnalyticsHealthController],
    providers: [
      { provide: ANALYTICS_ANONYMIZER, useValue: new PiiAnonymizer('http-test-salt') },
      { provide: ANALYTICS_PROCESSOR, useValue: new AnalyticsProcessor() },
      { provide: ANALYTICS_REDIS, useValue: new AnalyticsRedisStore(fakeRedis.cmd, fakeRedis.sub, logger, 'http-r1') },
      { provide: ANALYTICS_HUB, useValue: new AnalyticsStreamHub({ maxClients: 20, heartbeatMs: 0 }) },
      { provide: ANALYTICS_BROKER, useValue: fakeBroker },
      AnalyticsService,
      authGuardProvider(AuthGuard),
    ],
  })
  class TestAnalyticsModule {}

  const app = await createService(TestAnalyticsModule, 'analytics', 'Analytics test', 'Test');
  await app.listen(0, '127.0.0.1');
  apps.push(app);
  const service = app.get(AnalyticsService);
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  const researcherToken = signToken(USER_TOM, ['researcher']);
  const curatorToken = signToken(USER_LEA, ['curator']);

  // Public health endpoints
  assert.deepEqual(await (await fetch(`${base}/health/live`)).json(), { status: 'ok' });
  const readyOk = await fetch(`${base}/health/ready`);
  assert.equal(readyOk.status, 200);
  assert.equal((await readyOk.json()).messageBroker, 'ok');

  // Unauthenticated requests get 401
  assert.equal((await fetch(`${base}/v1/snapshot`)).status, 401);
  assert.equal((await fetch(`${base}/v1/stream`)).status, 401);
  assert.equal((await fetch(`${base}/v1/diagnostics`)).status, 401);

  // RBAC: researcher gets 403 on /v1/diagnostics and snapshot omits staffDiagnostics; curator gets 200 + staffDiagnostics
  assert.equal(
    (await fetch(`${base}/v1/diagnostics`, { headers: { authorization: `Bearer ${researcherToken}` } })).status,
    403,
  );
  const diagRes = await fetch(`${base}/v1/diagnostics`, { headers: { authorization: `Bearer ${curatorToken}` } });
  assert.equal(diagRes.status, 200);
  assert.equal((await diagRes.json()).brokerConnected, true);

  const resSnap = await (
    await fetch(`${base}/v1/snapshot?window=5m`, { headers: { authorization: `Bearer ${researcherToken}` } })
  ).json();
  assert.equal('staffDiagnostics' in resSnap, false);
  const curSnap = await (
    await fetch(`${base}/v1/snapshot?window=5m`, { headers: { authorization: `Bearer ${curatorToken}` } })
  ).json();
  assert.equal(curSnap.staffDiagnostics.redisState, 'connected');

  // Open authenticated SSE stream and verify live update pushes immediately without polling
  const ac = new AbortController();
  const sseRes = await fetch(`${base}/v1/stream?window=5m`, {
    headers: { authorization: `Bearer ${researcherToken}`, accept: 'text/event-stream' },
    signal: ac.signal,
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();

  const readUntil = async (needle: string): Promise<string> => {
    let acc = '';
    while (!acc.includes(needle)) {
      const { value, done } = await reader.read();
      if (done) break;
      acc += decoder.decode(value, { stream: true });
    }
    return acc;
  };

  const firstChunk = await readUntil('\n\n');
  assert.match(firstChunk, /^event: snapshot\ndata: /);

  // Ingest a real domain event while SSE client is connected -> receives live `update` frame
  const nowIso = new Date().toISOString();
  await service.handleBrokerEvent(
    'JobQueued',
    { jobId: JOB_1, modelVersionId: MV_A, ownerUserId: USER_TOM, spectrumBins: 52, queuedAt: nowIso },
    { messageId: 'broker-ev-1', type: 'JobQueued', queue: 'analytics.pipeline-events', attempt: 1 },
  );

  const updateChunk = await readUntil('event: update');
  assert.match(updateChunk, /event: update/);
  assert.equal(updateChunk.includes(USER_TOM), false, 'SSE stream never leaks raw ownerUserId');

  // Internal training-epoch endpoint: rejects missing token (403), accepts valid internal token (202)
  assert.equal(
    (
      await fetch(`${base}/internal/events/training-epoch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).status,
    403,
  );
  const epochRes = await fetch(`${base}/internal/events/training-epoch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': INTERNAL_TOKEN },
    body: JSON.stringify({
      runId: 'run-live',
      modelId: 'M4-flow0',
      epoch: 1,
      totalEpochs: 10,
      trainNll: -1.1,
      valNll: -1.05,
      bestValNll: -1.05,
      epochDurationMs: 250,
      reportedAt: nowIso,
    }),
  });
  assert.equal(epochRes.status, 202);

  // DLQ counters increment cleanly
  service.onInvalidMessage(
    { messageId: 'bad-1', type: 'InferenceCompleted', queue: 'analytics.pipeline-events', attempt: 1 },
    'missing required property',
  );
  service.onExhaustedMessage(
    { messageId: 'exh-1', type: 'InferenceCompleted', queue: 'analytics.pipeline-events', attempt: 5 },
    new Error('downstream error'),
  );
  assert.equal(service.diagnostics().deadLetteredInvalid, 1);
  assert.equal(service.diagnostics().deadLetteredExhausted, 1);

  // Broker disconnect makes /health/ready return 503
  fakeBroker.connected = false;
  assert.equal((await fetch(`${base}/health/ready`)).status, 503);

  ac.abort();
  await reader.cancel().catch(() => undefined);
});

test('createService builds AppModule cleanly with Swagger OpenAPI without PostgreSQL', async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.INTERNAL_TOKEN = INTERNAL_TOKEN;
  delete process.env.AMQP_URL;
  delete process.env.REDIS_URL;
  const { AppModule } = await import('./app.module');
  const app = await createService(AppModule, 'analytics', 'Analytics', 'Test');
  apps.push(app);
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const doc = await (await fetch(`${base}/openapi.json`)).json();
  assert.ok(doc.paths['/v1/snapshot']);
  assert.ok(doc.paths['/v1/stream']);
  assert.ok(doc.paths['/v1/diagnostics']);
});

test('AnalyticsProcessor guards out-of-order JobQueued, aligns buckets 1:1, deduplicates rejected job failureRatePct, and avoids hydrate dedup inflation', () => {
  const anon = new PiiAnonymizer('unit-salt');
  const clock = Date.parse('2026-12-16T14:00:07.321Z'); // intentionally non-10s-aligned timestamp
  const proc = new AnalyticsProcessor(() => clock);

  // Out-of-order fast job: InferenceStarted + InferenceCompleted arrive BEFORE JobQueued
  const jFast = '44444444-0000-4000-8000-000000000004';
  proc.ingest(
    anon.normalize(
      'InferenceStarted',
      { jobId: jFast, startedAt: new Date(clock).toISOString() },
      { eventId: 'oo-1', receivedAtMs: clock },
    ),
  );
  proc.ingest(
    anon.normalize(
      'InferenceCompleted',
      {
        jobId: jFast,
        startedAt: new Date(clock).toISOString(),
        finishedAt: new Date(clock + 10).toISOString(),
        oodScore: 2.0,
        oodThreshold: 10.0,
        parameters: [{ code: 'temperature' }],
      },
      { eventId: 'oo-2', receivedAtMs: clock + 10 },
    ),
  );
  proc.ingest(
    anon.normalize(
      'JobQueued',
      {
        jobId: jFast,
        modelVersionId: MV_A,
        ownerUserId: USER_TOM,
        spectrumBins: 52,
        queuedAt: new Date(clock - 5).toISOString(),
      },
      { eventId: 'oo-3', receivedAtMs: clock + 15 },
    ),
  );
  assert.deepEqual(proc.liveCounts(clock + 20), { queueDepth: 0, inFlightJobs: 0 });

  // Rejected job: emits both InferenceCompleted and ResultRejected -> 1 failed out of 2 terminal jobs = 50% (not 33.3%)
  const jRej = '55555555-0000-4000-8000-000000000005';
  proc.ingest(
    anon.normalize(
      'InferenceCompleted',
      {
        jobId: jRej,
        startedAt: new Date(clock + 20).toISOString(),
        finishedAt: new Date(clock + 30).toISOString(),
        oodScore: 3.0,
        oodThreshold: 10.0,
        parameters: [{ code: 'temperature' }],
      },
      { eventId: 'rej-1', receivedAtMs: clock + 30 },
    ),
  );
  proc.ingest(
    anon.normalize(
      'ResultRejected',
      { jobId: jRej, reason: 'schema mismatch for tom@example.org' },
      { eventId: 'rej-2', receivedAtMs: clock + 40 },
    ),
  );
  const snap = proc.snapshot({ window: '1m' }, undefined, clock + 40);
  assert.equal(snap.summary.failureRatePct, 50);
  const bucketSum = snap.buckets.reduce((acc, b) => acc + b.events, 0);
  assert.equal(bucketSum, snap.summary.eventsTotal, 'sum of aligned bucket events equals summary.eventsTotal');

  // Re-queuing a rejected/failed job IS allowed to move queueDepth to 1.
  proc.ingest(
    anon.normalize(
      'JobQueued',
      {
        jobId: jRej,
        modelVersionId: MV_A,
        ownerUserId: USER_TOM,
        spectrumBins: 52,
        queuedAt: new Date(clock + 50).toISOString(),
      },
      { eventId: 'rej-retry', receivedAtMs: clock + 50 },
    ),
  );
  assert.deepEqual(proc.liveCounts(clock + 50), { queueDepth: 1, inFlightJobs: 0 });

  // Repeated hydrate() calls with already-seen events must NOT inflate deduplicatedEvents.
  const ev = anon.normalize(
    'JobQueued',
    {
      jobId: jRej,
      modelVersionId: MV_A,
      ownerUserId: USER_TOM,
      spectrumBins: 52,
      queuedAt: new Date(clock + 50).toISOString(),
    },
    { eventId: 'rej-retry', receivedAtMs: clock + 50 },
  );
  assert.equal(proc.hydrate([ev]), 0);
  assert.equal(proc.deduplicatedEvents, 0);
});

test('AnalyticsService syncRedisConnection hydrates once per connect cycle without re-reading ZSET', async () => {
  const anon = new PiiAnonymizer('unit-salt');
  const proc = new AnalyticsProcessor();
  const hub = new AnalyticsStreamHub({ heartbeatMs: 0 });
  const ev = anon.normalize(
    'JobQueued',
    { jobId: JOB_1, modelVersionId: MV_A, ownerUserId: USER_TOM, spectrumBins: 52, queuedAt: new Date().toISOString() },
    { eventId: 'hyd-1' },
  );
  let zRangeCalls = 0;
  let ready = true;
  const cmd = {
    get isReady() {
      return ready;
    },
    async zAdd() {},
    async zRemRangeByScore() {},
    async zRangeByScore() {
      zRangeCalls += 1;
      return [JSON.stringify(ev)];
    },
    async expire() {},
    async publish() {},
  };
  const sub = {
    get isReady() {
      return ready;
    },
    async subscribe() {},
  };
  const redis = new AnalyticsRedisStore(cmd, sub, new JsonLogger('analytics-test'), 'inst-hyd');
  const service = new AnalyticsService(anon, proc, redis, hub);
  await service.syncRedisConnection();
  await service.syncRedisConnection();
  await service.syncRedisConnection();
  assert.equal(zRangeCalls, 1, 'ZSET warm-up only runs once while Redis stays connected');
  assert.equal(service.diagnostics().deduplicatedEvents, 0);

  // If Redis disconnects and reconnects, a fresh warm-up runs once without inflating deduplicatedEvents.
  ready = false;
  await service.syncRedisConnection();
  ready = true;
  await service.syncRedisConnection();
  assert.equal(zRangeCalls, 2);
  assert.equal(service.diagnostics().deduplicatedEvents, 0);
});

test('app.close() closes active SSE clients immediately via beforeApplicationShutdown without deadlocking', async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.INTERNAL_TOKEN = INTERNAL_TOKEN;
  delete process.env.AMQP_URL;
  delete process.env.REDIS_URL;
  const { AppModule } = await import('./app.module');
  const app = await createService(AppModule, 'analytics', 'Analytics', 'Test');
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  const res = await fetch(`${base}/v1/stream?window=5m`, {
    headers: { authorization: `Bearer ${signToken(USER_TOM, ['researcher'])}`, accept: 'text/event-stream' },
  });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);

  const t0 = Date.now();
  await Promise.race([
    app.close(),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('app.close deadlocked on open SSE')), 2000)),
  ]);
  const eof = await Promise.race([
    reader.read(),
    new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error('SSE client did not receive EOF on shutdown')), 1000),
    ),
  ]);
  assert.equal(eof.done, true);
  assert.ok(Date.now() - t0 < 1500, 'graceful shutdown closed SSE and exited promptly');
});
