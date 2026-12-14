import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { Cache, QUEUES, readinessChecks } from '@exo/common';
import { Dependencies } from './clients';
import { RetrievalMessaging } from './messaging';

/** The clients of the retrieval service and its RabbitMQ wiring, with fakes instead of the network. */
/** A working in-memory stand-in for Redis (the Redis client is tested in common/src/cache.test.ts). */
function memoryStore() {
  const data = new Map<string, string>();
  return {
    isReady: true,
    data,
    get: async (k: string) => data.get(k) ?? null,
    set: async (k: string, v: string) => data.set(k, v),
    del: async (keys: string[]) => keys.filter((k) => data.delete(k)).length,
  };
}

process.env.CATALOG_URL = 'http://catalog.invalid';
process.env.REGISTRY_URL = 'http://registry.invalid';
process.env.INTERNAL_TOKEN = 'internal-token-for-the-test';

test('model versions: starting a job always asks the catalog; the result handler may use the cache', async () => {
  const deps = new Dependencies(new Cache('retrieval', null));
  const calls: unknown[][] = [];
  (deps as unknown as { catalog: unknown }).catalog = {
    call: async (...a: unknown[]) => {
      calls.push(a);
      return { id: 'mv-1' };
    },
  };
  (deps as unknown as { registry: unknown }).registry = {
    call: async (...a: unknown[]) => {
      calls.push(a);
      return { visibility: 'shared' };
    },
  };
  assert.deepEqual(await deps.modelVersion('mv-1'), { id: 'mv-1' });
  assert.deepEqual(await deps.modelVersion('mv-1', true), { id: 'mv-1' });
  assert.deepEqual(await deps.resultVisibility('job-1'), { visibility: 'shared' });
  assert.equal(calls[0][0], '/model-versions/mv-1');
  assert.deepEqual((calls[2][1] as { headers: Record<string, string> }).headers, {
    'x-internal-token': 'internal-token-for-the-test',
  });
});

test('with a cache: the result handler reads the catalog once per version, starting a job reads it every time', async () => {
  const deps = new Dependencies(new Cache('retrieval', memoryStore()));
  let calls = 0;
  (deps as unknown as { catalog: unknown }).catalog = {
    call: async () => {
      calls++;
      return { id: 'mv-1' };
    },
  };
  for (let i = 0; i < 3; i++) await deps.modelVersion('mv-1', true);
  await new Promise((r) => setTimeout(r, 5)); // the cache write is not awaited
  for (let i = 0; i < 3; i++) await deps.modelVersion('mv-1', true);
  assert.ok(calls <= 3 && calls >= 1);
  const afterCached = calls;
  await deps.modelVersion('mv-1');
  await deps.modelVersion('mv-1');
  assert.equal(calls, afterCached + 2, 'without the flag every call goes to the catalog');
});

test('messaging: subscribes both queues with every handler, starts broker and relay, reports readiness, stops cleanly', async () => {
  const subs: {
    queue: string;
    handlers: Record<string, (b: unknown, e: unknown) => unknown>;
    onExhausted: Function;
    onInvalid: Function;
  }[] = [];
  const events: string[] = [];
  const broker = {
    connected: true,
    subscribe: async (s: never) => {
      subs.push(s);
    },
    start: () => events.push('broker.start'),
    close: async () => {
      events.push('broker.close');
    },
  };
  const relay = { start: () => events.push('relay.start'), stop: () => events.push('relay.stop') };
  const handled: string[] = [];
  const service = new Proxy(
    {},
    {
      get: (_t, name) => async () => {
        handled.push(String(name));
        return 0;
      },
    },
  );
  const m = new RetrievalMessaging(broker as never, relay as never, service as never);
  await m.onModuleInit();
  assert.deepEqual(
    subs.map((s) => s.queue),
    [QUEUES.retrievalInferenceEvents.name, QUEUES.retrievalRegistryEvents.name],
  );
  for (const s of subs) for (const h of Object.values(s.handlers)) await h({}, {});
  await subs[0].onExhausted({}, {}, new Error('x'));
  await subs[0].onInvalid({}, {}, 'bad');
  assert.deepEqual(handled, [
    'onInferenceStarted',
    'onInferenceCompleted',
    'onInferenceFailed',
    'onResultStored',
    'onResultRejected',
    'onExhausted',
    'onInvalid',
  ]);
  assert.equal(readinessChecks.get('messageBroker')!(), true);
  await m.onApplicationShutdown();
  assert.deepEqual(events, ['broker.start', 'relay.start', 'relay.stop', 'broker.close']);
  readinessChecks.delete('messageBroker');
});
