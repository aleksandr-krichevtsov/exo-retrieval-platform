// Measures the parameters that the platform's password hashing really uses (the Node package `argon2` with the options
// of services/identity/src/identity.service.ts). Run from the services directory so that `argon2` resolves:
//   cd services && node ../integrity/scripts/argon2-params.mjs > ../docs/cryptography/evidence/argon2-params.json
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/');
const argon2 = require('argon2');
const pkg = require('argon2/package.json');
const t0 = performance.now();
const hash = await argon2.hash('correct horse battery staple', { type: argon2.argon2id });
const hashMs = performance.now() - t0;
const times = [];
for (let i = 0; i < 5; i++) { const s = performance.now(); await argon2.verify(hash, 'correct horse battery staple'); times.push(performance.now() - s); }
times.sort((a, b) => a - b);
const [, , v, params, salt, tag] = hash.split('$');
console.log(JSON.stringify({
  prefix: `$argon2id$${v}$${params}`, saltAndHashLengthChars: [salt.length, tag.length],
  hashMs: Math.round(hashMs * 10) / 10, verifyMedianMs: Math.round(times[2] * 10) / 10, argon2Version: pkg.version, node: process.version,
  note: 'Parameters are the library defaults (no explicit options besides the type). Salt 22 base64 characters = 16 bytes, tag 43 = 32 bytes.',
}, null, 2));
