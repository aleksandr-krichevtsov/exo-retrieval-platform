import { Inject, Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Broker, JsonLogger, OutboxRelay, QUEUES, readinessChecks, required } from '@exo/common';
import { RETRIEVAL_RELAY } from './messaging.tokens';
import { RetrievalService } from './retrieval.service';

const logger = new JsonLogger('retrieval');

export const brokerProvider = {
  provide: Broker,
  useFactory: () => new Broker('retrieval', required('AMQP_URL'), logger),
};

export const relayProvider = {
  provide: RETRIEVAL_RELAY,
  inject: [DataSource, Broker],
  useFactory: (db: DataSource, broker: Broker) => new OutboxRelay('retrieval', db, broker, logger),
};

/**
 * Connects the retrieval service to RabbitMQ: publishes its outbox (InferenceRequested, ResultProduced) and consumes
 * the events of the inference worker and of the registry (docs/architecture/asyncapi.yaml).
 */
@Injectable()
export class RetrievalMessaging implements OnModuleInit, OnApplicationShutdown {
  private sweeper?: NodeJS.Timeout;
  constructor(
    private readonly broker: Broker,
    @Inject(RETRIEVAL_RELAY) private readonly relay: OutboxRelay,
    private readonly service: RetrievalService,
  ) {}

  async onModuleInit(): Promise<void> {
    readinessChecks.set('messageBroker', () => this.broker.connected);
    const exhausted = (body: any, env: any, e: Error) => this.service.onExhausted(body, env, e);
    const invalid = (body: unknown, env: any, problem: string) => this.service.onInvalid(body, env, problem);
    await this.broker.subscribe({
      queue: QUEUES.retrievalInferenceEvents.name,
      prefetch: 10,
      onExhausted: exhausted,
      onInvalid: invalid,
      handlers: {
        InferenceStarted: (b, e) => this.service.onInferenceStarted(b, e),
        InferenceCompleted: (b, e) => this.service.onInferenceCompleted(b, e),
        InferenceFailed: (b, e) => this.service.onInferenceFailed(b, e),
      },
    });
    await this.broker.subscribe({
      queue: QUEUES.retrievalRegistryEvents.name,
      prefetch: 10,
      onExhausted: exhausted,
      onInvalid: invalid,
      handlers: {
        ResultStored: (b, e) => this.service.onResultStored(b, e),
        ResultRejected: (b, e) => this.service.onResultRejected(b, e),
      },
    });
    this.broker.start();
    this.relay.start();
    this.sweeper = setInterval(() => {
      this.service
        .failStaleJobs()
        .catch((e: Error) => logger.write('warn', 'stale job check failed', { reason: e.message }));
    }, 60_000);
    this.sweeper.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    this.relay.stop();
    await this.broker.close();
  }
}
