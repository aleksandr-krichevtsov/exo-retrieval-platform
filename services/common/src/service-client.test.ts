import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { HttpException } from '@nestjs/common';
import { CORRELATION_HEADER, requestContext } from './context';
import { ServiceClient } from './http-client';
import { JsonLogger } from './logger';
import { dependencyCalls } from './metrics';

/*
 * ServiceClient against a real HTTP server on a free port: what is retried and what is not, when the circuit opens,
 * what the caller gets, and which headers travel with the call.
 */

const CID = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const servers: Server[] = [];
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

/** A dependency that answers with `answer`; every request it receives is kept in `seen`. */
async function dependency(
  name: string,
  answer: (res: ServerResponse, n: number, req: IncomingMessage) => void,
  maxConcurrent?: number,
) {
  const seen: { method?: string; url?: string; headers: IncomingMessage['headers']; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      answer(res, seen.length, req);
    });
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, client: new ServiceClient(name, url, new JsonLogger('test'), maxConcurrent) };
}

const json = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** Status and message of the error that the call ends with. */
async function failure(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof HttpException, `HttpException expected, got ${String(e)}`);
    return { status: e.getStatus(), message: e.message };
  }
  return assert.fail('the call should have failed');
}

async function outcomes(name: string): Promise<Record<string, number>> {
  const { values } = await dependencyCalls.get();
  const of = values.map((v) => ({ ...(v.labels as { dependency?: string; outcome?: string }), value: v.value }));
  return Object.fromEntries(of.filter((v) => v.dependency === name).map((v) => [v.outcome, v.value]));
}

test('a call passes on the correlation ID and the token of the caller, unless the call sets its own token', async () => {
  const { client, seen } = await dependency('dep-headers', (res) => json(res, 200, { ok: true }));
  await requestContext.run({ correlationId: CID, authorization: 'Bearer caller' }, async () => {
    assert.deepEqual(await client.call('/x?y=1'), { ok: true });
    await client.call('/x', { method: 'POST', body: { a: 1 }, headers: { authorization: 'Bearer own' } });
  });
  assert.equal(seen[0].method, 'GET');
  assert.equal(seen[0].url, '/x?y=1');
  assert.equal(seen[0].headers[CORRELATION_HEADER], CID);
  assert.equal(seen[0].headers.authorization, 'Bearer caller');
  assert.equal(seen[1].headers.authorization, 'Bearer own');
  assert.deepEqual(JSON.parse(seen[1].body), { a: 1 });
  assert.deepEqual(await outcomes('dep-headers'), { ok: 2 });
});

test('an empty answer is returned as undefined', async () => {
  const { client } = await dependency('dep-empty', (res) => res.writeHead(204).end());
  assert.equal(await client.call('/x'), undefined);
});

test('a GET that gets a 5xx is repeated up to twice and succeeds when the dependency recovers', async () => {
  const { client, seen } = await dependency('dep-recovers', (res, n) =>
    n < 3 ? json(res, 500, { message: 'broken' }) : json(res, 200, { n }),
  );
  assert.deepEqual(await client.call('/x'), { n: 3 });
  assert.equal(seen.length, 3);
  assert.deepEqual(await outcomes('dep-recovers'), { ok: 1 });
  const broken = await dependency('dep-broken', (res) => json(res, 500, {}));
  assert.equal((await failure(broken.client.call('/x'))).status, 503);
  assert.equal(broken.seen.length, 3, 'one call and two repetitions, then the failure is passed on');
});

test('a POST is never repeated: it may have changed something before it failed', async () => {
  const { client, seen } = await dependency('dep-post', (res) => json(res, 500, { message: 'broken' }));
  const e = await failure(client.call('/x', { method: 'POST', body: {} }));
  assert.equal(e.status, 503);
  assert.match(e.message, /dep-post service did not answer: dep-post answered 500/);
  assert.equal(seen.length, 1);
  assert.deepEqual(await outcomes('dep-post'), { failed: 1 });
});

test('a 4xx is the answer of the dependency: passed on unchanged, not repeated, and it never opens the circuit', async () => {
  const { client, seen } = await dependency('dep-4xx', (res) => json(res, 404, { message: 'No such model version' }));
  for (let i = 0; i < 6; i++)
    assert.deepEqual(await failure(client.call('/x')), { status: 404, message: 'No such model version' });
  assert.equal(seen.length, 6, 'one request per call, also after more failures than the threshold of the circuit');
  assert.deepEqual(await outcomes('dep-4xx'), { client_error: 6 });
});

test('a dependency that does not answer in time ends in 503', async () => {
  const { client, seen } = await dependency('dep-slow', () => undefined);
  const started = Date.now();
  const e = await failure(client.call('/x', { timeoutMs: 500, retries: 0 }));
  assert.equal(e.status, 503);
  assert.match(e.message, /did not answer/);
  assert.ok(Date.now() - started < 2000, 'the timeout of the call counts, not the default of 3 s');
  assert.equal(seen.length, 1);
});

test('after five failed calls the circuit is open: the next call fails at once and sends no request', async () => {
  const { client, seen } = await dependency('dep-down', (res) => json(res, 503, {}));
  for (let i = 0; i < 5; i++) assert.equal((await failure(client.call('/x', { retries: 0 }))).status, 503);
  const e = await failure(client.call('/x', { retries: 0 }));
  assert.deepEqual(e, { status: 503, message: 'The dep-down service is temporarily unavailable' });
  assert.equal(seen.length, 5);
  assert.deepEqual(await outcomes('dep-down'), { failed: 5, rejected: 1 });
});

test('with one call in progress and 50 waiting, the next one is refused with 503; the others are all answered', async () => {
  const held: ServerResponse[] = [];
  let open = false;
  const { client, seen } = await dependency(
    'dep-full',
    (res) => {
      if (open) json(res, 200, {});
      else held.push(res);
    },
    1,
  );
  const calls = Array.from({ length: 51 }, () => client.call('/x', { timeoutMs: 10_000 }));
  const e = await failure(client.call('/x'));
  assert.equal(e.status, 503);
  assert.match(e.message, /Too many requests to the dep-full service are in progress/);
  for (let i = 0; i < 1000 && !held.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(seen.length, 1, 'only one request at a time reaches the dependency');
  open = true;
  json(held[0], 200, {});
  await Promise.all(calls);
  assert.equal(seen.length, 51);
  assert.deepEqual(await outcomes('dep-full'), { ok: 51, rejected: 1 });
});
