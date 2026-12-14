import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_TIMEOUT_MS, Cache, CacheStore, cacheProvider, cacheTtl } from './cache';
import { metrics } from './metrics';

/** In-memory stand-in for Redis with switches for "not connected", "slow" and "failing". */
class FakeStore implements CacheStore {
  data = new Map<string, { value: string; ttl: number }>();
  isReady = true;
  slow = false;
  failing = false;
  closed = false;
  private act<T>(fn: () => T): Promise<T> {
    if (this.failing) return Promise.reject(new Error('READONLY'));
    return this.slow ? new Promise((r) => setTimeout(() => r(fn()), CACHE_TIMEOUT_MS * 3)) : Promise.resolve(fn());
  }
  get(key: string) {
    return this.act(() => this.data.get(key)?.value ?? null);
  }
  set(key: string, value: string, o: { EX: number }) {
    return this.act(() => this.data.set(key, { value, ttl: o.EX }));
  }
  del(keys: string[]) {
    return this.act(() => keys.filter((k) => this.data.delete(k)).length);
  }
  async close() {
    this.closed = true;
  }
}

const settle = () => new Promise((r) => setTimeout(r, 5));
async function count(area: string, outcome: string): Promise<number> {
  const m = (await metrics.getSingleMetric('exo_cache_requests_total')!.get()).values.find(
    (v) => v.labels.area === area && v.labels.outcome === outcome,
  );
  return m?.value ?? 0;
}

test('miss loads from the source and stores JSON with the TTL; the next read is a hit', async () => {
  const store = new FakeStore();
  const cache = new Cache('svc', store);
  let loads = 0;
  const load = async () => {
    loads++;
    return { at: new Date('2026-12-05T00:00:00Z'), n: 1 };
  };
  const first = await cache.getOrLoad('area-a', 'k', 60, load);
  await settle();
  assert.equal(store.data.get('exo:svc:area-a:k')?.ttl, 60);
  const second = await cache.getOrLoad('area-a', 'k', 60, load);
  assert.equal(loads, 1);
  assert.deepEqual(second, { at: '2026-12-05T00:00:00.000Z', n: 1 }, 'values travel as JSON');
  assert.ok(first);
  assert.equal(await count('area-a', 'miss'), 1);
  assert.equal(await count('area-a', 'hit'), 1);
});

test('undefined and null are not cached (e.g. "not found" may exist a moment later)', async () => {
  const store = new FakeStore();
  const cache = new Cache('svc', store);
  assert.equal(await cache.getOrLoad('area-b', 'k', 60, async () => undefined), undefined);
  assert.equal(await cache.getOrLoad('area-b', 'k2', 60, async () => null), null);
  await settle();
  assert.equal(store.data.size, 0);
});

test('without Redis, while disconnected, slow or failing the source answers and the outcome is "error"', async () => {
  assert.equal(new Cache('svc', null).enabled, false);
  assert.equal(await new Cache('svc', null).getOrLoad('area-c', 'k', 60, async () => 7), 7);
  const store = new FakeStore();
  const cache = new Cache('svc', store);
  store.isReady = false;
  assert.equal(await cache.getOrLoad('area-c', 'k', 60, async () => 1), 1);
  store.isReady = true;
  store.slow = true;
  const t0 = Date.now();
  assert.equal(await cache.getOrLoad('area-c', 'k', 60, async () => 2), 2);
  assert.ok(Date.now() - t0 < CACHE_TIMEOUT_MS * 2, 'a slow Redis is abandoned after the timeout');
  store.slow = false;
  store.failing = true;
  assert.equal(await cache.getOrLoad('area-c', 'k', 60, async () => 3), 3);
  assert.equal(await count('area-c', 'error'), 3);
});

test('a failed write does not fail the answer', async () => {
  const store = new FakeStore();
  const cache = new Cache('svc', store);
  store.set = () => Promise.reject(new Error('OOM'));
  assert.equal(await cache.getOrLoad('area-d', 'k', 60, async () => 5), 5);
  await settle();
});

test('invalidate removes the entries; a failure is tolerated (the TTL bounds staleness)', async () => {
  const store = new FakeStore();
  const cache = new Cache('svc', store);
  await cache.getOrLoad('area-e', 'a', 60, async () => 1);
  await cache.getOrLoad('area-e', 'b', 60, async () => 2);
  await settle();
  await cache.invalidate('area-e', 'a', 'b');
  assert.equal(store.data.size, 0);
  await cache.invalidate('area-e'); // nothing to do
  store.failing = true;
  await cache.invalidate('area-e', 'a');
  await new Cache('svc', null).invalidate('area-e', 'a');
  const text = await metrics.metrics();
  assert.match(text, /exo_cache_invalidations_total\{area="area-e"\} 2/);
});

test('TTL from the environment, provider without REDIS_URL, connection closed on shutdown', async () => {
  process.env.CACHE_TTL_MODEL_VERSION_SECONDS = '15';
  assert.equal(cacheTtl('model-version', 60), 15);
  process.env.CACHE_TTL_MODEL_VERSION_SECONDS = 'nonsense';
  assert.equal(cacheTtl('model-version', 60), 60);
  delete process.env.CACHE_TTL_MODEL_VERSION_SECONDS;
  delete process.env.REDIS_URL;
  const provided = cacheProvider('svc').useFactory();
  assert.equal(provided.enabled, false);
  assert.equal(provided.key('a', 'b'), 'exo:svc:a:b');
  const store = new FakeStore();
  await new Cache('svc', store).onApplicationShutdown();
  assert.equal(store.closed, true);
});

test('fromEnv with an unreachable Redis: the cache is enabled but bypassed, and it does not throw', async () => {
  const cache = Cache.fromEnv('svc', 'redis://127.0.0.1:1');
  assert.equal(cache.enabled, true);
  assert.equal(await cache.getOrLoad('area-f', 'k', 60, async () => 9), 9);
  await cache.onApplicationShutdown();
});
