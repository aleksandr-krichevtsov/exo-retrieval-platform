import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { BadRequestException, ForbiddenException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import * as jwt from 'jsonwebtoken';
import { AllExceptionsFilter } from './errors';
import { AuthGuard, INTERNAL_KEY, PUBLIC_KEY, ROLES_KEY, verifyToken } from './auth';
import { HealthController, readinessChecks } from './health';
import { requestLogging } from './middleware';
import { JsonLogger } from './logger';
import { currentCorrelationId, requestContext } from './context';
import { httpMetrics, metrics, startMetricsServer } from './metrics';

/* Unit tests of the shared web layer: error format, authentication guard, health, request logging, logger, metrics. */

const SECRET = 'web-test-secret-0123456789abcdef-unused-elsewhere';

/** Captures what a JsonLogger writes (it writes to stdout/stderr). */
function captureLogs<T>(fn: () => T): { result: T; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = [];
  const orig = [process.stdout.write.bind(process.stdout), process.stderr.write.bind(process.stderr)];
  const grab = (chunk: string | Uint8Array) => {
    for (const l of String(chunk).split('\n').filter(Boolean)) {
      try {
        lines.push(JSON.parse(l));
      } catch {
        /* not ours */
      }
    }
    return true;
  };
  process.stdout.write = grab as never;
  process.stderr.write = grab as never;
  try {
    return { result: fn(), lines };
  } finally {
    process.stdout.write = orig[0] as never;
    process.stderr.write = orig[1] as never;
  }
}

function httpHost(res: { status?: number; body?: unknown }) {
  const response = {
    status(code: number) {
      res.status = code;
      return this;
    },
    json(body: unknown) {
      res.body = body;
    },
  };
  return { switchToHttp: () => ({ getResponse: () => response }) } as never;
}

test('errors: HTTP exceptions keep their status and message; database rule violations map to 409/422; anything else is a logged 500', () => {
  const filter = new AllExceptionsFilter(new JsonLogger('test'));
  const out: { status?: number; body?: any } = {};
  requestContext.run({ correlationId: 'cid-1' }, () =>
    filter.catch(new BadRequestException(['a', 'b']), httpHost(out)),
  );
  assert.deepEqual(out.body, { statusCode: 400, error: 'BAD_REQUEST', message: ['a', 'b'], correlationId: 'cid-1' });
  filter.catch(new ForbiddenException('no'), httpHost(out));
  assert.equal(out.body.message, 'no');
  for (const [code, status] of [
    ['23505', 409],
    ['23514', 422],
    ['23503', 422],
    ['23000', 409],
  ] as const) {
    const e = Object.assign(new QueryFailedError('q', [], new Error('x')), { code });
    filter.catch(e, httpHost(out));
    assert.equal(out.status, status, code);
  }
  const { lines } = captureLogs(() => filter.catch(new Error('secret detail'), httpHost(out)));
  assert.equal(out.status, 500);
  assert.equal(out.body.message, 'Internal server error', 'the cause is not shown to the client');
  assert.equal(lines[0].level, 'error');
  assert.match(String(lines[0].stack), /secret detail/);
});

function guardFor(meta: Record<string, unknown>, headers: Record<string, string>) {
  const reflector = { getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector;
  const req: { headers: Record<string, string>; user?: unknown } = { headers };
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
  return { run: () => new AuthGuard(reflector).canActivate(ctx), req };
}
const bearer = (roles: string[], secret = SECRET, opts: jwt.SignOptions = {}) =>
  `Bearer ${jwt.sign({ roles }, secret, { algorithm: 'HS256', subject: 'u-1', issuer: 'exo-identity', ...opts })}`;

test('guard: public passes; internal needs the internal token; others need a valid token and one of the roles', () => {
  process.env.JWT_SECRET = SECRET;
  process.env.INTERNAL_TOKEN = 'internal-token-0123456789';
  assert.equal(guardFor({ [PUBLIC_KEY]: true }, {}).run(), true);
  assert.equal(guardFor({ [INTERNAL_KEY]: true }, { 'x-internal-token': 'internal-token-0123456789' }).run(), true);
  assert.throws(() => guardFor({ [INTERNAL_KEY]: true }, { 'x-internal-token': 'wrong' }).run(), ForbiddenException);
  assert.throws(() => guardFor({ [INTERNAL_KEY]: true }, {}).run(), ForbiddenException);
  const ok = guardFor({ [ROLES_KEY]: ['curator', 'admin'] }, { authorization: bearer(['curator']) });
  assert.equal(ok.run(), true);
  assert.deepEqual(ok.req.user, { userId: 'u-1', roles: ['curator'] });
  assert.throws(
    () => guardFor({ [ROLES_KEY]: ['admin'] }, { authorization: bearer(['researcher']) }).run(),
    /needs the role: admin/,
  );
  assert.equal(guardFor({}, { authorization: bearer([]) }).run(), true, 'no roles listed: any signed-in user');
  assert.throws(() => guardFor({}, {}).run(), UnauthorizedException);
});

test('verifyToken: wrong secret, other issuer, other algorithm and expired tokens are refused', () => {
  assert.throws(() => verifyToken(undefined, SECRET), /Sign in to continue/);
  assert.throws(() => verifyToken('Basic abc', SECRET), /Sign in to continue/);
  assert.throws(() => verifyToken(bearer([], 'another-secret-of-sufficient-length-01'), SECRET), /expired/);
  assert.throws(() => verifyToken(bearer([], SECRET, { issuer: 'someone-else' }), SECRET), /expired/);
  assert.throws(() => verifyToken(bearer([], SECRET, { expiresIn: -10 }), SECRET), /expired/);
  const none = `Bearer ${jwt.sign({ roles: ['admin'] }, '', { algorithm: 'none', subject: 'u', issuer: 'exo-identity' } as jwt.SignOptions)}`;
  assert.throws(() => verifyToken(none, SECRET), /expired/);
  assert.deepEqual(verifyToken(bearer(['researcher']), SECRET), { userId: 'u-1', roles: ['researcher'] });
});

test('health: live always; ready reports the database and every registered check, 503 when one is down', async () => {
  let dbUp = true;
  const health = new HealthController({
    query: async () => {
      if (!dbUp) throw new Error('down');
      return [[1]];
    },
  } as never);
  assert.deepEqual(health.live(), { status: 'ok' });
  assert.deepEqual(await health.ready(), { status: 'ok', database: 'ok' });
  readinessChecks.set('messageBroker', () => false);
  try {
    await assert.rejects(
      health.ready(),
      (e: any) => e.getStatus() === HttpStatus.SERVICE_UNAVAILABLE && e.getResponse().messageBroker === 'down',
    );
    readinessChecks.set('messageBroker', () => true);
    dbUp = false;
    await assert.rejects(health.ready(), (e: any) => e.getResponse().database === 'down');
  } finally {
    readinessChecks.delete('messageBroker');
  }
});

function fakeExchange(path: string, headers: Record<string, string> = {}) {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
  });
  const req = { path, originalUrl: path, method: 'GET', headers, baseUrl: '', route: { path } };
  return { req, res };
}

test('request logging: correlation ID in the context and the answer; one line per request except health', () => {
  const mw = requestLogging(new JsonLogger('test'));
  const given = '0f5b9a52-8c1e-4f6e-9d1a-3b2c4d5e6f70';
  const { req, res } = fakeExchange('/results', { 'x-correlation-id': given });
  let inside: string | undefined;
  const { lines } = captureLogs(() => {
    mw(req as never, res as never, () => {
      inside = currentCorrelationId();
    });
    res.statusCode = 503;
    res.emit('finish');
    const h = fakeExchange('/health/ready');
    mw(h.req as never, h.res as never, () => undefined);
    h.res.emit('finish');
  });
  assert.equal(inside, given);
  assert.equal(res.headers['x-correlation-id'], given);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'error');
  assert.equal(lines[0].status, 503);
});

test('logger: levels (debug hidden at the default level info), Nest logger methods and extra fields', () => {
  const log = new JsonLogger('svc');
  const { lines } = captureLogs(() => {
    log.log('started', 'Ctx');
    log.warn('careful');
    log.debug('detail');
    log.verbose('more');
    log.error('failed', 'stack-trace', 'Ctx');
    log.write('info', { structured: true }, { jobId: 'j-1' });
  });
  assert.deepEqual(
    lines.map((l) => l.level),
    ['info', 'warn', 'error', 'info'],
  );
  assert.equal(lines[0].context, 'Ctx');
  assert.equal(lines[2].trace, 'stack-trace');
  assert.equal(lines[3].jobId, 'j-1');
  assert.equal(lines[3].message, '{"structured":true}');
  assert.ok(lines.every((l) => l.service === 'svc' && typeof l.time === 'string'));
});

test('metrics: request duration by route template; the metrics server answers /metrics only', async () => {
  const mw = httpMetrics();
  const { req, res } = fakeExchange('/results/abc');
  (req as { route: { path: string } }).route.path = '/results/:id';
  mw(req as never, res as never, () => undefined);
  res.emit('finish');
  const h = fakeExchange('/health/live');
  mw(h.req as never, h.res as never, () => undefined);
  const text = await metrics.metrics();
  assert.match(text, /exo_http_request_duration_seconds_count\{method="GET",route="\/results\/:id",status="200"\} 1/);
  assert.equal(startMetricsServer(0), undefined);
  const server = startMetricsServer(39461)!;
  try {
    await new Promise((r) => server.once('listening', r));
    assert.equal((await fetch('http://127.0.0.1:39461/metrics')).status, 200);
    assert.equal((await fetch('http://127.0.0.1:39461/other')).status, 404);
  } finally {
    server.close();
  }
});
