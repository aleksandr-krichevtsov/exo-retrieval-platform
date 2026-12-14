import { DataSource, EntityManager } from 'typeorm';
import { JsonLogger } from './logger';
import { Broker, ContractError, MessageType, ROUTES, contextHeaders, contractErrors } from './messaging';
import { outboxPending } from './metrics';

type Query = Pick<EntityManager, 'query'>;

/**
 * Transactional outbox (migration 0010). `writeOutbox` is called inside the transaction of the change the message
 * announces; the relay publishes later and marks the row. Either both the change and the message are committed or
 * neither is; a crash between commit and publish only delays the message.
 */
export async function writeOutbox(
  tx: Query,
  schema: 'retrieval' | 'registry',
  type: MessageType,
  body: unknown,
  messageId?: string,
): Promise<string> {
  const errors = contractErrors(type, body);
  if (errors) throw new ContractError(errors);
  const route = ROUTES[type];
  const [row] = await tx.query(
    `INSERT INTO ${schema}.outbox (message_id, exchange, routing_key, message_type, payload, headers)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6) RETURNING message_id`,
    [messageId ?? null, route.exchange, route.routingKey, type, JSON.stringify(body), JSON.stringify(contextHeaders())],
  );
  return row.message_id as string;
}

/**
 * Inbox: records that a message was handled, in the transaction of the change it caused. Returns false when the
 * message was handled before (a repeated delivery), so the caller does nothing.
 */
export async function firstDelivery(
  tx: Query,
  schema: 'retrieval' | 'registry',
  messageId: string,
  type: string,
): Promise<boolean> {
  const rows = await tx.query(
    `INSERT INTO ${schema}.inbox (message_id, message_type) VALUES ($1, $2) ON CONFLICT (message_id) DO NOTHING RETURNING message_id`,
    [messageId, type],
  );
  return rows.length > 0;
}

/** Publishes the outbox of one schema: every 500 ms, and at once after `wake()`. */
export class OutboxRelay {
  private timer?: NodeJS.Timeout;
  private running = false;
  private again = false;

  constructor(
    private readonly schema: 'retrieval' | 'registry',
    private readonly db: DataSource,
    private readonly broker: Broker,
    private readonly logger: JsonLogger,
    private readonly intervalMs = 500,
  ) {}

  start(): void {
    this.timer = setInterval(() => this.wake(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  wake(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    void this.drain().finally(() => {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.wake();
      }
    });
  }

  /**
   * Publishes waiting messages in batches of 50, oldest first. Rows are locked (SKIP LOCKED), so two relays never send
   * the same row. When publishing fails, the rows sent so far stay marked, the failed row records the error, and the
   * relay stops until the next round; a message is never lost, at worst sent twice (consumers are idempotent).
   * A row whose body no longer matches its schema (possible only if a schema changed after the row was written) cannot
   * be sent by any retry: it is parked (last_error starts with "contract:") and skipped, so it does not block the rows
   * behind it. The pending count still includes it, so the outbox alert reaches the operator.
   */
  private async drain(): Promise<void> {
    await this.updatePending(); // also while the broker is down: that is when the outbox grows
    if (!this.broker.connected) return;
    try {
      for (;;) {
        const { sent, failed } = await this.db.transaction(async (tx) => {
          // A broker that stops confirming cannot keep the rows locked for ever (Broker.publish also times out).
          await tx.query(`SET LOCAL idle_in_transaction_session_timeout = '60s'`);
          const rows: {
            message_id: string;
            message_type: MessageType;
            payload: unknown;
            headers: Record<string, unknown>;
          }[] = await tx.query(
            `SELECT message_id, message_type, payload, headers FROM ${this.schema}.outbox
             WHERE published_at IS NULL AND (last_error IS NULL OR last_error NOT LIKE 'contract:%')
             ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
          );
          let count = 0;
          for (const r of rows) {
            try {
              await this.broker.publish(r.message_type, r.payload, { messageId: r.message_id, headers: r.headers });
            } catch (e) {
              if (e instanceof ContractError) {
                this.logger.write('error', 'outbox message breaks its contract, parked', {
                  schema: this.schema,
                  messageId: r.message_id,
                  reason: e.message,
                });
                await tx.query(
                  `UPDATE ${this.schema}.outbox SET attempts = attempts + 1, last_error = $2 WHERE message_id = $1`,
                  [r.message_id, `contract: ${e.message}`.slice(0, 500)],
                );
                continue;
              }
              this.logger.write('warn', 'outbox relay could not publish', {
                schema: this.schema,
                messageId: r.message_id,
                reason: (e as Error).message,
              });
              await tx.query(
                `UPDATE ${this.schema}.outbox SET attempts = attempts + 1, last_error = $2 WHERE message_id = $1`,
                [r.message_id, (e as Error).message.slice(0, 500)],
              );
              return { sent: count, failed: true };
            }
            await tx.query(`UPDATE ${this.schema}.outbox SET published_at = now() WHERE message_id = $1`, [
              r.message_id,
            ]);
            count += 1;
          }
          return { sent: count, failed: false };
        });
        if (failed || sent < 50) break;
      }
    } catch (e) {
      this.logger.write('warn', 'outbox relay round failed', { schema: this.schema, reason: (e as Error).message });
    }
    await this.updatePending();
  }

  private async updatePending(): Promise<void> {
    try {
      const [{ n }] = await this.db.query(
        `SELECT count(*)::int AS n FROM ${this.schema}.outbox WHERE published_at IS NULL`,
      );
      outboxPending.set(n);
    } catch {
      // database unreachable: the gauge keeps its last value and readiness reports the database
    }
  }
}
