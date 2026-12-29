import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Response } from 'express';
import {
  AuthUser,
  Broker,
  Envelope,
  JsonLogger,
  QUEUES,
  STAFF_ROLES,
  businessCounter,
  businessGauge,
  businessHistogram,
  contractErrors,
} from '@exo/common';
import { PiiAnonymizer } from './anonymizer';
import { AnalyticsProcessor } from './processor';
import { AnalyticsRedisStore } from './redis-store';
import { AnalyticsStreamHub } from './stream-hub';
import {
  AnalyticsEventType,
  AnalyticsFilter,
  AnalyticsSnapshot,
  NormalizedAnalyticsEvent,
  StaffDiagnostics,
} from './types';

export const ANALYTICS_BROKER = Symbol('ANALYTICS_BROKER');
export const ANALYTICS_REDIS = Symbol('ANALYTICS_REDIS');
export const ANALYTICS_ANONYMIZER = Symbol('ANALYTICS_ANONYMIZER');
export const ANALYTICS_PROCESSOR = Symbol('ANALYTICS_PROCESSOR');
export const ANALYTICS_HUB = Symbol('ANALYTICS_HUB');

const eventsIngested = businessCounter(
  'exo_analytics_events_ingested_total',
  'Real-time analytics events ingested by event type and source (rabbitmq, http, redis_pubsub)',
  ['type', 'source'],
);
const deadLetteredCounter = businessCounter(
  'exo_analytics_dead_lettered_total',
  'Analytics messages rejected to DLQ by kind (invalid, exhausted)',
  ['kind'],
);
const processingLagSeconds = businessHistogram(
  'exo_analytics_processing_lag_seconds',
  'End-to-end event processing lag from source timestamp to analytics ingestion in seconds',
  [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  ['type'],
);
const activeSseClientsGauge = businessGauge(
  'exo_analytics_sse_clients',
  'Number of currently connected authenticated SSE analytics clients',
);
const liveQueueDepthGauge = businessGauge(
  'exo_analytics_queue_depth',
  'Current number of retrieval jobs waiting in queue',
);
const liveInFlightGauge = businessGauge(
  'exo_analytics_in_flight_jobs',
  'Current number of retrieval jobs executing inference',
);

export function isStaffUser(user: AuthUser): boolean {
  return user.roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));
}

/**
 * Coordinates the 3-layer Real-time Analytics pipeline:
 *  Layer 1 (Ingestion): RabbitMQ `analytics.pipeline-events` subscription + internal training-epoch hook + PII anonymization
 *  Layer 2 (Processing): pure sliding-window AnalyticsProcessor
 *  Layer 3 (Storage & Serving): Redis ZSET/PubSub horizontal fan-out + SSE StreamHub + REST snapshot/diagnostics
 */
@Injectable()
export class AnalyticsService implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown {
  private readonly logger = new JsonLogger('analytics');
  private deadLetteredInvalid = 0;
  private deadLetteredExhausted = 0;
  private redisWatchTimer?: NodeJS.Timeout;
  private redisHydrated = false;
  private syncingRedis = false;

  constructor(
    @Inject(ANALYTICS_ANONYMIZER) private readonly anonymizer: PiiAnonymizer,
    @Inject(ANALYTICS_PROCESSOR) private readonly processor: AnalyticsProcessor,
    @Inject(ANALYTICS_REDIS) private readonly redis: AnalyticsRedisStore,
    @Inject(ANALYTICS_HUB) private readonly hub: AnalyticsStreamHub,
    @Optional() @Inject(ANALYTICS_BROKER) private readonly broker?: Broker,
  ) {}

  async onModuleInit(): Promise<void> {
    this.hub.setOnClientsChanged((count) => activeSseClientsGauge.set(count));
    this.hub.startHeartbeats();

    // Hydrate immediately once Redis reports ready, and re-check periodically if Redis drops/recovers.
    this.redis.onReady(() => {
      void this.syncRedisConnection();
    });
    await this.syncRedisConnection();
    this.redisWatchTimer = setInterval(() => {
      void this.syncRedisConnection();
    }, 5_000);
    this.redisWatchTimer.unref();

    if (this.broker) {
      await this.broker.subscribe({
        queue: QUEUES.analyticsPipelineEvents.name,
        prefetch: 50,
        onInvalid: async (_body, env, problem) => this.onInvalidMessage(env, problem),
        onExhausted: async (_body, env, err) => this.onExhaustedMessage(env, err),
        handlers: {
          JobQueued: (b, e) => this.handleBrokerEvent('JobQueued', b, e),
          InferenceStarted: (b, e) => this.handleBrokerEvent('InferenceStarted', b, e),
          InferenceCompleted: (b, e) => this.handleBrokerEvent('InferenceCompleted', b, e),
          InferenceFailed: (b, e) => this.handleBrokerEvent('InferenceFailed', b, e),
          ResultProduced: (b, e) => this.handleBrokerEvent('ResultProduced', b, e),
          ResultStored: (b, e) => this.handleBrokerEvent('ResultStored', b, e),
          ResultRejected: (b, e) => this.handleBrokerEvent('ResultRejected', b, e),
          TrainingEpochReported: (b, e) => this.handleBrokerEvent('TrainingEpochReported', b, e),
        },
      });
      this.broker.start();
    }
  }

  /**
   * Runs BEFORE NestJS calls httpServer.close() on SIGTERM: actively ends every open SSE stream so
   * `docker compose stop analytics` terminates immediately (< 100 ms) and browsers receive EOF at once
   * instead of deadlocking httpServer.close() until SIGKILL.
   */
  beforeApplicationShutdown(): void {
    if (this.redisWatchTimer) {
      clearInterval(this.redisWatchTimer);
      this.redisWatchTimer = undefined;
    }
    this.hub.closeAll();
    activeSseClientsGauge.set(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.beforeApplicationShutdown();
    await this.broker?.close();
    await this.redis.close();
  }

  async syncRedisConnection(): Promise<void> {
    if (this.redis.state !== 'connected') {
      this.redisHydrated = false;
      return;
    }
    if (this.syncingRedis) return;
    this.syncingRedis = true;
    try {
      if (!this.redisHydrated) {
        const loaded = await this.redis.loadRecent();
        if (loaded.length > 0) this.processor.hydrate(loaded);
        this.redisHydrated = true;
      }
      await this.redis.startSubscriber((remoteEvent) => this.applyRemoteEvent(remoteEvent));
    } finally {
      this.syncingRedis = false;
    }
  }

  healthStatus(): { ready: boolean; messageBroker: string; redis: string } {
    const brokerState = !this.broker ? 'disabled' : this.broker.connected ? 'ok' : 'down';
    const ready = brokerState !== 'down';
    return { ready, messageBroker: brokerState, redis: this.redis.state === 'connected' ? 'ok' : this.redis.state };
  }

  diagnostics(): StaffDiagnostics {
    return {
      brokerConnected: this.broker ? this.broker.connected : false,
      redisState: this.redis.state,
      activeSseClients: this.hub.activeClients,
      maxSseClients: this.hub.capacity,
      deadLetteredInvalid: this.deadLetteredInvalid,
      deadLetteredExhausted: this.deadLetteredExhausted,
      deduplicatedEvents: this.processor.deduplicatedEvents,
      droppedSlowClients: this.hub.droppedSlowClients,
      pubsubPublished: this.redis.pubsubPublished,
      pubsubReceived: this.redis.pubsubReceived,
      recentErrors: this.processor.recentErrorEntries,
    };
  }

  snapshot(filter: AnalyticsFilter, user: AuthUser): AnalyticsSnapshot {
    const staff = isStaffUser(user);
    return this.processor.snapshot(filter, staff ? this.diagnostics() : undefined);
  }

  canAcceptStreamClient(): boolean {
    return this.hub.activeClients < this.hub.capacity;
  }

  subscribeStream(res: Response, filter: AnalyticsFilter, user: AuthUser): string | null {
    const staff = isStaffUser(user);
    const initial = this.processor.snapshot(filter, staff ? this.diagnostics() : undefined);
    const id = this.hub.subscribe(res, filter, staff, initial);
    activeSseClientsGauge.set(this.hub.activeClients);
    return id;
  }

  unsubscribeStream(id: string): void {
    this.hub.unsubscribe(id);
    activeSseClientsGauge.set(this.hub.activeClients);
  }

  /** Layer 1 handler for RabbitMQ `exo.events` deliveries. */
  async handleBrokerEvent(type: AnalyticsEventType, body: unknown, env: Envelope): Promise<void> {
    await this.ingestRawEvent(type, body as Record<string, unknown>, env.messageId, 'rabbitmq');
  }

  /** Layer 1 handler for authenticated internal ML training epoch events. */
  async ingestTrainingEpoch(body: unknown): Promise<NormalizedAnalyticsEvent | null> {
    const problem = contractErrors('TrainingEpochReported', body);
    if (problem) throw new BadRequestException(problem);
    return this.ingestRawEvent('TrainingEpochReported', body as Record<string, unknown>, randomUUID(), 'http');
  }

  /**
   * Core ingestion pipeline: anonymize -> process sliding windows -> update gauges ->
   * fan out to local SSE clients immediately -> persist & publish via Redis asynchronously.
   */
  async ingestRawEvent(
    type: AnalyticsEventType,
    rawBody: Record<string, unknown>,
    eventId: string,
    source: 'rabbitmq' | 'http',
  ): Promise<NormalizedAnalyticsEvent | null> {
    const anonymized = this.anonymizer.normalize(type, rawBody, { eventId });
    const processed = this.processor.ingest(anonymized);
    if (!processed) return null;

    eventsIngested.inc({ type, source });
    processingLagSeconds.observe({ type }, processed.processingLagMs / 1000);
    const live = this.processor.liveCounts();
    liveQueueDepthGauge.set(live.queueDepth);
    liveInFlightGauge.set(live.inFlightJobs);

    // Push to connected SSE clients before waiting on Redis so local fan-out latency stays minimal.
    this.hub.broadcast(processed, (filter, staff) =>
      this.processor.snapshot(filter, staff ? this.diagnostics() : undefined),
    );
    activeSseClientsGauge.set(this.hub.activeClients);

    // Best-effort persist to Redis ZSET & Pub/Sub for peer replicas (fail-open).
    await this.redis.persistAndBroadcast(processed);
    return processed;
  }

  /** Applies an already-anonymized event received from a peer replica over Redis Pub/Sub. */
  applyRemoteEvent(event: NormalizedAnalyticsEvent): void {
    const processed = this.processor.ingest(event);
    if (!processed) return;
    eventsIngested.inc({ type: processed.type, source: 'redis_pubsub' });
    const live = this.processor.liveCounts();
    liveQueueDepthGauge.set(live.queueDepth);
    liveInFlightGauge.set(live.inFlightJobs);
    this.hub.broadcast(processed, (filter, staff) =>
      this.processor.snapshot(filter, staff ? this.diagnostics() : undefined),
    );
    activeSseClientsGauge.set(this.hub.activeClients);
  }

  onInvalidMessage(env: Envelope, problem: string): void {
    this.deadLetteredInvalid += 1;
    deadLetteredCounter.inc({ kind: 'invalid' });
    this.logger.write('warn', 'analytics rejected invalid event to DLQ', {
      messageId: env.messageId,
      type: env.type,
      reason: problem,
    });
  }

  onExhaustedMessage(env: Envelope, error: Error): void {
    this.deadLetteredExhausted += 1;
    deadLetteredCounter.inc({ kind: 'exhausted' });
    this.logger.write('error', 'analytics event exhausted retries and moved to DLQ', {
      messageId: env.messageId,
      type: env.type,
      reason: error.message,
    });
  }
}
