import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  RunningService,
  SKIP,
  USERS,
  call,
  startInProcess,
  tokenFor,
  useServiceEnv,
} from '@exo/common/dist/testing/integration';

/** Integration: the identity service with its real database role (see common/src/testing/integration.ts). */
describe('identity service (integration)', { skip: SKIP }, () => {
  let svc: RunningService;
  const email = `int.${randomUUID().slice(0, 8)}@Example.org`;

  before(async () => {
    useServiceEnv('identity');
    delete process.env.SMTP_HOST; // no mail server: the reset request must say so (503) instead of pretending
    const { AppModule } = await import('./app.module');
    svc = await startInProcess(AppModule, 'identity');
  });
  after(() => svc?.close());

  test('register → sign in → who am I; the same e-mail in another case is a conflict', async () => {
    const reg = await call(`${svc.url}/auth/register`, {
      body: { email, fullName: '  Int Test ', password: 'Correct-horse-7' },
    });
    assert.equal(reg.status, 201);
    assert.deepEqual(reg.body.roles, ['researcher']);
    assert.equal(reg.body.fullName, 'Int Test');
    assert.equal(
      (
        await call(`${svc.url}/auth/register`, {
          body: { email: email.toUpperCase(), fullName: 'X', password: 'Correct-horse-7' },
        })
      ).status,
      409,
    );
    const login = await call(`${svc.url}/auth/login`, {
      body: { email: email.toLowerCase(), password: 'Correct-horse-7' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.expiresIn, 3600);
    const me = await call(`${svc.url}/users/me`, { token: login.body.accessToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.email, email);
  });

  test('wrong password and unknown e-mail get the same 401; invalid input gets 400 with the reason', async () => {
    const wrong = await call(`${svc.url}/auth/login`, { body: { email, password: 'Wrong-horse-7' } });
    const unknown = await call(`${svc.url}/auth/login`, {
      body: { email: 'nobody@example.org', password: 'Wrong-horse-7' },
    });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.body.message, wrong.body.message);
    const weak = await call(`${svc.url}/auth/register`, {
      body: { email: 'weak@example.org', fullName: 'W', password: 'short' },
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error, 'BAD_REQUEST');
    const extra = await call(`${svc.url}/auth/login`, { body: { email, password: 'x', admin: true } });
    assert.equal(extra.status, 400, 'unknown fields are refused (whitelist)');
  });

  test('who am I needs a valid token; a deleted or unknown account is 401', async () => {
    assert.equal((await call(`${svc.url}/users/me`)).status, 401);
    assert.equal(
      (await call(`${svc.url}/users/me`, { token: tokenFor({ id: randomUUID(), roles: ['researcher'] }) })).status,
      401,
    );
    const tom = await call(`${svc.url}/users/me`, { token: tokenFor(USERS.tom) });
    assert.equal(tom.body.fullName, 'Tom Novak');
  });

  test('password reset without a mail server answers 503; an invalid reset token answers 400', async () => {
    assert.equal((await call(`${svc.url}/auth/password-reset`, { body: { email } })).status, 503);
    const bad = await call(`${svc.url}/auth/password-reset/confirm`, {
      body: { token: 'x'.repeat(43), password: 'Correct-horse-8' },
    });
    assert.equal(bad.status, 400);
  });

  test('a user deletes the account: sign-in stops, the e-mail is free again (BA 2.8)', async () => {
    const own = `delete-${randomUUID()}@example.org`;
    const password = 'Correct-horse-7';
    await call(`${svc.url}/auth/register`, { body: { email: own, fullName: 'Del Me', password } });
    const { accessToken: token } = (await call(`${svc.url}/auth/login`, { body: { email: own, password } })).body;
    assert.equal((await call(`${svc.url}/users/me/delete`, { body: { password } })).status, 401, 'needs a token');
    const wrong = await call(`${svc.url}/users/me/delete`, { token, body: { password: 'Wrong-horse-7' } });
    assert.equal(wrong.status, 403);
    const done = await call(`${svc.url}/users/me/delete`, { token, body: { password } });
    assert.equal(done.status, 200);
    assert.equal((await call(`${svc.url}/users/me`, { token })).status, 401);
    assert.equal((await call(`${svc.url}/auth/login`, { body: { email: own, password } })).status, 401);
    const again = await call(`${svc.url}/auth/register`, { body: { email: own, fullName: 'New', password } });
    assert.equal(again.status, 201);
  });

  test('health and the generated OpenAPI description', async () => {
    assert.equal((await call(`${svc.url}/health/live`)).status, 200);
    assert.equal((await call(`${svc.url}/health/ready`)).status, 200);
    const spec = await call(`${svc.url}/openapi.json`);
    assert.ok(spec.body.paths['/auth/login']);
  });
});
