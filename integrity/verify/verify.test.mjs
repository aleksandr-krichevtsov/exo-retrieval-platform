// Tests of the zero-dependency verifier. They share the golden vectors with the Python test-suite
// (integrity/tests/vectors/canonical.json), so both implementations must produce byte-identical canonical JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync, sign as edSign } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical, pae, verifyEnvelope, verifyChain } from './verify.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(readFileSync(join(here, '..', 'tests', 'vectors', 'canonical.json'), 'utf8'));
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('canonical JSON matches the shared vectors', () => {
  for (const v of vectors.valid) assert.equal(canonical(v.input), v.canonical);
});

test('canonical JSON rejects what Python rejects', () => {
  for (const text of vectors.invalid_json_text) assert.throws(() => canonical(JSON.parse(text)), { code: 'not_canonical' });
  assert.throws(() => canonical({ a: undefined === 1 ? 1 : 2.5 }), { code: 'not_canonical' });
});

test('PAE is byte-exact', () => {
  assert.equal(pae('a', Buffer.from('bc')).toString('latin1'), 'DSSEv1 1 a 2 bc');
  assert.equal(pae('', Buffer.alloc(0)).toString('latin1'), 'DSSEv1 0  0 ');
  assert.equal(pae('é', Buffer.from([0, 255])).toString('latin1'), 'DSSEv1 2 Ã© 2 \u0000ÿ');
});

// ---- envelopes with a freshly generated key ---------------------------------------------------------------------------------
test('envelope: valid, bit flips and wrong type', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.from(jwk.x, 'base64url');
  const kid = sha256(raw);
  const r = new Map([[kid, { kid, key: publicKey, purpose: 'demo', status: 'active' }]]);
  const type = 'application/vnd.exo.published-result.v1+json';
  const payload = Buffer.from('{"signedAt":"2026-06-01T00:00:00Z","x":1}');
  const mk = (p = payload, t = type) => ({
    payloadType: t, payload: p.toString('base64'),
    signatures: [{ keyid: kid, sig: edSign(null, pae(t, p), privateKey).toString('base64') }],
  });
  assert.deepEqual(verifyEnvelope(mk(), r, type).payload, payload);
  for (let bit = 0; bit < payload.length * 8; bit++) {
    const bad = Buffer.from(payload);
    bad[bit >> 3] ^= 1 << (bit & 7);
    const env = mk();
    env.payload = bad.toString('base64');
    assert.throws(() => verifyEnvelope(env, r, type), { code: 'bad_signature' });
  }
  const env = mk();
  const sig = Buffer.from(env.signatures[0].sig, 'base64');
  for (let bit = 0; bit < 512; bit++) {
    const bad = Buffer.from(sig);
    bad[bit >> 3] ^= 1 << (bit & 7);
    const e2 = mk();
    e2.signatures[0].sig = bad.toString('base64');
    assert.throws(() => verifyEnvelope(e2, r, type), { code: 'bad_signature' });
  }
  assert.throws(() => verifyEnvelope(mk(), r, 'application/other'), { code: 'wrong_payload_type' });
  assert.throws(() => verifyEnvelope(mk(payload, 'application/other'), r, type), { code: 'wrong_payload_type' });
  const relabeled = mk();
  relabeled.payloadType = 'application/other';
  assert.throws(() => verifyEnvelope(relabeled, r, 'application/other'), { code: 'bad_signature' });
  // S + L malleability
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  const s = BigInt('0x' + Buffer.from(sig.subarray(32)).reverse().toString('hex'));
  const twin = Buffer.concat([sig.subarray(0, 32), Buffer.from((s + L).toString(16).padStart(64, '0'), 'hex').reverse()]);
  const e3 = mk();
  e3.signatures[0].sig = twin.toString('base64');
  assert.throws(() => verifyEnvelope(e3, r, type), { code: 'bad_signature' });
  // unknown key only, non-canonical base64, extra fields
  const e4 = mk();
  e4.signatures[0].keyid = '0'.repeat(64);
  assert.throws(() => verifyEnvelope(e4, r, type), { code: 'no_trusted_signature' });
  const e5 = mk();
  e5.payload += '\n';
  assert.throws(() => verifyEnvelope(e5, r, type), { code: 'bad_envelope' });
  const e6 = mk();
  e6.extra = 1;
  assert.throws(() => verifyEnvelope(e6, r, type), { code: 'bad_envelope' });
});

// ---- chain --------------------------------------------------------------------------------------------------------------
const GENESIS = '0'.repeat(64);
function entry(seq, prev, data = {}, time = `2026-12-11T10:${String(seq).padStart(2, '0')}:00Z`) {
  const body = { data, prev, seq, time, type: 'note' };
  const hash = sha256(Buffer.concat([Buffer.from('exo-integrity/chain/v1\0'), Buffer.from(canonical(body))]));
  return canonical({ ...body, hash });
}
function build(n) {
  const lines = [];
  let prev = GENESIS;
  for (let i = 0; i < n; i++) {
    const l = entry(i, prev, { n: i, s: 'héllo \u007f' });
    lines.push(l);
    prev = JSON.parse(l).hash;
  }
  return lines;
}
const buf = (lines) => Buffer.from(lines.join('\n') + '\n', 'latin1');
const codes = (r) => r.problems.map(([, c]) => c);

test('chain: valid, empty, tamper, deletion, truncation anchor', () => {
  const lines = build(8);
  const ok = verifyChain(buf(lines));
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.length, 8);
  assert.deepEqual(verifyChain(Buffer.alloc(0)).problems, []);
  for (let i = 0; i < lines.length; i++) {
    const l = lines.slice();
    const e = JSON.parse(l[i]);
    e.data.n = 999;
    l[i] = canonical(e);
    assert.ok(codes(verifyChain(buf(l))).includes('bad_hash'), `entry ${i}`);
    const d = lines.slice();
    d.splice(i, 1);
    if (i < lines.length - 1) assert.ok(verifyChain(buf(d)).problems.length > 0, `deleted ${i}`);
  }
  const short = buf(lines.slice(0, 5));
  assert.deepEqual(verifyChain(short).problems, []);
  assert.ok(codes(verifyChain(short, ok.head, 8)).includes('truncated'));
  assert.ok(codes(verifyChain(short, ok.head)).includes('anchor_mismatch'));
  assert.deepEqual(verifyChain(buf(lines), lines.length ? JSON.parse(lines[5]).hash : null, 6).problems, []);
  assert.ok(codes(verifyChain(buf(lines).subarray(0, -1))).includes('no_final_newline'));
  assert.ok(codes(verifyChain(Buffer.from(lines.join('\n').replace('{', '{ ') + '\n'))).includes('not_canonical'));
});
