import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bulkhead, BulkheadFullError } from './http-client';
import { Broker, EXCHANGE, MAX_ATTEMPTS, QUEUES, ROUTES, attemptOf, contractErrors } from './messaging';
import { JsonLogger } from './logger';

test('commands route to one work queue, events fan out to >= 1 subscriber (incl. analytics), and every binding matches a message type', () => {
  const routed = new Map<string, string[]>();
  for (const q of Object.values(QUEUES))
    for (const key of q.bindings)
      routed.set(`${q.exchange}/${key}`, [...(routed.get(`${q.exchange}/${key}`) ?? []), q.name]);
  for (const [type, r] of Object.entries(ROUTES)) {
    const consumers = routed.get(`${r.exchange}/${r.routingKey}`) ?? [];
    if (r.exchange === EXCHANGE.commands) {
      assert.equal(consumers.length, 1, `${type} command has one work queue`);
    } else {
      assert.ok(consumers.length >= 1, `${type} event has at least one subscriber queue`);
      assert.ok(
        consumers.includes(QUEUES.analyticsPipelineEvents.name),
        `${type} event is subscribed by analytics.pipeline-events`,
      );
    }
  }
  const keys = new Set(Object.values(ROUTES).map((r) => `${r.exchange}/${r.routingKey}`));
  for (const binding of routed.keys()) assert.ok(keys.has(binding), `binding ${binding} has a message type`);
});

test('attempt number: 1 + returns from the retry queue of the same queue (RabbitMQ x-death)', () => {
  assert.equal(attemptOf(undefined, 'q'), 1);
  assert.equal(attemptOf({ 'x-death': [{ queue: 'q', reason: 'rejected', count: 2 }] }, 'q'), 3);
  assert.equal(
    attemptOf(
      {
        'x-death': [
          { queue: 'q.retry', reason: 'expired', count: 2 },
          { queue: 'other', reason: 'rejected', count: 5 },
        ],
      },
      'q',
    ),
    1,
  );
  assert.ok(MAX_ATTEMPTS >= 2);
});

test('the contracts accept valid bodies and name what is wrong with invalid ones', () => {
  const jobId = '00000000-0000-4000-8000-000000000901';
  assert.equal(contractErrors('InferenceStarted', { jobId, startedAt: '2026-11-30T10:00:00.000Z' }), null);
  assert.match(
    contractErrors('InferenceStarted', { jobId: 'x', startedAt: '2026-11-30T10:00:00.000Z' }) ?? '',
    /jobId must match format "uuid"/,
  );
  assert.match(contractErrors('InferenceStarted', { jobId }) ?? '', /must have required property 'startedAt'/);
  assert.match(
    contractErrors('ResultStored', { jobId, resultId: jobId, extra: 1 }) ?? '',
    /must NOT have additional properties/,
  );
  assert.equal(
    contractErrors('JobQueued', {
      jobId,
      modelVersionId: jobId,
      ownerUserId: jobId,
      spectrumBins: 52,
      queuedAt: '2026-12-16T10:00:00.000Z',
    }),
    null,
  );
  assert.equal(
    contractErrors('TrainingEpochReported', {
      runId: 'run-01',
      modelId: 'M3-flow0',
      epoch: 1,
      totalEpochs: 60,
      trainNll: -1.42,
      valNll: -1.35,
      bestValNll: -1.35,
      epochDurationMs: 412.5,
      reportedAt: '2026-12-16T10:00:01.000Z',
    }),
    null,
  );
  assert.match(contractErrors('NoSuchMessage', {}) ?? '', /unknown message type/);
});

test('bulkhead: at most `limit` calls run at once, `queueLimit` wait, more are refused at once', async () => {
  const b = new Bulkhead(2, 1);
  const gates: (() => void)[] = [];
  const slow = () => b.run(() => new Promise<void>((r) => gates.push(r)));
  const running = [slow(), slow(), slow()]; // two run, one waits
  await new Promise((r) => setImmediate(r));
  assert.equal(b.inUse, 2);
  assert.equal(b.queued, 1);
  await assert.rejects(
    b.run(async () => undefined),
    BulkheadFullError,
  );
  gates.splice(0).forEach((g) => g());
  await new Promise((r) => setImmediate(r));
  gates.splice(0).forEach((g) => g());
  await Promise.all(running);
  assert.equal(b.inUse, 0);
});

/* ---------- Broker: handling of one delivery, with a fake channel (no RabbitMQ) ---------- */

const JOB = '00000000-0000-4000-8000-000000000901';

function fakeChannel(closed = false) {
  const calls: string[] = [];
  const settle = (name: string) => () => {
    if (closed) throw new Error('Channel closed');
    calls.push(name);
  };
  return {
    calls,
    ack: settle('ack'),
    nack: (_m: unknown, _a: boolean, requeue: boolean) => settle(requeue ? 'requeue' : 'nack')(),
  };
}

function delivery(type: string, body: unknown, attempt = 1) {
  const headers: Record<string, unknown> =
    attempt > 1 ? { 'x-death': [{ queue: 'q', reason: 'rejected', count: attempt - 1 }] } : {};
  return {
    content: Buffer.from(JSON.stringify(body)),
    properties: { type, messageId: '11111111-2222-4333-8444-555555555555', headers },
    fields: {},
  };
}

function broker() {
  const b = new Broker('test', 'amqp://unused', new JsonLogger('test'));
  const dead: string[] = [];
  // The confirm channel answers at once, as a broker that stores the dead-lettered message.
  (b as unknown as { publishChannel: unknown }).publishChannel = {
    publish: (_x: string, key: string, _c: Buffer, _o: unknown, cb: (e?: Error) => void) => {
      dead.push(key);
      cb();
      return true;
    },
  };
  const handle = (ch: unknown, s: unknown, msg: unknown) =>
    (b as unknown as { handle: (...a: unknown[]) => Promise<void> }).handle(ch, s, msg);
  return { handle, dead };
}

test('a handled message is acknowledged; a failed one goes to the retry queue until the last attempt', async () => {
  const { handle, dead } = broker();
  const ok = fakeChannel();
  await handle(
    ok,
    { queue: 'q', prefetch: 1, handlers: { InferenceStarted: async () => undefined } },
    delivery('InferenceStarted', { jobId: JOB, startedAt: '2026-11-30T10:00:00.000Z' }),
  );
  assert.deepEqual(ok.calls, ['ack']);

  let exhausted = 0;
  const failing = {
    queue: 'q',
    prefetch: 1,
    handlers: {
      InferenceStarted: async () => {
        throw new Error('db down');
      },
    },
    onExhausted: async () => {
      exhausted += 1;
    },
  };
  const retry = fakeChannel();
  await handle(retry, failing, delivery('InferenceStarted', { jobId: JOB, startedAt: '2026-11-30T10:00:00.000Z' }, 1));
  assert.deepEqual(retry.calls, ['nack']);
  const last = fakeChannel();
  await handle(
    last,
    failing,
    delivery('InferenceStarted', { jobId: JOB, startedAt: '2026-11-30T10:00:00.000Z' }, MAX_ATTEMPTS),
  );
  assert.deepEqual(last.calls, ['ack']);
  assert.equal(exhausted, 1);
  assert.deepEqual(dead, ['q']);
});

test('a message that breaks its contract is dead-lettered at once and its job is reported (onInvalid)', async () => {
  const { handle, dead } = broker();
  const seen: unknown[] = [];
  const ch = fakeChannel();
  await handle(
    ch,
    {
      queue: 'q',
      prefetch: 1,
      handlers: { InferenceCompleted: async () => assert.fail('not called') },
      onInvalid: async (body: any, _e: unknown, problem: string) => {
        seen.push([body.jobId, /required property/.test(problem)]);
      },
    },
    delivery('InferenceCompleted', { jobId: JOB }),
  );
  assert.deepEqual(seen, [[JOB, true]]);
  assert.deepEqual(dead, ['q']);
  assert.deepEqual(ch.calls, ['ack']);
});

test('a channel closed while the handler ran does not crash the service (the broker redelivers the message)', async () => {
  const { handle } = broker();
  const closed = fakeChannel(true);
  await handle(
    closed,
    { queue: 'q', prefetch: 1, handlers: { InferenceStarted: async () => undefined } },
    delivery('InferenceStarted', { jobId: JOB, startedAt: '2026-11-30T10:00:00.000Z' }),
  );
  await handle(
    closed,
    {
      queue: 'q',
      prefetch: 1,
      handlers: {
        InferenceStarted: async () => {
          throw new Error('x');
        },
      },
    },
    delivery('InferenceStarted', { jobId: JOB, startedAt: '2026-11-30T10:00:00.000Z' }),
  );
  assert.deepEqual(closed.calls, []); // nothing settled, nothing thrown
});
