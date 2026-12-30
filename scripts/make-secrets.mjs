#!/usr/bin/env node
// Creates the secret files that docker-compose.prod.yml mounts as Docker secrets: ./secrets/<name>, one random value
// per file. The values are never printed. Existing files are kept unless --force is given.
//
//   node scripts/make-secrets.mjs            create the missing files
//   node scripts/make-secrets.mjs --force    replace all of them (the database must then be created again)
//
// Values are 48 hexadecimal characters (24 random bytes): letters and digits only, so they are safe inside the
// connection URLs the services build from them (services/common/src/secrets.ts).
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECRET_NAMES = [
  'postgres_superuser_password', 'exo_admin_password', 'identity_app_password', 'catalog_app_password',
  'retrieval_app_password', 'registry_app_password', 'readonly_password', 'jwt_secret', 'internal_token',
  'rabbitmq_password', 'redis_password', 'grafana_admin_password', 'analytics_anon_salt',
];

/**
 * Secrets that come from outside and cannot be generated: the Gemini API key of the AI assistant (Google AI Studio). An empty
 * placeholder file is created so that Compose can start; the assistant then runs without a language model and says so. The owner
 * puts the real key into the file; it is never replaced, not even with --force, and never printed.
 */
export const EXTERNAL_SECRET_NAMES = ['gemini_api_key'];

export function makeSecrets(dir, { force = false, names = SECRET_NAMES } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Restrict host directory traversal to the operator (and root / Docker daemon) so 0644 files needed by
  // heterogeneous container UIDs cannot be read by other local accounts on a shared Linux/macOS host.
  try { chmodSync(dir, 0o700); } catch { /* not supported on Windows: NTFS ACLs govern access */ }
  const created = [];
  const kept = [];
  for (const name of EXTERNAL_SECRET_NAMES) {
    const path = join(dir, name);
    if (existsSync(path)) { kept.push(name); continue; }
    writeFileSync(path, '', { mode: 0o644 });
    try { chmodSync(path, 0o644); } catch { /* not supported on Windows: harmless */ }
    created.push(name);
  }
  for (const name of names) {
    const path = join(dir, name);
    if (existsSync(path) && !force) { kept.push(name); continue; }
    writeFileSync(path, `${randomBytes(24).toString('hex')}\n`, { mode: 0o644 });
    try { chmodSync(path, 0o644); } catch { /* not supported on Windows: harmless */ }
    created.push(name);
  }
  return { created, kept };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const { created, kept } = makeSecrets(join(root, 'secrets'), { force: process.argv.includes('--force') });
  console.log(`secrets/: ${created.length} created, ${kept.length} kept (values are not shown; the folder is in .gitignore)`);
}
