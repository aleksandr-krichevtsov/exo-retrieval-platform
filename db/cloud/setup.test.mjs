// Unit tests of db/cloud/setup.mjs (no database): node --test cloud/
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadSecretFiles, seedWithoutDemoAccounts, LOGIN_ROLES, GROUP_ROLES } from './setup.mjs';

const seed = readFileSync(new URL('../seeds/01_abc_surrogate.sql', import.meta.url), 'utf8');

test('the seed without demo accounts keeps the model, parameters and grid and drops the three accounts', () => {
  const cut = seedWithoutDemoAccounts(seed);
  assert.ok(!cut.includes('identity.users'), 'no statement touches identity.users any more');
  assert.ok(!cut.includes('$argon2id$'), 'the public demo password hash is gone');
  assert.ok(cut.includes('INSERT INTO catalog.model_versions') && cut.includes('INSERT INTO catalog.parameters'));
  assert.ok(cut.trimEnd().endsWith('COMMIT;'));
  assert.ok(seed.length - cut.length > 500, 'something was removed');
});

test('a seed without the marker comments is refused instead of being loaded with its accounts', () => {
  assert.throws(() => seedWithoutDemoAccounts(seed.replace('-- Dataset: ABC', '-- Dataset')), /changed/);
  assert.throws(() => seedWithoutDemoAccounts('SELECT 1;'), /changed/);
});

test('NAME_FILE fills NAME only for the platform secrets; other *_FILE variables are left alone', () => {
  const env = { EXO_ADMIN_PASSWORD_FILE: '/run/x', PIP_CONFIG_FILE: '/does/not/exist', PGPASSWORD_FILE: '/run/y' };
  const filled = loadSecretFiles(env, (p) => (p === '/run/x' ? 'admin-pw\n' : 'pg-pw'));
  assert.deepEqual(filled.sort(), ['EXO_ADMIN_PASSWORD', 'PGPASSWORD']);
  assert.equal(env.EXO_ADMIN_PASSWORD, 'admin-pw');
  assert.equal(env.PGPASSWORD, 'pg-pw');
});

test('NAME and NAME_FILE together are an error', () => {
  assert.throws(() => loadSecretFiles({ PGPASSWORD: 'a', PGPASSWORD_FILE: '/x' }, () => 'b'), /both set/);
});

test('the list of roles matches db/bootstrap/00-roles.sh', () => {
  const sh = readFileSync(new URL('../bootstrap/00-roles.sh', import.meta.url), 'utf8');
  for (const { role, group } of LOGIN_ROLES) {
    assert.match(sh, new RegExp(`CREATE ROLE ${role} +LOGIN`), role);
    if (group) assert.match(sh, new RegExp(`CREATE ROLE ${role}[^\\n]*IN ROLE ${group}`), `${role} in ${group}`);
  }
  for (const g of GROUP_ROLES) assert.match(sh, new RegExp(`CREATE ROLE ${g} NOLOGIN`), g);
});
