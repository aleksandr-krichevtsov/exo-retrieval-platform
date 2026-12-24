import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get as httpGet, IncomingMessage, request as httpRequest, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import * as jwt from 'jsonwebtoken';
import { metrics } from '@exo/common';
import { createGateway, GatewayConfig } from './app';

/*
 * The gateway in front of fake services (plain HTTP servers that echo what they received), so routing, the
 * correlation ID, authentication, internal paths, the rate limit and failures are tested without the real services.
 */
const SECRET = 'gateway-test-secret-0123456789abcdef-not-used-elsewhere';
const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

function listen(server: Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );
}

/** A fake service: answers with the path and headers it got; /health/ready answers `ready`. */
async function fakeService(ready = true): Promise<string> {
  return listen(
    createServer((req, res) => {
      if (req.url === '/health/ready') return void res.writeHead(ready ? 200 : 503).end();
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          path: req.url,
          cid: req.headers['x-correlation-id'],
          auth: req.headers.authorization ?? null,
        }),
      );
    }),
  );
}

async function gateway(over: Partial<GatewayConfig> = {}): Promise<string> {
  const catalog = await fakeService();
  const identity = await fakeService();
  const { app } = createGateway({
    routes: { catalog, identity },
    jwtSecret: SECRET,
    ratePerMinute: 600,
    burst: 50,
    ...over,
  });
  return listen(createServer(app));
}

const token = (sub = '00000000-0000-4000-8000-000000000001', roles = ['researcher']) =>
  jwt.sign({ roles }, SECRET, { algorithm: 'HS256', subject: sub, issuer: 'exo-identity', expiresIn: 60 });

test('live answers without the services; ready reports every service', async () => {
  const down = await listen(createServer((_q, r) => r.writeHead(503).end()));
  const ok = await fakeService();
  const { app } = createGateway({
    routes: { catalog: ok, registry: down },
    jwtSecret: SECRET,
    ratePerMinute: 60,
    burst: 5,
  });
  const url = await listen(createServer(app));
  assert.deepEqual(await (await fetch(`${url}/health/live`)).json(), { status: 'ok' });
  const r = await fetch(`${url}/health/ready`);
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { status: 'degraded', services: { catalog: 'ok', registry: 'down' } });
  const all = await gateway();
  assert.equal((await fetch(`${all}/health/ready`)).status, 200);
});

test('a request is routed with its path, the token and a correlation ID that comes back to the client', async () => {
  const url = await gateway();
  const r = await fetch(`${url}/api/catalog/model-versions?usable=true`, {
    headers: { authorization: `Bearer ${token()}` },
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.path, '/model-versions?usable=true');
  assert.match(body.cid, /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.get('x-correlation-id'), body.cid);
  assert.match(body.auth, /^Bearer /);
  // A client's own correlation ID is kept if it is a UUID; anything else is replaced (no log injection through it).
  const mine = '0f5b9a52-8c1e-4f6e-9d1a-3b2c4d5e6f70';
  const own = await fetch(`${url}/api/catalog/datasets`, {
    headers: { authorization: `Bearer ${token()}`, 'x-correlation-id': mine },
  });
  assert.equal((await own.json()).cid, mine);
  const junk = await fetch(`${url}/api/catalog/datasets`, {
    headers: { authorization: `Bearer ${token()}`, 'x-correlation-id': 'not-a-uuid "fake":"field"' },
  });
  assert.match((await junk.json()).cid, /^[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test('without a valid token only the public paths pass', async () => {
  const url = await gateway();
  for (const path of ['/api/catalog/datasets', '/api/catalog/model-versions']) {
    const r = await fetch(`${url}${path}`);
    assert.equal(r.status, 401, path);
    const body = await r.json();
    assert.equal(body.error, 'UNAUTHORIZED');
    assert.equal(body.correlationId, r.headers.get('x-correlation-id'));
  }
  const forged = jwt.sign({ roles: ['admin'] }, 'another-secret-of-sufficient-length-000', {
    algorithm: 'HS256',
    subject: 'x',
    issuer: 'exo-identity',
  });
  assert.equal(
    (await fetch(`${url}/api/catalog/datasets`, { headers: { authorization: `Bearer ${forged}` } })).status,
    401,
  );
  for (const path of [
    '/api/identity/auth/login',
    '/api/catalog/parameters',
    '/api/catalog/model-versions/00000000-0000-4000-8000-000000000211',
    '/api/catalog/openapi.json',
  ]) {
    assert.equal((await fetch(`${url}${path}`)).status, 200, path);
  }
});

test('internal endpoints of the services are not reachable, even with a token', async () => {
  const url = await gateway();
  for (const path of [
    '/api/catalog/internal/x',
    '/api/catalog/INTERNAL',
    '/api/registry/internal/results',
    '/api/analytics/internal/events/training-epoch',
    '/api/analytics/metrics',
    '/api/assistant/metrics',
    '/api/assistant/metrics?x=1',
  ]) {
    const r = await fetch(`${url}${path}`, { headers: { authorization: `Bearer ${token()}` } });
    assert.equal(r.status, 404, path);
    assert.equal((await r.json()).error, 'NOT_FOUND');
  }
});

test('the rate limit answers 429 with Retry-After per user, and anonymous clients per IP', async () => {
  const url = await gateway({ ratePerMinute: 60, burst: 2 });
  const auth = { authorization: `Bearer ${token('00000000-0000-4000-8000-0000000000aa')}` };
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await fetch(`${url}/api/catalog/datasets`, { headers: auth })).status);
  assert.deepEqual(statuses, [200, 200, 429]);
  const limited = await fetch(`${url}/api/catalog/datasets`, { headers: auth });
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.equal((await limited.json()).error, 'TOO_MANY_REQUESTS');
  // Another user still has its own bucket.
  assert.equal(
    (
      await fetch(`${url}/api/catalog/datasets`, {
        headers: { authorization: `Bearer ${token('00000000-0000-4000-8000-0000000000bb')}` },
      })
    ).status,
    200,
  );
  const anon = [];
  for (let i = 0; i < 3; i++) anon.push((await fetch(`${url}/api/catalog/parameters`)).status);
  assert.deepEqual(anon, [200, 200, 429]);
  const text = await metrics.metrics();
  assert.match(text, /exo_gateway_rate_limited_total \d+/);
});

test('a service that is down gives 503 in the common error format; unknown paths give 404', async () => {
  const closed = await listen(createServer());
  servers.pop()!.close(); // nothing listens on this port any more
  const { app } = createGateway({
    routes: { registry: closed },
    jwtSecret: SECRET,
    ratePerMinute: 60,
    burst: 5,
    proxyTimeoutMs: 1000,
  });
  const url = await listen(createServer(app));
  const r = await fetch(`${url}/api/registry/results`, { headers: { authorization: `Bearer ${token()}` } });
  assert.equal(r.status, 503);
  assert.deepEqual(Object.keys(await r.json()).sort(), ['correlationId', 'error', 'message', 'statusCode']);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  assert.equal((await fetch(`${url}/api/unknown/x`, { headers: { authorization: `Bearer ${token()}` } })).status, 404);
});

test('behind a proxy the anonymous rate limit uses the client address from X-Forwarded-For', async () => {
  const url = await gateway({ ratePerMinute: 60, burst: 1, trustProxy: 'loopback' });
  const as = (ip: string) => fetch(`${url}/api/catalog/parameters`, { headers: { 'x-forwarded-for': ip } });
  assert.equal((await as('10.0.0.1')).status, 200);
  assert.equal((await as('10.0.0.1')).status, 429);
  assert.equal((await as('10.0.0.2')).status, 200);
});

test('an optional service that is down is reported but does not make the gateway unready', async () => {
  const closed = await listen(createServer());
  servers.pop()!.close();
  const ok = await listen(createServer((_req, res) => res.end('{}')));
  const { app } = createGateway({
    routes: { catalog: ok, assistant: closed },
    optionalRoutes: ['assistant'],
    jwtSecret: SECRET,
    ratePerMinute: 60,
    burst: 5,
  });
  const url = await listen(createServer(app));
  const ready = await fetch(`${url}/health/ready`);
  assert.equal(ready.status, 200);
  assert.deepEqual((await ready.json()).services, { catalog: 'ok', assistant: 'down' });
  const strict = createGateway({
    routes: { catalog: ok, assistant: closed },
    jwtSecret: SECRET,
    ratePerMinute: 60,
    burst: 5,
  });
  assert.equal((await fetch(`${await listen(createServer(strict.app))}/health/ready`)).status, 503);
});

test('a route can have its own longer timeout', async () => {
  const slow = await listen(createServer((_req, res) => setTimeout(() => res.end('{"ok":true}'), 400)));
  const request = async (routeTimeoutsMs?: Record<string, number>) => {
    const { app } = createGateway({
      routes: { assistant: slow },
      jwtSecret: SECRET,
      ratePerMinute: 60,
      burst: 5,
      proxyTimeoutMs: 100,
      routeTimeoutsMs,
    });
    const url = await listen(createServer(app));
    try {
      return (await fetch(`${url}/api/assistant/x`, { headers: { authorization: `Bearer ${token()}` } })).status;
    } catch {
      return 0; // the gateway gave up and closed the connection
    }
  };
  assert.notEqual(await request(), 200); // the general timeout (100 ms) is shorter than the service's answer (400 ms)
  assert.equal(await request({ assistant: 2000 }), 200);
});

test('abrupt upstream SSE crash tears down the downstream client stream immediately', async () => {
  let upstreamSocket: import('node:net').Socket | null = null;
  const sseUpstream = await listen(
    createServer((_req, res) => {
      upstreamSocket = res.socket;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('event: snapshot\ndata: {"ok":true}\n\n');
    }),
  );
  const { app } = createGateway({
    routes: { analytics: sseUpstream },
    routeTimeoutsMs: { analytics: 60_000 },
    jwtSecret: SECRET,
    ratePerMinute: 60,
    burst: 5,
  });
  const url = await listen(createServer(app));

  const res = await fetch(`${url}/api/analytics/v1/stream`, {
    headers: { authorization: `Bearer ${token()}`, accept: 'text/event-stream' },
  });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);

  const startedAt = Date.now();
  upstreamSocket!.destroy();

  // Downstream reader must terminate (done or error) promptly instead of hanging until the 60 s proxy timeout.
  let ended: boolean;
  try {
    for (;;) {
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('gateway hung after upstream crash')), 1500)),
      ]);
      if (next.done) {
        ended = true;
        break;
      }
    }
  } catch (err) {
    assert.notEqual((err as Error).message, 'gateway hung after upstream crash');
    ended = true;
  }
  assert.equal(ended, true);
  assert.ok(Date.now() - startedAt < 1000, 'downstream SSE closed promptly after upstream crash');
});

// Regression (24.12.2026): the proxy library sends "Connection: close" without an agent, and the ingress of Azure
// Container Apps cut large responses to such requests. The ingress is not available here, so the cause is tested.
test('the connection to a service is kept alive and reused, whatever the caller asked for', async () => {
  const seen: { connection?: string; port?: number }[] = [];
  const catalog = await listen(
    createServer((req, res) => {
      seen.push({ connection: req.headers.connection, port: req.socket.remotePort });
      res.writeHead(200).end('ok');
    }),
  );
  const url = await gateway({ routes: { catalog } });
  const auth = { authorization: `Bearer ${token()}` };
  const get = (headers: Record<string, string>) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      httpGet(`${url}/api/catalog/x`, { headers, agent: false }, (r) => r.resume().on('end', () => resolve(r))).on(
        'error',
        reject,
      );
    });
  // agent: false → the caller itself sends "Connection: close", and gets the same back, not the service's keep-alive
  for (const res of [await get(auth), await get(auth)]) {
    assert.equal(res.headers.connection, 'close');
    assert.equal(res.headers['keep-alive'], undefined);
  }
  assert.deepEqual(
    seen.map((s) => s.connection),
    ['keep-alive', 'keep-alive'],
  );
  assert.equal(seen[0].port, seen[1].port);
});

test('an unused connection to a service is closed, and the idle limit does not cut a slow answer', async () => {
  const ports: number[] = [];
  const catalog = await listen(
    createServer((req, res) => {
      ports.push(req.socket.remotePort!);
      setTimeout(() => res.writeHead(200).end('ok'), 700); // longer than the idle limit below
    }),
  );
  const url = await gateway({ routes: { catalog }, upstreamIdleTimeoutMs: 500, proxyTimeoutMs: 5_000 });
  const get = () => fetch(`${url}/api/catalog/x`, { headers: { authorization: `Bearer ${token()}` } });
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 200); // reused at once, still slower than the idle limit
  await new Promise((r) => setTimeout(r, 900));
  assert.equal((await get()).status, 200);
  assert.equal(ports[0], ports[1]);
  assert.notEqual(ports[1], ports[2]);
});

test('a service that answers before the upload has arrived closes the connection of the caller', async () => {
  const catalog = await listen(createServer((_req, res) => res.writeHead(403).end('no')));
  const url = await gateway({ routes: { catalog } });
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = httpRequest(
      `${url}/api/catalog/x`,
      { method: 'POST', headers: { authorization: `Bearer ${token()}`, 'content-length': '1000000' } },
      resolve,
    );
    req.on('error', reject);
    req.write('the rest of the body is never sent');
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.headers.connection, 'close');
  res.destroy();
});
