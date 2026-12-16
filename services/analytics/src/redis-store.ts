import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import { JsonLogger, businessCounter } from '@exo/common';
import { MAX_RETENTION_MS } from './processor';
import { NormalizedAnalyticsEvent, RedisState } from './types';

export const REDIS_EVENTS_ZSET_KEY = 'exo:analytics:events';
export const REDIS_PUBSUB_CHANNEL = 'exo:analytics:stream';
export const REDIS_TIMEOUT_MS = 200;
const REDIS_ZSET_TTL_SECONDS = Math.ceil(MAX_RETENTION_MS / 1000) + 300;

const redisPubSubCounter = businessCounter(
  'exo_analytics_redis_pubsub_total',
  'Analytics Redis ZSET and Pub/Sub operations by direction and outcome',
  ['direction', 'outcome'],
);

export interface RedisCommandClient {
  readonly isReady: boolean;
  zAdd(key: string, members: { score: number; value: string }): Promise<unknown>;
  zRemRangeByScore(key: string, min: number | string, max: number | string): Promise<unknown>;
  zRangeByScore(key: string, min: number | string, max: number | string): Promise<string[]>;
  expire(key: string, seconds: number): Promise<unknown>;
  publish(channel: string, message: string): Promise<unknown>;
  close?(): Promise<unknown>;
}

export interface RedisSubscriberClient {
  readonly isReady: boolean;
  subscribe(channel: string, listener: (message: string) => void): Promise<unknown>;
  unsubscribe?(channel: string): Promise<unknown>;
  close?(): Promise<unknown>;
}

interface PubSubEnvelope {
  originInstanceId: string;
  event: NormalizedAnalyticsEvent;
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

/**
 * Layer 3 distributed state and horizontal fan-out via Redis:
 *  - Sorted Set (`exo:analytics:events`) keeps the last 15 minutes of anonymized events so newly
 *    started or scaled-out replicas hydrate their sliding windows immediately.
 *  - Pub/Sub channel (`exo:analytics:stream`) broadcasts each newly ingested anonymized event to
 *    all peer replicas so every connected SSE client receives updates regardless of which replica
 *    consumed the RabbitMQ delivery.
 *  - Strictly fail-open: if REDIS_URL is unset or Redis drops/times out, the service continues
 *    serving live analytics from local memory and reconnects automatically.
 */
export class AnalyticsRedisStore {
  readonly instanceId: string;
  private lastWarningMs = 0;
  private pubsubPublishedCount = 0;
  private pubsubReceivedCount = 0;
  private subscribed = false;
  private readyListeners: (() => void)[] = [];

  constructor(
    private readonly cmd: RedisCommandClient | null,
    private readonly sub: RedisSubscriberClient | null,
    private readonly logger: JsonLogger,
    instanceId?: string,
  ) {
    this.instanceId = instanceId ?? randomUUID();
  }

  /** Registers a callback invoked when Redis command or subscriber connections become ready. */
  onReady(listener: () => void): void {
    this.readyListeners.push(listener);
  }

  private notifyReady(): void {
    for (const listener of this.readyListeners) {
      try {
        listener();
      } catch {
        // Listener handles its own errors.
      }
    }
  }

  static fromEnv(logger: JsonLogger, url = process.env.REDIS_URL): AnalyticsRedisStore {
    if (!url) return new AnalyticsRedisStore(null, null, logger);
    const cmd = createClient({
      url,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 2000,
        reconnectStrategy: (retries: number) => Math.min(200 * 2 ** retries, 10_000),
      },
    });
    const sub = cmd.duplicate();
    const store = new AnalyticsRedisStore(
      cmd as unknown as RedisCommandClient,
      sub as unknown as RedisSubscriberClient,
      logger,
    );
    cmd.on('error', (e: Error) => logger.write('warn', 'analytics redis error', { reason: e.message }));
    sub.on('error', (e: Error) => logger.write('warn', 'analytics redis subscriber error', { reason: e.message }));
    cmd.on('ready', () => {
      logger.write('info', 'analytics connected to redis');
      store.notifyReady();
    });
    sub.on('ready', () => {
      logger.write('info', 'analytics redis subscriber ready');
      store.notifyReady();
    });
    cmd
      .connect()
      .catch((e: Error) =>
        logger.write('warn', 'analytics redis not reachable, running in local memory', { reason: e.message }),
      );
    sub
      .connect()
      .catch((e: Error) =>
        logger.write('warn', 'analytics redis subscriber not reachable, peer fan-out paused', { reason: e.message }),
      );
    return store;
  }

  get state(): RedisState {
    if (!this.cmd) return 'disabled';
    return this.cmd.isReady ? 'connected' : 'degraded';
  }

  get pubsubPublished(): number {
    return this.pubsubPublishedCount;
  }

  get pubsubReceived(): number {
    return this.pubsubReceivedCount;
  }

  /** Subscribes to peer-replica Pub/Sub fan-out messages (ignoring messages published by this replica). */
  async startSubscriber(onRemoteEvent: (event: NormalizedAnalyticsEvent) => void): Promise<void> {
    if (!this.sub || this.subscribed) return;
    if (!this.sub.isReady) return;
    try {
      await withTimeout(
        this.sub.subscribe(REDIS_PUBSUB_CHANNEL, (raw: string) => {
          try {
            const parsed = JSON.parse(raw) as PubSubEnvelope;
            if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.event?.eventId) return;
            this.pubsubReceivedCount += 1;
            redisPubSubCounter.inc({ direction: 'receive', outcome: 'ok' });
            onRemoteEvent(parsed.event);
          } catch {
            redisPubSubCounter.inc({ direction: 'receive', outcome: 'error' });
          }
        }),
        REDIS_TIMEOUT_MS * 5,
      );
      this.subscribed = true;
    } catch (e) {
      this.warnThrottled('analytics redis subscribe failed', e as Error);
    }
  }

  /** Loads recent anonymized events from the Redis ZSET on startup to warm the sliding window. */
  async loadRecent(nowMs = Date.now()): Promise<NormalizedAnalyticsEvent[]> {
    if (!this.cmd || !this.cmd.isReady) return [];
    const minScore = nowMs - MAX_RETENTION_MS;
    try {
      const members = await withTimeout(
        this.cmd.zRangeByScore(REDIS_EVENTS_ZSET_KEY, minScore, '+inf'),
        REDIS_TIMEOUT_MS * 5,
      );
      const events: NormalizedAnalyticsEvent[] = [];
      for (const m of members) {
        try {
          const parsed = JSON.parse(m) as NormalizedAnalyticsEvent;
          if (parsed && typeof parsed.eventId === 'string' && typeof parsed.type === 'string') {
            events.push(parsed);
          }
        } catch {
          // Ignore malformed legacy member.
        }
      }
      return events;
    } catch (e) {
      this.warnThrottled('analytics redis warm-up failed, starting with empty window', e as Error);
      return [];
    }
  }

  /** Persists one anonymized event into the rolling ZSET and broadcasts it over Redis Pub/Sub. */
  async persistAndBroadcast(event: NormalizedAnalyticsEvent, nowMs = Date.now()): Promise<boolean> {
    if (!this.cmd) return false;
    if (!this.cmd.isReady) {
      redisPubSubCounter.inc({ direction: 'publish', outcome: 'degraded' });
      return false;
    }
    const envelope: PubSubEnvelope = { originInstanceId: this.instanceId, event };
    const cutoff = nowMs - MAX_RETENTION_MS;
    try {
      await withTimeout(
        Promise.all([
          this.cmd.zAdd(REDIS_EVENTS_ZSET_KEY, { score: event.occurredAtMs, value: JSON.stringify(event) }),
          this.cmd.zRemRangeByScore(REDIS_EVENTS_ZSET_KEY, '-inf', cutoff),
          this.cmd.expire(REDIS_EVENTS_ZSET_KEY, REDIS_ZSET_TTL_SECONDS),
          this.cmd.publish(REDIS_PUBSUB_CHANNEL, JSON.stringify(envelope)),
        ]),
        REDIS_TIMEOUT_MS,
      );
      this.pubsubPublishedCount += 1;
      redisPubSubCounter.inc({ direction: 'publish', outcome: 'ok' });
      return true;
    } catch (e) {
      redisPubSubCounter.inc({ direction: 'publish', outcome: 'error' });
      this.warnThrottled('analytics redis write/publish failed, serving locally', e as Error);
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.subscribed && this.sub?.unsubscribe) {
      await this.sub.unsubscribe(REDIS_PUBSUB_CHANNEL).catch(() => undefined);
      this.subscribed = false;
    }
    await this.sub?.close?.().catch(() => undefined);
    await this.cmd?.close?.().catch(() => undefined);
  }

  private warnThrottled(msg: string, e: Error): void {
    const now = Date.now();
    if (now - this.lastWarningMs > 60_000) {
      this.lastWarningMs = now;
      this.logger.write('warn', msg, { reason: e.message });
    }
  }
}
