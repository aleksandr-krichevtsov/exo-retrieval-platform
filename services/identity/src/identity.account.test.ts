import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import * as argon2 from 'argon2';
import { HttpException } from '@nestjs/common';
import { IdentityRepository } from './identity.repository';
import { IdentityService } from './identity.service';

/*
 * Registration, "who am I" and the second step of the password reset, with the real repository over a small database
 * stand-in that keeps the accounts and tokens and takes back everything a failed transaction wrote.
 * The same statements run against PostgreSQL in identity.int.test.ts.
 */

const CID = '11111111-2222-4333-8444-555555555555';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

interface Account {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
  isActive: boolean;
  roleIds: number[];
}
interface State {
  accounts: Account[];
  tokens: { userId: string; hash: string; used: boolean }[];
  log: { userId: string; action: number; correlationId: string | null }[];
}

function setup(state: Partial<State> = {}, failOn?: RegExp) {
  let s: State = { accounts: [], tokens: [], log: [], ...state };
  const query = async (sql: string, a: string[]): Promise<unknown[]> => {
    if (failOn?.test(sql)) throw new Error('connection terminated');
    const account = (id: string) => s.accounts.find((u) => u.id === id)!;
    if (sql.startsWith('SELECT 1 FROM identity.users')) {
      assert.match(sql, /lower\(email\) = lower\(\$1\)/, 'the comparison of e-mails ignores the case');
      return s.accounts.filter((u) => u.email.toLowerCase() === a[0].toLowerCase());
    }
    if (sql.startsWith('INSERT INTO identity.users')) {
      const id = `user-${s.accounts.length + 1}`;
      s.accounts.push({ id, email: a[0], fullName: a[1], passwordHash: a[2], isActive: true, roleIds: [] });
      return [{ user_id: id }];
    }
    if (sql.startsWith('INSERT INTO identity.user_roles')) account(a[0]).roleIds.push(Number(a[1]));
    else if (sql.includes('FROM identity.password_reset_tokens t JOIN')) {
      assert.match(sql, /used_at IS NULL AND t\.expires_at > now\(\) AND u\.is_active FOR UPDATE/);
      return s.tokens.filter((t) => t.hash === a[0] && !t.used).map((t) => ({ user_id: t.userId }));
    } else if (sql.startsWith('UPDATE identity.users')) account(a[0]).passwordHash = a[1];
    else if (sql.startsWith('UPDATE identity.password_reset_tokens'))
      s.tokens.filter((t) => t.userId === a[0]).forEach((t) => (t.used = true));
    else if (sql.startsWith('INSERT INTO identity.action_log'))
      s.log.push({ userId: a[0], action: Number(a[1]), correlationId: a[2] });
    else assert.fail(`unexpected statement: ${sql}`);
    return [];
  };
  const db = {
    query,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const before = structuredClone(s);
      try {
        return await fn({ query });
      } catch (e) {
        s = before;
        throw e;
      }
    },
  };
  const users = {
    findOne: async ({ where }: { where: { id: string; isActive: boolean } }) => {
      const u = s.accounts.find((x) => x.id === where.id && x.isActive === where.isActive);
      const code: Record<number, string> = { 1: 'researcher', 2: 'curator' };
      return u
        ? { ...u, createdAt: new Date('2026-11-01T00:00:00Z'), roles: u.roleIds.map((r) => ({ code: code[r] })) }
        : null;
    },
  };
  const repo = new IdentityRepository(users as never, db as never);
  return { svc: new IdentityService(repo, { configured: false } as never), state: () => s };
}

const status = (expected: number) => (e: unknown) => e instanceof HttpException && e.getStatus() === expected;
const account = (over: Partial<Account> = {}): Account => ({
  id: 'u1',
  email: 'tom@example.org',
  fullName: 'Tom',
  passwordHash: 'old-hash',
  isActive: true,
  roleIds: [1],
  ...over,
});

test('registration stores an Argon2id hash, trims the name and grants only the researcher role', async () => {
  const { svc, state } = setup();
  const dto = await svc.register({ email: 'New@Example.org', fullName: '  Ana Lis ', password: 'Correct-horse-7' });
  assert.deepEqual(dto.roles, ['researcher']);
  assert.equal(dto.fullName, 'Ana Lis');
  assert.equal('passwordHash' in dto, false, 'the hash is never part of an answer');
  const [stored] = state().accounts;
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  assert.equal(await argon2.verify(stored.passwordHash, 'Correct-horse-7'), true);
});

test('the same e-mail in another case is a conflict and creates nothing', async () => {
  const { svc, state } = setup({ accounts: [account()] });
  await assert.rejects(
    svc.register({ email: 'TOM@example.org', fullName: 'X', password: 'Correct-horse-7' }),
    status(409),
  );
  assert.equal(state().accounts.length, 1);
});

test('when the role cannot be granted, no account without a role is left behind', async () => {
  const { svc, state } = setup({}, /identity\.user_roles/);
  await assert.rejects(
    svc.register({ email: 'a@example.org', fullName: 'A', password: 'Correct-horse-7' }),
    /connection terminated/,
  );
  assert.equal(state().accounts.length, 0);
});

test('"who am I" with a valid token of a deactivated or deleted account is 401', async () => {
  const { svc } = setup({ accounts: [account(), account({ id: 'u2', isActive: false })] });
  assert.equal((await svc.me('u1')).email, 'tom@example.org');
  await assert.rejects(svc.me('u2'), status(401));
  await assert.rejects(svc.me('nobody'), status(401));
});

test('a reset link sets the new password once, uses up every open link of the account and is logged', async () => {
  const { svc, state } = setup({
    accounts: [account()],
    tokens: [
      { userId: 'u1', hash: sha256('first'), used: false },
      { userId: 'u1', hash: sha256('second'), used: false },
    ],
  });
  await svc.confirmPasswordReset({ token: 'second', password: 'New-password-8' }, CID);
  const hash = state().accounts[0].passwordHash;
  assert.equal(await argon2.verify(hash, 'New-password-8'), true);
  assert.deepEqual(state().log, [{ userId: 'u1', action: 8, correlationId: CID }]);
  for (const token of ['second', 'first', 'never-issued'])
    await assert.rejects(svc.confirmPasswordReset({ token, password: 'Another-pass-9' }), status(400));
  assert.equal(state().accounts[0].passwordHash, hash, 'the password is unchanged after the refused attempts');
});
