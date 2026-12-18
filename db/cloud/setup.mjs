#!/usr/bin/env node
// Database setup for a MANAGED PostgreSQL server (Azure Database for PostgreSQL – Flexible Server), where the
// administrator is not a superuser and there is no `docker-entrypoint-initdb.d`. It does for the cloud what
// db/bootstrap/00-roles.sh does for the Docker image, and it runs as a Container Apps job from the migration image
// (the image has Node.js and the `pg` package, no psql).
//
//   node cloud/setup.mjs init                       roles + ownership of the database (run as the server administrator)
//   node cloud/setup.mjs seed [--force]             wavelength grid, parameters, dataset and trained model version
//                                                   (run as exo_admin, after the migrations; empties the data tables)
//   node cloud/setup.mjs promote --email <e-mail> --role curator|admin
//                                                   gives an existing account one more role (run as exo_admin). E-mail and role
//                                                   may also be PROMOTE_EMAIL / PROMOTE_ROLE: the cloud job gets them from
//                                                   `az containerapp job update --set-env-vars`
//
// Connection: the libpq variables PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSLMODE. A secret may come from a
// file instead: NAME_FILE (a path) fills NAME, the convention of the whole platform (services/common/src/secrets.ts).
// `init` also needs the passwords of the six login roles (EXO_ADMIN_PASSWORD, IDENTITY_APP_PASSWORD, ...).
// Nothing here prints a password.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const SEED_FILE = new URL('../seeds/01_abc_surrogate.sql', import.meta.url);

/** The login roles and the group role each one joins (db/bootstrap/00-roles.sh has the same list). */
export const LOGIN_ROLES = [
  { role: 'exo_admin', secret: 'EXO_ADMIN_PASSWORD', group: null },
  { role: 'identity_app', secret: 'IDENTITY_APP_PASSWORD', group: 'identity_rw' },
  { role: 'catalog_app', secret: 'CATALOG_APP_PASSWORD', group: 'catalog_rw' },
  { role: 'retrieval_app', secret: 'RETRIEVAL_APP_PASSWORD', group: 'retrieval_rw' },
  { role: 'registry_app', secret: 'REGISTRY_APP_PASSWORD', group: 'registry_rw' },
  { role: 'exo_readonly', secret: 'READONLY_PASSWORD', group: 'app_read' },
];
export const GROUP_ROLES = ['app_read', 'identity_rw', 'catalog_rw', 'retrieval_rw', 'registry_rw'];

/** The secrets that may come from a file (NAME_FILE fills NAME). Other *_FILE variables are not ours (e.g. PIP_CONFIG_FILE). */
export const SECRET_NAMES = ['PGPASSWORD', ...LOGIN_ROLES.map((r) => r.secret)];

/** NAME_FILE fills NAME for the names in SECRET_NAMES. Returns the names that were filled. */
export function loadSecretFiles(env = process.env, read = (p) => readFileSync(p, 'utf8')) {
  const filled = [];
  for (const target of SECRET_NAMES) {
    const path = env[`${target}_FILE`];
    if (!path) continue;
    if (env[target]) throw new Error(`${target} and ${target}_FILE are both set; set only one of them`);
    env[target] = read(path).replace(/\r?\n$/, '');
    filled.push(target);
  }
  return filled;
}

/** The seed without its demo accounts: they carry a password hash that is public in the repository. */
export function seedWithoutDemoAccounts(sql) {
  const start = sql.indexOf('-- Ensure default researcher, curator and admin accounts');
  const end = sql.indexOf('-- Dataset: ABC');
  if (start < 0 || end < start) {
    throw new Error('db/seeds/01_abc_surrogate.sql changed: the demo-account block was not found; update db/cloud/setup.mjs');
  }
  return sql.slice(0, start) + sql.slice(end);
}

async function connect() {
  const client = new pg.Client({ connectionTimeoutMillis: 15000, statement_timeout: 120000 });
  await client.connect();
  return client;
}

export async function init(client, env = process.env) {
  const passwords = {};
  for (const { secret } of LOGIN_ROLES) {
    if (!env[secret]) throw new Error(`${secret} (or ${secret}_FILE) is not set`);
    passwords[secret] = env[secret];
  }
  const database = (await client.query('SELECT current_database() AS d')).rows[0].d;
  const me = (await client.query('SELECT current_user AS u')).rows[0].u;
  const q = (s) => client.escapeIdentifier(s);
  const lit = (s) => client.escapeLiteral(s);
  const roleExists = async (name) => (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name])).rowCount > 0;

  await client.query('BEGIN');
  try {
    for (const group of GROUP_ROLES) {
      if (!(await roleExists(group))) await client.query(`CREATE ROLE ${q(group)} NOLOGIN`);
    }
    const created = [];
    const rotated = [];
    for (const { role, secret, group } of LOGIN_ROLES) {
      const attrs = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE';
      if (await roleExists(role)) {
        await client.query(`ALTER ROLE ${q(role)} PASSWORD ${lit(passwords[secret])}`);
        rotated.push(role);
      } else {
        await client.query(`CREATE ROLE ${q(role)} ${attrs} PASSWORD ${lit(passwords[secret])}${group ? ` IN ROLE ${q(group)}` : ''}`);
        created.push(role);
      }
    }
    // The database belongs to exo_admin (a role that is not a superuser). Done once: the server administrator
    // is no longer the owner afterwards, so a second run skips these statements.
    const owner = (await client.query('SELECT pg_get_userbyid(datdba) AS o FROM pg_database WHERE datname = current_database()')).rows[0].o;
    if (owner !== 'exo_admin') {
      await client.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
      await client.query(`GRANT exo_admin TO ${q(me)} WITH SET TRUE`);
      await client.query(`ALTER DATABASE ${q(database)} OWNER TO exo_admin`);
    }
    // The migrations keep their own table (public.schema_migrations), so exo_admin needs USAGE and CREATE on the schema public.
    // On plain PostgreSQL >= 15 the schema belongs to pg_database_owner, i.e. to exo_admin once it owns the database. On Azure
    // Database for PostgreSQL the schema public belongs to azure_pg_admin in every version (Microsoft Learn, "Access management"),
    // so the owner of the database gets nothing on it; the server administrator is a member of azure_pg_admin and grants it.
    const pub = (
      await client.query(
        `SELECT has_schema_privilege('exo_admin', 'public', 'USAGE') AND has_schema_privilege('exo_admin', 'public', 'CREATE') AS ok`,
      )
    ).rows[0].ok;
    if (!pub) await client.query('GRANT USAGE, CREATE ON SCHEMA public TO exo_admin');
    await client.query(`REVOKE ALL ON DATABASE ${q(database)} FROM PUBLIC`);
    await client.query(
      `GRANT CONNECT ON DATABASE ${q(database)} TO exo_admin, identity_app, catalog_app, retrieval_app, registry_app, exo_readonly`,
    );
    await client.query('COMMIT');
    return { database, created, rotated, previousOwner: owner, publicGranted: !pub };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

export async function seed(client, { force = false, sql } = {}) {
  const used = (
    await client.query(
      `SELECT (SELECT count(*) FROM retrieval.jobs) + (SELECT count(*) FROM registry.results) + (SELECT count(*) FROM retrieval.spectra) AS n`,
    )
  ).rows[0].n;
  if (Number(used) > 0 && !force) {
    throw new Error(`the database already holds ${used} spectra, jobs or results and the seed would delete them; run again with --force to confirm`);
  }
  const text = seedWithoutDemoAccounts(sql ?? readFileSync(SEED_FILE, 'utf8'));
  await client.query(text);
  const counts = (
    await client.query(
      `SELECT (SELECT count(*) FROM catalog.parameters) AS parameters, (SELECT count(*) FROM catalog.model_versions) AS model_versions,
              (SELECT count(*) FROM retrieval.grid_bins) AS grid_bins, (SELECT count(*) FROM identity.users) AS users`,
    )
  ).rows[0];
  return counts;
}

export async function promote(client, email, role) {
  if (!email || !['curator', 'admin'].includes(role)) throw new Error('usage: promote --email <e-mail> --role curator|admin');
  const r = await client.query(
    `INSERT INTO identity.user_roles (user_id, role_id, granted_by)
     SELECT u.user_id, r.role_id, NULL FROM identity.users u, identity.roles r
      WHERE lower(u.email) = lower($1) AND r.code = $2 AND u.is_active AND u.anonymized_at IS NULL
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [email, role],
  );
  if (r.rowCount === 1) return 'granted';
  const known = await client.query('SELECT 1 FROM identity.users WHERE lower(email) = lower($1)', [email]);
  if (known.rowCount === 0) throw new Error('no account with that e-mail address (register it in the web interface first)');
  return 'already-had-role-or-account-inactive';
}

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv) {
  const [command, ...args] = argv;
  loadSecretFiles();
  const client = await connect();
  try {
    if (command === 'init') {
      const r = await init(client);
      console.log(`init: database ${r.database}; created roles: ${r.created.join(', ') || 'none'}; passwords set again for: ${r.rotated.join(', ') || 'none'}; owner before: ${r.previousOwner}; schema public granted to exo_admin: ${r.publicGranted ? 'yes' : 'not needed'}`);
    } else if (command === 'seed') {
      const r = await seed(client, { force: args.includes('--force') });
      console.log(`seed: ${r.parameters} parameters, ${r.model_versions} model version(s), ${r.grid_bins} grid bins; ${r.users} user account(s) in the database (the seed adds none)`);
    } else if (command === 'promote') {
      console.log(`promote: ${await promote(client, option(args, '--email') ?? process.env.PROMOTE_EMAIL, option(args, '--role') ?? process.env.PROMOTE_ROLE)}`);
    } else {
      console.error('usage: node cloud/setup.mjs init | seed [--force] | promote --email <e-mail> --role curator|admin');
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`setup failed: ${e.message}`);
    process.exit(1);
  });
}
