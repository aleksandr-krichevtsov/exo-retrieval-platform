import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import * as argon2 from 'argon2';
import * as jwt from 'jsonwebtoken';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HttpException } from '@nestjs/common';
import { RegisterDto } from './dto';
import { IdentityRepository } from './identity.repository';
import { IdentityService } from './identity.service';

process.env.JWT_SECRET = 'unit-test-secret-not-used-anywhere-else-0123456789';

/** A user as the repository returns it (password hash selected for sign-in). */
async function user(over: Partial<{ isActive: boolean; password: string }> = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'tom.novak@example.org',
    fullName: 'Tom Novak',
    passwordHash: await argon2.hash(over.password ?? 'Correct-horse-7', { type: argon2.argon2id }),
    isActive: over.isActive ?? true,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    roles: [{ id: 1, code: 'researcher', description: '' }],
  };
}

/** IdentityService with fake repository, database and mailer; `sql` records every query. */
function service(
  opts: {
    found?: unknown;
    dbRows?: (sql: string) => unknown[];
    mailer?: { configured: boolean; send: () => Promise<void> };
  } = {},
) {
  const sql: string[] = [];
  const users = {
    createQueryBuilder: () => {
      const qb = { addSelect: () => qb, leftJoinAndSelect: () => qb, where: () => qb, getOne: async () => opts.found };
      return qb;
    },
  };
  const db = {
    query: async (q: string) => {
      sql.push(q);
      return opts.dbRows?.(q) ?? [];
    },
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        query: async (q: string) => {
          sql.push(q);
          return opts.dbRows?.(q) ?? [];
        },
      }),
  };
  const mailer = opts.mailer ?? { configured: true, send: async () => undefined };
  return { svc: new IdentityService(new IdentityRepository(users as never, db as never), mailer as never), sql };
}

const status = (e: unknown) => (e instanceof HttpException ? e.getStatus() : undefined);

test('sign-in with the right password returns a one-hour HS256 token with the user ID and roles', async () => {
  const { svc, sql } = service({ found: await user() });
  const t = await svc.login(
    { email: 'Tom.Novak@Example.org', password: 'Correct-horse-7' },
    '11111111-2222-4333-8444-555555555555',
  );
  assert.equal(t.expiresIn, 3600);
  const claims = jwt.verify(t.accessToken, process.env.JWT_SECRET!, {
    algorithms: ['HS256'],
    issuer: 'exo-identity',
  }) as jwt.JwtPayload;
  assert.equal(claims.sub, '00000000-0000-4000-8000-000000000001');
  assert.deepEqual(claims.roles, ['researcher']);
  assert.equal((claims.exp ?? 0) - (claims.iat ?? 0), 3600);
  assert.ok(
    sql.some((q) => q.includes('identity.action_log')),
    'the sign-in is logged',
  );
});

test('a wrong password, an unknown e-mail and a deactivated account all give the same 401 message', async () => {
  const messages: string[] = [];
  for (const found of [await user(), undefined, await user({ isActive: false })]) {
    const { svc } = service({ found });
    const password = found ? (found.isActive ? 'Wrong-password-1' : 'Correct-horse-7') : 'Correct-horse-7';
    await assert.rejects(svc.login({ email: 'tom.novak@example.org', password }), (e) => {
      assert.equal(status(e), 401);
      messages.push((e as Error).message);
      return true;
    });
  }
  assert.deepEqual(new Set(messages), new Set(['E-mail or password is not correct']));
});

test('password reset for an unknown e-mail answers the same text and sends nothing', async () => {
  let sent = 0;
  const { svc: known } = service({
    dbRows: (q) =>
      q.includes('FROM identity.users') ? [{ user_id: 'u1', email: 'tom@example.org', full_name: 'Tom' }] : [],
    mailer: {
      configured: true,
      send: async () => {
        sent += 1;
      },
    },
  });
  const { svc: unknown } = service({
    mailer: {
      configured: true,
      send: async () => {
        sent += 1;
      },
    },
  });
  const a = await known.requestPasswordReset({ email: 'tom@example.org' });
  const b = await unknown.requestPasswordReset({ email: 'nobody@example.org' });
  assert.equal(a.message, b.message);
  assert.equal(sent, 1);
});

test('when the mail server fails, the reset token is removed again and the answer is 503', async () => {
  const { svc, sql } = service({
    dbRows: (q) =>
      q.includes('FROM identity.users') ? [{ user_id: 'u1', email: 'tom@example.org', full_name: 'Tom' }] : [],
    mailer: {
      configured: true,
      send: async () => {
        throw new Error('connection timeout');
      },
    },
  });
  await assert.rejects(svc.requestPasswordReset({ email: 'tom@example.org' }), (e) => status(e) === 503);
  assert.ok(
    sql.some((q) => q.startsWith('DELETE FROM identity.password_reset_tokens')),
    'token deleted',
  );
});

test('without a mail server the reset is refused with 503 before anything is stored', async () => {
  const { svc, sql } = service({ mailer: { configured: false, send: async () => undefined } });
  await assert.rejects(svc.requestPasswordReset({ email: 'tom@example.org' }), (e) => status(e) === 503);
  assert.equal(sql.length, 0);
});

test('registration rules: a valid e-mail, a name and a password of 10+ characters with a letter and a digit', async () => {
  const errors = async (body: object) => (await validate(plainToInstance(RegisterDto, body))).map((e) => e.property);
  assert.deepEqual(await errors({ email: 'a@example.org', fullName: 'A', password: 'Correct-horse-7' }), []);
  assert.deepEqual(await errors({ email: 'not-an-email', fullName: 'A', password: 'Correct-horse-7' }), ['email']);
  assert.deepEqual(await errors({ email: 'a@example.org', fullName: '', password: 'Correct-horse-7' }), ['fullName']);
  assert.deepEqual(await errors({ email: 'a@example.org', fullName: 'A', password: 'short1' }), ['password']);
  assert.deepEqual(await errors({ email: 'a@example.org', fullName: 'A', password: 'only-letters-here' }), [
    'password',
  ]);
});
