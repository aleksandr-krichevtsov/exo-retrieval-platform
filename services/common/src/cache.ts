import { createClient } from 'redis';
import { JsonLogger } from './logger';
import { businessCounter } from './metrics';

/**
 * Redis cache (cache-aside) shared by the replicas of a service.
 *
 *   value = await cache.getOrLoad('model-version', id, 60, () => catalog.modelVersion(id));
 *   await cache.invalidate('visibility', jobId);
 *
 * Keys: exo:<service>:<area>:<id>; values: JSON; every entry has a TTL, so a missed invalidation can only leave data
 * stale for at most that long. The cache is an optimisation, never a dependency: without REDIS_URL, or while Redis
 * is down or slow (> 100 ms), every call goes to the source and the service keeps working (counted as "error").
 * Undefined/null results (e.g. "not found") are not cached.
 */

const cacheRequests = businessCounter(
  'exo_cache_requests_total',
  'Cache look-ups by area and outcome: hit, miss, error (Redis unavailable, the source was used)',
  ['area', 'outcome'],
);
const cacheInvalidations = businessCounter(
  'exo_cache_invalidations_total',
  'Cache entries removed because the data changed',
  ['area'],
);

/** A Redis call that takes longer than this is abandoned and the source is used instead. */
export const CACHE_TIMEOUT_MS = 100;

/** The small part of a Redis client the cache uses (a fake in the unit tests). */
export interface CacheStore {
  readonly isReady: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options: { EX: number }): Promise<unknown>;
  del(keys: string[]): Promise<number>;
  close?(): Promise<unknown>;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Redis did not answer within ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export class Cache {
  private readonly logger: JsonLogger;
  private lastWarning = 0;

  constructor(
    private readonly service: string,
    private readonly store: CacheStore | null,
  ) {
    this.logger = new JsonLogger(service);
  }

  /** Cache of a service from REDIS_URL; a disabled cache (always the source) when it is not set. */
  static fromEnv(service: string, url = process.env.REDIS_URL): Cache {
    if (!url) return new Cache(service, null);
    const logger = new JsonLogger(service);
    const client = createClient({
      url,
      disableOfflineQueue: true, // while disconnected, commands fail at once instead of waiting in a queue
      socket: { connectTimeout: 2000, reconnectStrategy: (retries: number) => Math.min(200 * 2 ** retries, 10_000) },
    });
    client.on('error', (e: Error) => logger.write('warn', 'redis error', { reason: e.message }));
    client.on('ready', () => logger.write('info', 'connected to redis'));
    client
      .connect()
      .catch((e: Error) =>
        logger.write('warn', 'redis not reachable, cache bypassed until it is', { reason: e.message }),
      );
    return new Cache(service, client as unknown as CacheStore);
  }

  /** Nest lifecycle hook: closes the Redis connection when the service stops. */
  async onApplicationShutdown(): Promise<void> {
    await this.store?.close?.().catch(() => undefined);
  }

  get enabled(): boolean {
    return this.store !== null;
  }

  key(area: string, id: string): string {
    return `exo:${this.service}:${area}:${id}`;
  }

  async getOrLoad<T>(area: string, id: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    if (!this.store) return load();
    const key = this.key(area, id);
    if (this.store.isReady) {
      try {
        const cached = await withTimeout(this.store.get(key), CACHE_TIMEOUT_MS);
        if (cached !== null) {
          cacheRequests.inc({ area, outcome: 'hit' });
          return JSON.parse(cached) as T;
        }
        cacheRequests.inc({ area, outcome: 'miss' });
      } catch (e) {
        this.degraded(area, e as Error);
        return load();
      }
    } else {
      this.degraded(area, new Error('not connected'));
      return load();
    }
    const value = await load();
    if (value !== undefined && value !== null) {
      // Writing is best effort: the answer does not wait for it and a failed write only means a later miss.
      withTimeout(this.store.set(key, JSON.stringify(value), { EX: ttlSeconds }), CACHE_TIMEOUT_MS).catch((e: Error) =>
        this.degraded(area, e, false),
      );
    }
    return value;
  }

  /** Removes entries after their data changed. A failure is logged: the TTL bounds how long the old value lives. */
  async invalidate(area: string, ...ids: string[]): Promise<void> {
    if (!this.store || !ids.length) return;
    try {
      await withTimeout(this.store.del(ids.map((id) => this.key(area, id))), CACHE_TIMEOUT_MS);
      cacheInvalidations.inc({ area }, ids.length);
    } catch (e) {
      this.logger.write('warn', 'cache invalidation failed; the entry expires with its TTL', {
        area,
        reason: (e as Error).message,
      });
    }
  }

  private degraded(area: string, e: Error, count = true): void {
    if (count) cacheRequests.inc({ area, outcome: 'error' });
    if (Date.now() - this.lastWarning > 60_000) {
      // at most one warning a minute, not one per request
      this.lastWarning = Date.now();
      this.logger.write('warn', 'cache unavailable, using the source', { area, reason: e.message });
    }
  }
}

/** TTL of an area from CACHE_TTL_<AREA>_SECONDS (e.g. CACHE_TTL_MODEL_VERSION_SECONDS), or the default. */
export function cacheTtl(area: string, fallbackSeconds: number): number {
  const v = Number(process.env[`CACHE_TTL_${area.toUpperCase().replace(/-/g, '_')}_SECONDS`]);
  return Number.isFinite(v) && v > 0 ? v : fallbackSeconds;
}

/** Nest provider of the service's cache (inject `Cache`). */
export const cacheProvider = (service: string) => ({ provide: Cache, useFactory: () => Cache.fromEnv(service) });
