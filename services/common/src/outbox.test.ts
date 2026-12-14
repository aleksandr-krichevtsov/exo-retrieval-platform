import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsonLogger } from './logger';
import { ContractError } from './messaging';
import { metrics } from './metrics';
import { OutboxRelay } from './outbox';

/*
 * The outbox relay over an in-memory outbox table and a fake broker: rows are published oldest first and marked,
 * a broker failure stops the round and records the error (the row is retried next round), a row that breaks its
 * contract is parked and skipped, and nothing is sent while the broker is disconnected.
 */
type Row = {
  message_id: string;
  message_type: string;
  payload: unknown;
  headers: Record<string, unknown>;
  published_at: Date | null;
  last_error: string | null;
  attempts: number;
};

function setup(count: number) {
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({
    message_id: `m-${i}`,
    message_type: 'InferenceRequested',
    payload: { i },
    headers: {},
    published_at: null,
    last_error: null,
    attempts: 0,
  }));
  const query = async (sql: string, args: unknown[] = []) => {
    if (sql.startsWith('SET LOCAL')) return [];
    if (sql.includes('count(*)')) return [{ n: rows.filter((r) => !r.published_at).length }];
    if (sql.includes('SELECT message_id'))
      return rows.filter((r) => !r.published_at && !(r.last_error ?? '').startsWith('contract:')).slice(0, 50);
    const row = rows.find((r) => r.message_id === args[0])!;
    if (sql.includes('published_at = now()')) row.published_at = new Date();
    else {
      row.attempts += 1;
      row.last_error = String(args[1]);
    }
    return [];
  };
  const db = { query, transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ query }) };
  const sent: string[] = [];
  const broker = {
    connected: true,
    fail: new Set<string>(),
    contract: new Set<string>(),
    async publish(_type: string, _body: unknown, o: { messageId: string }) {
      if (this.contract.has(o.messageId)) throw new ContractError('jobId is not a UUID');
      if (this.fail.has(o.messageId)) throw new Error('channel closed');
      sent.push(o.messageId);
    },
  };
  const relay = new OutboxRelay('retrieval', db as never, broker as never, new JsonLogger('test'), 10);
  return { rows, sent, broker, relay };
}
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};
const pending = async () => (await metrics.getSingleMetric('exo_outbox_pending_messages')!.get()).values[0]?.value;

test('publishes every waiting row in batches of 50 and marks it', async () => {
  const { rows, sent, relay } = setup(120);
  relay.wake();
  await until(() => sent.length === 120);
  for (let i = 0; i < 100 && (await pending()) !== 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(sent.length, 120);
  assert.ok(rows.every((r) => r.published_at));
  assert.equal(await pending(), 0);
});

test('a broker failure stops the round, records the error and the row is sent next time; a contract breach is parked', async () => {
  const { rows, sent, broker, relay } = setup(4);
  broker.contract.add('m-0');
  broker.fail.add('m-2');
  relay.wake();
  await until(() => rows[2].attempts === 1);
  assert.deepEqual(sent, ['m-1']);
  assert.match(rows[0].last_error!, /^contract: jobId is not a UUID/);
  assert.equal(rows[2].last_error, 'channel closed');
  broker.fail.clear();
  relay.wake();
  await until(() => sent.length === 3);
  assert.deepEqual(sent, ['m-1', 'm-2', 'm-3'], 'the parked row is skipped, the others go out in order');
});

test('nothing is sent while the broker is down; the timer drains once it is back; wake() during a round runs again', async () => {
  const { sent, broker, relay } = setup(3);
  broker.connected = false;
  relay.wake();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 0);
  broker.connected = true;
  relay.start();
  relay.wake();
  relay.wake(); // coalesced with the round in progress
  await until(() => sent.length === 3);
  relay.stop();
  assert.equal(sent.length, 3);
});
