import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { JsonLogger } from '@exo/common';
import { AnalyticsService } from './analytics.service';
import { PiiAnonymizer } from './anonymizer';
import { AnalyticsProcessor, MAX_BUFFERED_EVENTS, MAX_DEDUP_IDS, MAX_TRAINING_HISTORY } from './processor';
import { AnalyticsRedisStore } from './redis-store';
import { AnalyticsStreamHub } from './stream-hub';
import { AnalyticsEventType, NormalizedAnalyticsEvent } from './types';

/*
 * Limits of the sliding window (memory stays bounded), events that arrive late or without a job, and events that
 * another replica sends over Redis.
 */

const T0 = Date.parse('2026-12-16T14:00:00.000Z');
const MV = '00000000-0000-4000-8000-000000000211';
let n = 0;

function event(type: AnalyticsEventType, atMs: number, over: Partial<NormalizedAnalyticsEvent> = {}) {
  const at = new Date(T0 + atMs).toISOString();
  return {
    eventId: `ev-${++n}`,
    type,
    occurredAt: at,
    occurredAtMs: T0 + atMs,
    receivedAt: at,
    receivedAtMs: T0 + atMs,
    processingLagMs: 0,
    ...over,
  } as NormalizedAnalyticsEvent;
}

test('InferenceStarted that arrives after the job has ended does not put the job back in progress, but its wait is measured', () => {
  const proc = new AnalyticsProcessor(() => T0 + 1000);
  for (const [job, end] of [
    ['j1', 'InferenceCompleted'],
    ['j2', 'InferenceFailed'],
    ['j3', 'ResultStored'],
    ['j4', 'ResultRejected'],
  ] as const) {
    proc.ingest(event('JobQueued', 0, { jobId: job, modelVersionId: MV }));
    proc.ingest(event(end, 500, { jobId: job }));
    const late = proc.ingest(event('InferenceStarted', 100, { jobId: job }));
    assert.equal(late?.queueWaitMs, 100);
    assert.equal(late?.modelVersionId, MV, 'the model is known from the JobQueued of the same job');
  }
  assert.deepEqual(proc.liveCounts(), { queueDepth: 0, inFlightJobs: 0 });
});

test('ResultProduced changes no count: the job stays as it was until the registry has answered', () => {
  const proc = new AnalyticsProcessor(() => T0 + 1000);
  proc.ingest(event('InferenceStarted', 0, { jobId: 'j1' }));
  proc.ingest(event('ResultProduced', 100, { jobId: 'j1', modelVersionId: MV }));
  proc.ingest(event('ResultProduced', 100, { jobId: 'never-seen' }));
  assert.deepEqual(proc.liveCounts(), { queueDepth: 0, inFlightJobs: 1 });
  assert.deepEqual(proc.liveCounts(T0 + 1000, MV), { queueDepth: 0, inFlightJobs: 1 });
});

test('events without a job ID count in the failure rate, each one as its own job', () => {
  const proc = new AnalyticsProcessor(() => T0 + 1000);
  proc.ingest(event('InferenceCompleted', 0));
  proc.ingest(event('InferenceCompleted', 1));
  proc.ingest(event('InferenceFailed', 2));
  proc.ingest(event('ResultRejected', 3));
  const { summary } = proc.snapshot({ window: '1m' });
  assert.equal(summary.jobsCompleted, 2);
  assert.equal(summary.failureRatePct, 50);
});

test('a burst keeps the newest 20,000 events and forgets the oldest event IDs', () => {
  const proc = new AnalyticsProcessor(() => T0);
  const first = event('JobQueued', 0);
  proc.ingest(first);
  assert.equal(proc.ingest(first), null, 'a repeated delivery is ignored while its ID is remembered');
  for (let i = 0; i < Math.max(MAX_BUFFERED_EVENTS, MAX_DEDUP_IDS); i++) proc.ingest(event('ResultProduced', 0));
  assert.equal(proc.snapshot({ window: '1m' }).summary.eventsTotal, MAX_BUFFERED_EVENTS);
  assert.equal(proc.snapshot({ window: '1m' }).summary.jobsQueued, 0, 'the oldest event is the one that was dropped');
  assert.notEqual(proc.ingest(first), null, 'the ID of the oldest event was given up');
  assert.equal(proc.deduplicatedEvents, 1);
});

test('the curve of a training run keeps the newest 120 epochs and the best loss of the whole run', () => {
  const proc = new AnalyticsProcessor(() => T0 + 1000);
  const epochs = MAX_TRAINING_HISTORY + 5;
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const valNll = epoch === 2 ? -9 : -1;
    const training = { runId: 'r', modelId: 'm', epoch, totalEpochs: 200, trainNll: 0, valNll, bestValNll: valNll };
    proc.ingest(event('TrainingEpochReported', epoch, { training: { ...training, epochDurationMs: 10 } }));
  }
  const [run] = proc.snapshot({ window: '1m' }).trainingRuns;
  assert.equal(run.history.length, MAX_TRAINING_HISTORY);
  assert.equal(run.history[0].epoch, epochs - MAX_TRAINING_HISTORY + 1);
  assert.equal(run.latestEpoch, epochs);
  assert.equal(run.bestValNll, -9, 'epoch 2 is no longer in the curve, its loss is still the best');
});

test('an event of another replica reaches the local clients once and is not published again', async () => {
  let listener: ((raw: string) => void) | undefined;
  let published = 0;
  const cmd = {
    isReady: true,
    zAdd: async () => undefined,
    zRemRangeByScore: async () => undefined,
    zRangeByScore: async () => [],
    expire: async () => undefined,
    publish: async () => void (published += 1),
  };
  const sub = { isReady: true, subscribe: async (_c: string, l: (raw: string) => void) => void (listener = l) };
  const proc = new AnalyticsProcessor(() => T0 + 1000);
  const hub = new AnalyticsStreamHub({ heartbeatMs: 0 });
  const redis = new AnalyticsRedisStore(cmd, sub, new JsonLogger('analytics-test'), 'replica-a');
  const service = new AnalyticsService(new PiiAnonymizer('salt'), proc, redis, hub);
  const frames: string[] = [];
  const res = { writableEnded: false, destroyed: false, write: (f: string) => !!frames.push(f), end: () => undefined };
  await service.onModuleInit();
  try {
    service.subscribeStream(res as never, { window: '1m' }, { userId: 'u', roles: ['researcher'] });
    const before = frames.length;
    const queued = event('JobQueued', 0, { jobId: 'remote', modelVersionId: MV });
    const message = JSON.stringify({ originInstanceId: 'replica-b', event: queued });
    listener!(message);
    assert.deepEqual(proc.liveCounts(), { queueDepth: 1, inFlightJobs: 0 });
    const sent = frames.length;
    assert.ok(sent > before, 'the client of this replica sees the event');
    listener!(message);
    assert.equal(frames.length, sent, 'a repeated message sends nothing');
    assert.equal(published, 0);
    listener!('not JSON');
    assert.equal(service.diagnostics().pubsubReceived, 2);
  } finally {
    await service.onApplicationShutdown();
  }
});
