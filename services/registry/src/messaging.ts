import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  Broker,
  Envelope,
  JsonLogger,
  OutboxRelay,
  QUEUES,
  businessCounter,
  firstDelivery,
  readinessChecks,
  required,
  writeOutbox,
} from '@exo/common';
import { CreateResultDto } from './dto';
import { RegistryRepository } from './registry.repository';

const logger = new JsonLogger('registry');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const resultsStored = businessCounter(
  'exo_registry_results_stored_total',
  'ResultProduced events answered with ResultStored (once per message)',
);
const resultsRejected = businessCounter(
  'exo_registry_results_rejected_total',
  'ResultProduced events answered with ResultRejected (once per message)',
);

/**
 * Connects the registry to RabbitMQ (docs/architecture/asyncapi.yaml): consumes ResultProduced, stores the result
 * and announces ResultStored, or ResultRejected when the database refuses the result (an integrity rule is broken;
 * retrying cannot help). Stored once per job: the inbox drops repeated deliveries, and the unique job_id of
 * registry.results (INSERT … ON CONFLICT) answers a second message for the same job with ResultStored of the first
 * result, never with a second result or a rejection.
 */
@Injectable()
export class RegistryMessaging implements OnModuleInit, OnApplicationShutdown {
  readonly broker = new Broker('registry', required('AMQP_URL'), logger);
  private readonly relay: OutboxRelay;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly repo: RegistryRepository,
  ) {
    this.relay = new OutboxRelay('registry', db, this.broker, logger);
  }

  async onModuleInit(): Promise<void> {
    readinessChecks.set('messageBroker', () => this.broker.connected);
    await this.broker.subscribe({
      queue: QUEUES.registryResultEvents.name,
      prefetch: 10,
      handlers: { ResultProduced: (b, e) => this.onResultProduced(b as CreateResultDto, e) },
      onExhausted: (b, e, err) =>
        this.reject(
          (b as { jobId?: unknown } | undefined)?.jobId,
          `It could not be stored after ${e.attempt} attempts (${err.message}).`,
          e,
        ),
      // A ResultProduced that breaks its contract still names a job: tell retrieval, so the job fails instead of waiting.
      onInvalid: (b, _e, problem) =>
        this.reject(
          (b as { jobId?: unknown } | undefined)?.jobId,
          `The result message is invalid (${problem.slice(0, 300)}).`,
        ),
    });
    this.broker.start();
    this.relay.start();
  }

  async onApplicationShutdown(): Promise<void> {
    this.relay.stop();
    await this.broker.close();
  }

  async onResultProduced(body: CreateResultDto, env: Envelope): Promise<void> {
    try {
      const handled = await this.db.transaction(async (tx) => {
        if (!(await firstDelivery(tx, 'registry', env.messageId, env.type))) return false; // repeated delivery
        const resultId = await this.repo.createIn(tx, body);
        await writeOutbox(tx, 'registry', 'ResultStored', { jobId: body.jobId, resultId });
        return true;
      });
      if (handled) resultsStored.inc();
    } catch (e) {
      const code = String((e as { code?: string }).code ?? '');
      if (!code.startsWith('23')) throw e; // not an integrity violation: retried (database down, timeout …)
      await this.reject(
        body.jobId,
        'The result breaks a rule of the registry (for example an unknown parameter).',
        env,
      );
    }
    this.relay.wake();
  }

  /** Announces ResultRejected. Without an envelope (invalid message, maybe without an ID) no inbox row is written. */
  private async reject(jobId: unknown, reason: string, env?: Envelope): Promise<void> {
    if (typeof jobId !== 'string' || !UUID_RE.test(jobId)) return;
    const handled = await this.db.transaction(async (tx) => {
      if (env && !(await firstDelivery(tx, 'registry', env.messageId, env.type))) return false;
      await writeOutbox(tx, 'registry', 'ResultRejected', { jobId, reason: reason.slice(0, 500) });
      return true;
    });
    if (!handled) return;
    resultsRejected.inc();
    logger.write('warn', 'result rejected', { jobId, reason });
    this.relay.wake();
  }
}
