import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';

process.env.AMQP_URL ??= 'amqp://unused';
process.env.CATALOG_URL ??= 'http://unused';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RegistryMessaging } = require('./messaging') as typeof import('./messaging');

const RESULT = {
  jobId: '00000000-0000-4000-8000-000000000901',
  ownerUserId: '00000000-0000-4000-8000-000000000001',
  modelVersionId: '00000000-0000-4000-8000-000000000211',
  isInDistribution: true,
  oodScore: 0.8,
  oodThreshold: 3,
  parameters: [{ parameterId: 1, median: 1, ci68Low: 0, ci68High: 2, ci95Low: -1, ci95High: 3 }],
  provenance: {
    spectrumSha256: 'a'.repeat(64),
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: 'b'.repeat(64),
    datasetVersionId: '00000000-0000-4000-8000-000000000111',
    softwareVersion: 'stub-0.1.0',
    activityStartedAt: '2026-11-30T10:00:00.000Z',
    activityEndedAt: '2026-11-30T10:00:00.050Z',
    agentUserId: '00000000-0000-4000-8000-000000000001',
    agentService: 'retrieval-service',
  },
};
const ENV = {
  messageId: '11111111-2222-4333-8444-555555555555',
  type: 'ResultProduced' as const,
  queue: 'registry.result-events',
  attempt: 1,
};

/** RegistryMessaging over a fake database: `inbox` holds handled IDs, `outbox` what would be published. */
function setup(create: () => Promise<string>) {
  const inbox = new Set<string>();
  const outbox: { type: string; payload: any }[] = [];
  const tx = {
    query: async (q: string, args: any[]) => {
      if (q.includes('.inbox')) {
        if (inbox.has(args[0])) return [];
        inbox.add(args[0]);
        return [{ message_id: args[0] }];
      }
      if (q.includes('.outbox')) {
        outbox.push({ type: args[3], payload: JSON.parse(args[4]) });
        return [{ message_id: 'm' }];
      }
      return [];
    },
  };
  // A rolled-back transaction leaves no inbox row behind, as in PostgreSQL.
  const db = {
    transaction: async (fn: (t: unknown) => Promise<unknown>) => {
      const before = new Set(inbox);
      const n = outbox.length;
      try {
        return await fn(tx);
      } catch (e) {
        inbox.clear();
        before.forEach((x) => inbox.add(x));
        outbox.length = n;
        throw e;
      }
    },
  };
  const m = new RegistryMessaging(db as never, { createIn: create } as never);
  (m as unknown as { relay: { wake: () => void } }).relay = { wake: () => undefined };
  return { m, outbox };
}

test('a produced result is stored once and announced as ResultStored; a repeated delivery changes nothing', async () => {
  let stored = 0;
  const { m, outbox } = setup(async () => {
    stored += 1;
    return '00000000-0000-4000-8000-0000000009aa';
  });
  await m.onResultProduced(RESULT as never, ENV);
  await m.onResultProduced(RESULT as never, ENV);
  assert.equal(stored, 1);
  assert.deepEqual(outbox, [
    { type: 'ResultStored', payload: { jobId: RESULT.jobId, resultId: '00000000-0000-4000-8000-0000000009aa' } },
  ]);
});

test('a result the database refuses (integrity rule) is answered with ResultRejected instead of being retried', async () => {
  const { m, outbox } = setup(async () => {
    throw Object.assign(new Error('violates foreign key constraint'), { code: '23503' });
  });
  await m.onResultProduced(RESULT as never, ENV);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].type, 'ResultRejected');
  assert.equal(outbox[0].payload.jobId, RESULT.jobId);
});

test('a temporary database error is thrown, so the broker retries the message', async () => {
  const { m, outbox } = setup(async () => {
    throw Object.assign(new Error('connection terminated'), { code: '57P01' });
  });
  await assert.rejects(m.onResultProduced(RESULT as never, ENV), /connection terminated/);
  assert.equal(outbox.length, 0);
});

test('the subscription answers with ResultRejected when a result is given up or breaks its contract, and only when it names a job', async () => {
  const { m, outbox } = setup(async () => assert.fail('nothing may be stored'));
  const started: string[] = [];
  let sub!: Parameters<(typeof m)['broker']['subscribe']>[0];
  Object.assign(m.broker, {
    subscribe: async (s: typeof sub) => {
      sub = s;
    },
    start: () => started.push('broker'),
    close: async () => void started.push('broker closed'),
  });
  (m as unknown as { relay: object }).relay = {
    wake: () => undefined,
    start: () => started.push('relay'),
    stop: () => started.push('relay stopped'),
  };
  await m.onModuleInit();
  assert.equal(sub.queue, 'registry.result-events');
  assert.deepEqual(started, ['broker', 'relay']);

  await sub.onExhausted!(RESULT, { ...ENV, attempt: 5 }, new Error('connection terminated'));
  assert.deepEqual(outbox.pop(), {
    type: 'ResultRejected',
    payload: { jobId: RESULT.jobId, reason: 'It could not be stored after 5 attempts (connection terminated).' },
  });
  await sub.onExhausted!(RESULT, { ...ENV, attempt: 5 }, new Error('again'));
  assert.equal(outbox.length, 0, 'the same message is rejected once');

  await sub.onInvalid!({ jobId: RESULT.jobId }, ENV, 'x'.repeat(1000));
  const invalid = outbox.pop();
  assert.equal(invalid?.type, 'ResultRejected');
  assert.ok(invalid!.payload.reason.length <= 500, 'the reason fits the contract of ResultRejected');
  for (const body of [undefined, {}, { jobId: 42 }, { jobId: 'not-a-uuid' }]) await sub.onInvalid!(body, ENV, 'broken');
  assert.equal(outbox.length, 0, 'without a job there is nobody to tell');

  await m.onApplicationShutdown();
  assert.deepEqual(started.slice(2), ['relay stopped', 'broker closed']);
});
