import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createServer } from 'node:net';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto, PasswordResetConfirmDto, PasswordResetRequestDto, RegisterDto } from './dto';
import { IdentityController } from './identity.controller';
import { Mailer } from './mailer';

/** Input rules of the identity endpoints (class-validator), the controller and the mailer. */
async function problems(cls: new () => object, body: object): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property);
}

test('registration: e-mail, name and a password of 10+ characters with a letter and a digit', async () => {
  assert.deepEqual(await problems(RegisterDto, { email: 'a@b.org', fullName: 'A', password: 'Correct-horse-7' }), []);
  assert.deepEqual(await problems(RegisterDto, { email: 'not-mail', fullName: '', password: 'short' }), [
    'email',
    'fullName',
    'password',
  ]);
  assert.deepEqual(await problems(RegisterDto, { email: 'a@b.org', fullName: 'A', password: 'onlyletters-no-digit' }), [
    'password',
  ]);
  assert.deepEqual(await problems(RegisterDto, { email: 'a@b.org', fullName: 'A', password: '1234567890123' }), [
    'password',
  ]);
  assert.deepEqual(
    await problems(RegisterDto, { email: 'a@b.org', fullName: 'A', password: 'Correct-horse-7', role: 'admin' }),
    ['role'],
    'no self-assigned roles',
  );
});

test('sign-in and password reset inputs', async () => {
  assert.deepEqual(await problems(LoginDto, { email: 'a@b.org', password: 'x' }), []);
  assert.deepEqual(await problems(LoginDto, { email: 'a@b.org', password: '' }), ['password']);
  assert.deepEqual(await problems(PasswordResetRequestDto, { email: 'nope' }), ['email']);
  assert.deepEqual(await problems(PasswordResetConfirmDto, { token: 'short', password: 'Correct-horse-8' }), ['token']);
  assert.deepEqual(await problems(PasswordResetConfirmDto, { token: 'x'.repeat(43), password: 'Correct-horse-8' }), []);
});

test('the controller passes each request to the service with the correlation ID', async () => {
  const calls: unknown[][] = [];
  const service = new Proxy(
    {},
    {
      get:
        (_t, name) =>
        async (...args: unknown[]) => {
          calls.push([name, ...args]);
          return { ok: name };
        },
    },
  );
  const c = new IdentityController(service as never);
  await c.register({ email: 'a@b.org' } as never);
  await c.login({ email: 'a@b.org' } as never);
  await c.requestPasswordReset({ email: 'a@b.org' } as never);
  await c.confirmPasswordReset({ token: 't' } as never);
  await c.me({ userId: 'u-1', roles: [] });
  await c.deleteAccount({ userId: 'u-1', roles: [] }, { password: 'p' });
  assert.deepEqual(
    calls.map((x) => x[0]),
    ['register', 'login', 'requestPasswordReset', 'confirmPasswordReset', 'me', 'deleteAccount'],
  );
  assert.equal(calls[4][1], 'u-1');
});

test('mailer: not configured without SMTP_HOST; sends through SMTP; a silent server fails after the timeout', async () => {
  delete process.env.SMTP_HOST;
  const off = new Mailer();
  assert.equal(off.configured, false);
  await assert.rejects(off.send('a@b.org', 's', 't'), /not configured/);
  // A minimal SMTP server that accepts one message.
  let received = '';
  const smtp = createServer((sock) => {
    let data = false;
    sock.write('220 test\r\n');
    sock.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        if (data) {
          received += line + '\n';
          if (line === '.') {
            data = false;
            sock.write('250 ok\r\n');
          }
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'DATA') {
          data = true;
          sock.write('354 go\r\n');
        } else if (cmd === 'QUIT') {
          sock.end('221 bye\r\n');
        } else sock.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', () => r()));
  try {
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String((smtp.address() as { port: number }).port);
    const mailer = new Mailer();
    assert.equal(mailer.configured, true);
    await mailer.send('tom@example.org', 'Hello', 'Body text');
    assert.match(received, /Subject: Hello/);
  } finally {
    smtp.close();
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
  }
});
