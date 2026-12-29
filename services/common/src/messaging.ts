import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ChannelModel, Channel, ConfirmChannel, ConsumeMessage, Options } from 'amqplib';
import Ajv, { ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { Context, SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api';
import { CORRELATION_HEADER, currentCorrelationId, requestContext } from './context';
import { JsonLogger } from './logger';
import { messagesConsumed, messagesPublished } from './metrics';

/*
 * Messaging through RabbitMQ (docs/architecture/asyncapi.yaml). Two exchanges carry the messages:
 *   exo.commands (direct) — work for exactly one consumer, e.g. "run the model on this spectrum";
 *   exo.events   (topic)  — domain events; every subscribed queue gets a copy (publish/subscribe).
 * Each work queue has a retry queue and a dead-letter queue:
 *   a handler that fails → the message is rejected → exchange exo.retry → <queue>.retry, which holds it for
 *   RETRY_DELAY_MS and returns it to <queue>; after MAX_ATTEMPTS it goes to <queue>.dlq through exo.dead.
 *   A message that breaks its schema goes to <queue>.dlq at once: retrying cannot repair it.
 * The inference worker (Python) declares the same queues with the same arguments (services/inference/worker.py).
 */

export const EXCHANGE = {
  commands: 'exo.commands',
  events: 'exo.events',
  retry: 'exo.retry',
  dead: 'exo.dead',
} as const;
export const RETRY_DELAY_MS = 5_000;
/** A publish that the broker has not confirmed in this time counts as failed (the outbox sends it again later). */
export const PUBLISH_TIMEOUT_MS = 10_000;
/** Deliveries of one message before it goes to the dead-letter queue: 5 deliveries span about 20 s of outage. */
export const MAX_ATTEMPTS = 5;

/** Message types (AsyncAPI message names) with their exchange and routing key. */
export const ROUTES = {
  InferenceRequested: { exchange: EXCHANGE.commands, routingKey: 'inference.request' },
  JobQueued: { exchange: EXCHANGE.events, routingKey: 'retrieval.job.queued' },
  InferenceStarted: { exchange: EXCHANGE.events, routingKey: 'inference.started' },
  InferenceCompleted: { exchange: EXCHANGE.events, routingKey: 'inference.completed' },
  InferenceFailed: { exchange: EXCHANGE.events, routingKey: 'inference.failed' },
  ResultProduced: { exchange: EXCHANGE.events, routingKey: 'retrieval.result.produced' },
  ResultStored: { exchange: EXCHANGE.events, routingKey: 'registry.result.stored' },
  ResultRejected: { exchange: EXCHANGE.events, routingKey: 'registry.result.rejected' },
  TrainingEpochReported: { exchange: EXCHANGE.events, routingKey: 'ml.training.epoch' },
} as const;
export type MessageType = keyof typeof ROUTES;

/** Work queues: who consumes what. */
export const QUEUES = {
  inferenceRequests: { name: 'inference.requests', exchange: EXCHANGE.commands, bindings: ['inference.request'] },
  retrievalInferenceEvents: {
    name: 'retrieval.inference-events',
    exchange: EXCHANGE.events,
    bindings: ['inference.started', 'inference.completed', 'inference.failed'],
  },
  registryResultEvents: {
    name: 'registry.result-events',
    exchange: EXCHANGE.events,
    bindings: ['retrieval.result.produced'],
  },
  retrievalRegistryEvents: {
    name: 'retrieval.registry-events',
    exchange: EXCHANGE.events,
    bindings: ['registry.result.stored', 'registry.result.rejected'],
  },
  analyticsPipelineEvents: {
    name: 'analytics.pipeline-events',
    exchange: EXCHANGE.events,
    bindings: [
      'retrieval.job.queued',
      'inference.started',
      'inference.completed',
      'inference.failed',
      'retrieval.result.produced',
      'registry.result.stored',
      'registry.result.rejected',
      'ml.training.epoch',
    ],
  },
} as const;

/* ---------- Contracts: JSON Schemas of the message bodies (services/common/contracts) ---------- */

const CONTRACTS_DIR = join(__dirname, '..', 'contracts');
const ajv = new Ajv({ allErrors: true, strict: true });
addFormats(ajv);
const validators = new Map<MessageType, ValidateFunction>();

export function contractSchema(type: MessageType): Record<string, unknown> {
  return JSON.parse(readFileSync(join(CONTRACTS_DIR, `${type}.schema.json`), 'utf8'));
}

/** Returns null when the body matches the schema of its message type, otherwise the errors in words. */
export function contractErrors(type: string, body: unknown): string | null {
  if (!(type in ROUTES)) return `unknown message type "${type}"`;
  let validate = validators.get(type as MessageType);
  if (!validate) {
    validate = ajv.compile(contractSchema(type as MessageType));
    validators.set(type as MessageType, validate);
  }
  return validate(body) ? null : ajv.errorsText(validate.errors, { dataVar: type });
}

export class ContractError extends Error {}

/* ---------- Topology ---------- */

/** Declares exchanges and queues; idempotent, every service calls it at start-up. */
export async function declareTopology(ch: Channel): Promise<void> {
  await ch.assertExchange(EXCHANGE.commands, 'direct', { durable: true });
  await ch.assertExchange(EXCHANGE.events, 'topic', { durable: true });
  await ch.assertExchange(EXCHANGE.retry, 'direct', { durable: true });
  await ch.assertExchange(EXCHANGE.dead, 'direct', { durable: true });
  for (const q of Object.values(QUEUES)) {
    await ch.assertQueue(q.name, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': EXCHANGE.retry, 'x-dead-letter-routing-key': q.name },
    });
    for (const key of q.bindings) await ch.bindQueue(q.name, q.exchange, key);
    await ch.assertQueue(`${q.name}.retry`, {
      durable: true,
      arguments: { 'x-message-ttl': RETRY_DELAY_MS, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': q.name },
    });
    await ch.bindQueue(`${q.name}.retry`, EXCHANGE.retry, q.name);
    await ch.assertQueue(`${q.name}.dlq`, { durable: true });
    await ch.bindQueue(`${q.name}.dlq`, EXCHANGE.dead, q.name);
  }
}

/** Delivery number of a message on a queue: 1 + how often it came back from the retry queue. */
export function attemptOf(headers: Record<string, unknown> | undefined, queue: string): number {
  const deaths = (headers?.['x-death'] as { queue?: string; reason?: string; count?: number }[] | undefined) ?? [];
  const rejected = deaths.find((d) => d.queue === queue && d.reason === 'rejected');
  return 1 + Number(rejected?.count ?? 0);
}

/* ---------- Trace and correlation context in AMQP headers ---------- */

/** Headers that carry the current correlation ID and trace context (W3C traceparent) into a message. */
export function contextHeaders(): Record<string, string> {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  const cid = currentCorrelationId();
  if (cid) carrier[CORRELATION_HEADER] = cid;
  return carrier;
}

function contextFrom(headers: Record<string, unknown> | undefined): Context {
  const carrier: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) if (typeof v === 'string') carrier[k] = v;
  return propagation.extract(context.active(), carrier);
}

/* ---------- Broker connection ---------- */

export interface Envelope {
  messageId: string;
  type: MessageType;
  queue: string;
  attempt: number;
  correlationId?: string;
}

export type Handler = (body: unknown, envelope: Envelope) => Promise<void>;

interface Subscription {
  queue: string;
  handlers: Partial<Record<MessageType, Handler>>;
  prefetch: number;
  /** Called once when a message has failed MAX_ATTEMPTS times, before it is dead-lettered. */
  onExhausted?: (body: unknown, envelope: Envelope, error: Error) => Promise<void>;
  /**
   * Called before a message that breaks its contract is dead-lettered, with the parsed body (if it is JSON), so the
   * consumer can close the work it belongs to (e.g. fail the job) instead of leaving it waiting.
   */
  onInvalid?: (body: unknown, envelope: Envelope, reason: string) => Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Publishes on a confirm channel and waits for the broker's confirmation, at most PUBLISH_TIMEOUT_MS. */
function confirmedPublish(
  ch: ConfirmChannel,
  exchange: string,
  routingKey: string,
  content: Buffer,
  options: Options.Publish,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`no confirmation from the message broker in ${PUBLISH_TIMEOUT_MS} ms`)),
      PUBLISH_TIMEOUT_MS,
    );
    try {
      ch.publish(exchange, routingKey, content, options, (err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });
    } catch (e) {
      clearTimeout(timer); // the channel is already closed
      reject(e as Error);
    }
  });
}

/**
 * Connection to RabbitMQ with reconnection: the service starts and serves HTTP even when the broker is down; the
 * readiness check reports it, the outbox keeps the messages, and consumers resume after the reconnect.
 */
export class Broker {
  private model?: ChannelModel;
  private publishChannel?: ConfirmChannel;
  private readonly subscriptions: Subscription[] = [];
  private closing = false;
  private connecting = false;
  connected = false;

  constructor(
    private readonly service: string,
    private readonly url: string,
    private readonly logger: JsonLogger,
  ) {}

  /** Connects in the background, retrying with backoff up to 30 s. Resolves at once. */
  start(): void {
    void this.connectLoop();
  }

  /** One loop at a time: a second call while connecting does nothing. */
  private async connectLoop(): Promise<void> {
    if (this.connecting) return;
    this.connecting = true;
    let delay = 500;
    try {
      while (!this.closing && !this.connected) {
        try {
          await this.connectOnce();
          return;
        } catch (e) {
          this.logger.write('warn', 'message broker not reachable, retrying', {
            reason: (e as Error).message,
            retryInMs: delay,
          });
          await sleep(delay);
          delay = Math.min(delay * 2, 30_000);
        }
      }
    } finally {
      this.connecting = false;
    }
  }

  private async connectOnce(): Promise<void> {
    const model = await connect(this.url, { clientProperties: { connection_name: this.service } });
    let ready = false;
    model.on('error', (e: Error) =>
      this.logger.write('warn', 'message broker connection error', { reason: e.message }),
    );
    model.on('close', () => {
      if (this.model === model) {
        this.model = undefined;
        this.publishChannel = undefined;
        this.connected = false;
      }
      // A connection that closes during set-up is handled by the loop that is setting it up.
      if (ready && !this.closing) {
        this.logger.write('warn', 'message broker connection closed, reconnecting');
        void this.connectLoop();
      }
    });
    try {
      const setup = await model.createChannel();
      await declareTopology(setup);
      await setup.close();
      const publish = await model.createConfirmChannel();
      this.watchChannel(model, publish, 'publish');
      this.model = model;
      this.publishChannel = publish;
      for (const s of this.subscriptions) await this.consume(s);
    } catch (e) {
      this.model = undefined;
      this.publishChannel = undefined;
      await model.close().catch(() => undefined); // do not leak a half set-up connection
      throw e;
    }
    ready = true;
    this.connected = true;
    this.logger.write('info', 'connected to the message broker');
  }

  /**
   * A channel can be closed by the broker while the connection stays open (e.g. a channel error). Then no message
   * would be published or consumed on it again, so the whole connection is closed and set up anew.
   */
  private watchChannel(model: ChannelModel, ch: Channel, name: string): void {
    ch.on('error', (e: Error) =>
      this.logger.write('warn', 'message broker channel error', { channel: name, reason: e.message }),
    );
    ch.on('close', () => {
      if (this.closing || this.model !== model) return;
      this.logger.write('warn', 'message broker channel closed, reconnecting', { channel: name });
      void model.close().catch(() => undefined);
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.model?.close().catch(() => undefined);
  }

  /**
   * Publishes one message and waits for the broker's confirmation. The body is checked against its schema first:
   * a service never sends a message that breaks the contract.
   */
  async publish(
    type: MessageType,
    body: unknown,
    opts: { messageId?: string; headers?: Record<string, unknown> } = {},
  ): Promise<void> {
    const errors = contractErrors(type, body);
    if (errors) throw new ContractError(errors);
    const ch = this.publishChannel;
    if (!ch) throw new Error('not connected to the message broker');
    const route = ROUTES[type];
    const options: Options.Publish = {
      messageId: opts.messageId ?? randomUUID(),
      type,
      contentType: 'application/json',
      persistent: true,
      timestamp: Math.floor(Date.now() / 1000),
      appId: this.service,
      headers: { ...contextHeaders(), ...(opts.headers ?? {}) },
    };
    await confirmedPublish(ch, route.exchange, route.routingKey, Buffer.from(JSON.stringify(body)), options);
    messagesPublished.inc({ type });
  }

  /** Consumes a queue. Handlers must be idempotent: a message can arrive more than once (at-least-once delivery). */
  async subscribe(s: Subscription): Promise<void> {
    this.subscriptions.push(s);
    if (this.model) await this.consume(s);
  }

  private async consume(s: Subscription): Promise<void> {
    if (!this.model) return;
    const model = this.model;
    const ch = await model.createChannel(); // one channel per queue: a slow queue cannot block another (bulkhead)
    this.watchChannel(model, ch, s.queue);
    await ch.prefetch(s.prefetch);
    await ch.consume(s.queue, (msg) => {
      if (!msg) return;
      this.handle(ch, s, msg).catch((e: Error) =>
        this.logger.write('error', 'message handling stopped unexpectedly; the broker delivers the message again', {
          queue: s.queue,
          messageId: msg.properties.messageId,
          reason: e.message,
        }),
      );
    });
  }

  /**
   * Acknowledgement on a channel that may already be closed (broker gone while the handler ran). Then the broker has
   * put the message back itself, so the failure is only logged: the message is delivered again after the reconnect.
   */
  private settle(ch: Channel, msg: ConsumeMessage, action: 'ack' | 'nack' | 'requeue'): boolean {
    try {
      if (action === 'ack') ch.ack(msg);
      else ch.nack(msg, false, action === 'requeue');
      return true;
    } catch (e) {
      this.logger.write('warn', 'could not settle the message, the broker will deliver it again', {
        messageId: msg.properties.messageId,
        action,
        reason: (e as Error).message,
      });
      return false;
    }
  }

  private async handle(ch: Channel, s: Subscription, msg: ConsumeMessage): Promise<void> {
    const type = String(msg.properties.type ?? '') as MessageType;
    const headers = msg.properties.headers ?? {};
    const envelope: Envelope = {
      messageId: String(msg.properties.messageId ?? ''),
      type,
      queue: s.queue,
      attempt: attemptOf(headers, s.queue),
      correlationId:
        typeof headers[CORRELATION_HEADER] === 'string' ? (headers[CORRELATION_HEADER] as string) : undefined,
    };
    let body: unknown;
    try {
      body = JSON.parse(msg.content.toString('utf8'));
    } catch {
      body = undefined;
    }
    const handler = s.handlers[type];
    const problem = !envelope.messageId
      ? 'message has no messageId'
      : !handler
        ? `no handler for message type "${type}"`
        : body === undefined
          ? 'body is not JSON'
          : contractErrors(type, body);
    if (problem) {
      if (s.onInvalid) {
        try {
          await s.onInvalid(body, envelope, problem);
        } catch (inner) {
          this.logger.write('error', 'handler for invalid message failed', {
            messageId: envelope.messageId,
            reason: (inner as Error).message,
          });
        }
      }
      await this.deadLetter(ch, s.queue, msg, problem, 'invalid');
      return;
    }

    const tracer = trace.getTracer('exo-messaging');
    const parent = contextFrom(headers);
    await requestContext.run({ correlationId: envelope.correlationId ?? envelope.messageId }, () =>
      tracer.startActiveSpan(
        `${s.queue} process ${type}`,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'rabbitmq',
            'messaging.destination.name': s.queue,
            'messaging.message.id': envelope.messageId,
            'messaging.operation.type': 'process',
            'exo.message.type': type,
            'exo.message.attempt': envelope.attempt,
          },
        },
        parent,
        async (span) => {
          try {
            await handler!(body, envelope);
            if (this.settle(ch, msg, 'ack')) messagesConsumed.inc({ type, outcome: 'handled' });
          } catch (e) {
            const error = e as Error;
            span.recordException(error);
            span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
            if (envelope.attempt >= MAX_ATTEMPTS) {
              try {
                await s.onExhausted?.(body, envelope, error);
              } catch (inner) {
                this.logger.write('error', 'handler for exhausted message failed', {
                  messageId: envelope.messageId,
                  reason: (inner as Error).message,
                });
              }
              await this.deadLetter(ch, s.queue, msg, error.message, 'exhausted');
            } else {
              this.logger.write('warn', 'message handling failed, will retry', {
                messageId: envelope.messageId,
                type,
                attempt: envelope.attempt,
                retryInMs: RETRY_DELAY_MS,
                reason: error.message,
              });
              // → exo.retry → <queue>.retry → back to <queue> after the delay
              if (this.settle(ch, msg, 'nack')) messagesConsumed.inc({ type, outcome: 'retried' });
            }
          } finally {
            span.end();
          }
        },
      ),
    );
  }

  /** Moves a message to <queue>.dlq with the reason, then acknowledges it on the work queue. */
  private async deadLetter(
    ch: Channel,
    queue: string,
    msg: ConsumeMessage,
    reason: string,
    kind: 'invalid' | 'exhausted',
  ): Promise<void> {
    this.logger.write('error', 'message dead-lettered', {
      queue,
      messageId: msg.properties.messageId,
      type: msg.properties.type,
      kind,
      reason,
    });
    const confirm = this.publishChannel;
    try {
      if (!confirm) throw new Error('not connected to the message broker');
      await confirmedPublish(confirm, EXCHANGE.dead, queue, msg.content, {
        ...msg.properties,
        headers: {
          ...(msg.properties.headers ?? {}),
          'x-exo-dead-letter-reason': reason.slice(0, 500),
          'x-exo-dead-letter-kind': kind,
        },
      } as Options.Publish);
    } catch (e) {
      // Not stored in the dead-letter queue: give the message back instead of losing it.
      this.logger.write('error', 'dead-lettering failed, message returned to the queue', {
        queue,
        reason: (e as Error).message,
      });
      this.settle(ch, msg, 'requeue');
      return;
    }
    if (this.settle(ch, msg, 'ack'))
      messagesConsumed.inc({ type: String(msg.properties.type ?? 'unknown'), outcome: 'dead_lettered' });
  }
}
