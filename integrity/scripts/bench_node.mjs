// Ed25519 sign / verify latency and SHA-256 throughput in Node (the language of the verifier and of the platform services).
// Usage: node bench_node.mjs [iterations]
import { generateKeyPairSync, sign, verify, createHash, randomBytes } from 'node:crypto';
const n = Number(process.argv[2] ?? 2000);
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const msg = randomBytes(1024);
const sig = sign(null, msg, privateKey);
function bench(fn) {
  for (let i = 0; i < 100; i++) fn();  // warm-up
  const t = [];
  for (let i = 0; i < n; i++) { const s = process.hrtime.bigint(); fn(); t.push(Number(process.hrtime.bigint() - s) / 1e3); }
  t.sort((a, b) => a - b);
  return { n, medianUs: +t[t.length >> 1].toFixed(2), p95Us: +t[Math.floor(0.95 * (t.length - 1))].toFixed(2), minUs: +t[0].toFixed(2) };
}
const big = randomBytes(16 * 1024 * 1024);
const reps = [];
for (let i = 0; i < 5; i++) { const s = process.hrtime.bigint(); createHash('sha256').update(big).digest(); reps.push(Number(process.hrtime.bigint() - s) / 1e9); }
reps.sort((a, b) => a - b);
console.log(JSON.stringify({
  node: process.version,
  ed25519Sign1KiB: bench(() => sign(null, msg, privateKey)),
  ed25519Verify1KiB: bench(() => verify(null, msg, publicKey, sig)),
  sha256_16MiB_MBps: +(16 * 1.048576 / reps[2]).toFixed(1),
}));
