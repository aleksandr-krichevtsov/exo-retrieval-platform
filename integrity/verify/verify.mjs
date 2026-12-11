#!/usr/bin/env node
// Independent verifier of the exo-integrity formats. No dependencies: Node.js (tested with 22) and `node:` modules only.
// It re-implements, from the format description alone, what integrity/exo_integrity does when it verifies:
//   dsse        <envelope> --keys K --type T       signed envelope (DSSE, Ed25519) + key policy
//   result      <envelope> --keys K --release M [--no-release-required]  a signed published result and its model against a release manifest
//   manifest    <manifest> --root DIR              SHA-256 manifest (or the legacy ML manifest)
//   chain       <log> [--expect-head H --expect-length N]   hash-chained experiment log
//   checkpoint  <envelope> <log> --keys K          signed checkpoint against a log
// Exit code 0 = verified, 1 = verification failed, 2 = usage or I/O error.
import { createHash, createPublicKey, verify as edVerify } from 'node:crypto';
import { readFileSync, statSync, realpathSync, existsSync } from 'node:fs';
import { resolve, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const PT = {
  result: 'application/vnd.exo.published-result.v1+json',
  checkpoint: 'application/vnd.exo.chain-checkpoint.v1+json',
};
const HEX64 = /^[0-9a-f]{64}$/;
const GENESIS = '0'.repeat(64);
const DOMAIN = Buffer.concat([Buffer.from('exo-integrity/chain/v1'), Buffer.from([0])]);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

class Fail extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---- canonical JSON (same rules as hashing.canonical_json) -------------------------------------------------------
function asciiEscape(s) {
  return s.replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
export function canonical(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) throw new Fail('not_canonical', 'only integers within +-(2^53-1) are allowed');
    return String(v);
  }
  if (typeof v === 'string') return asciiEscape(JSON.stringify(v));
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (typeof v === 'object') {
    const keys = Object.keys(v).sort();
    for (const k of keys) if (!/^[A-Za-z0-9_]{1,64}$/.test(k)) throw new Fail('not_canonical', `bad key ${k}`);
    return '{' + keys.map((k) => asciiEscape(JSON.stringify(k)) + ':' + canonical(v[k])).join(',') + '}';
  }
  throw new Fail('not_canonical', `unsupported type ${typeof v}`);
}

// ---- DSSE ----------------------------------------------------------------------------------------------------------
const b64ok = (s) => typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s) && Buffer.from(s, 'base64').toString('base64') === s;
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
export function pae(type, payload) {
  const t = Buffer.from(type, 'utf8');
  return Buffer.concat([Buffer.from(`DSSEv1 ${t.length} `), t, Buffer.from(` ${payload.length} `), payload]);
}
function loadRing(path) {
  const d = JSON.parse(readFileSync(path, 'utf8'));
  if (d.schema !== 'exo.keyring/v1' || !Array.isArray(d.keys)) throw new Fail('bad_keyring', 'not an exo.keyring/v1 file');
  const ring = new Map();
  for (const k of d.keys) {
    const raw = b64u(k.x);
    if (k.kty !== 'OKP' || k.crv !== 'Ed25519' || raw.length !== 32 || sha256(raw) !== k.kid) throw new Fail('bad_keyring', `bad key ${k.kid}`);
    ring.set(k.kid, { ...k, key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: k.x }, format: 'jwk' }) });
  }
  return ring;
}
export function verifyEnvelope(env, ring, expectedType) {
  if (typeof env !== 'object' || env === null || Object.keys(env).sort().join() !== 'payload,payloadType,signatures') throw new Fail('bad_envelope', 'wrong fields');
  if (env.payloadType !== expectedType) throw new Fail('wrong_payload_type', `payload type is ${env.payloadType}`);
  if (!Array.isArray(env.signatures) || env.signatures.length < 1 || env.signatures.length > 8) throw new Fail('bad_envelope', 'signatures');
  if (!b64ok(env.payload)) throw new Fail('bad_envelope', 'payload is not canonical base64');
  const payload = Buffer.from(env.payload, 'base64');
  const msg = pae(env.payloadType, payload);
  let valid = null;
  for (const s of env.signatures) {
    if (typeof s !== 'object' || s === null || Object.keys(s).sort().join() !== 'keyid,sig' || typeof s.keyid !== 'string') throw new Fail('bad_envelope', 'signature entry');
    const info = ring.get(s.keyid);
    if (!info) continue;
    if (!b64ok(s.sig)) throw new Fail('bad_envelope', 'signature is not canonical base64');
    const sig = Buffer.from(s.sig, 'base64');
    if (sig.length !== 64 || !edVerify(null, msg, info.key, sig)) throw new Fail('bad_signature', `the signature of key ${info.kid.slice(0, 16)} is not valid`);
    valid ??= info;
  }
  if (!valid) throw new Fail('no_trusted_signature', 'no signature comes from a key of the key ring');
  return { payload, key: valid };
}
function checkPolicy(info, signedAt, requirePurpose) {
  if (info.status === 'revoked') throw new Fail('revoked_key', `key ${info.kid.slice(0, 16)} was revoked at ${info.revokedAt}`);
  if (requirePurpose && info.purpose !== requirePurpose) throw new Fail('wrong_purpose', `key is a ${info.purpose} key, ${requirePurpose} required`);
  if (typeof signedAt !== 'string') throw new Fail('no_signing_time', 'no signing time in the payload');
  if (signedAt < info.createdAt) throw new Fail('signed_before_key_existed', `${signedAt} < ${info.createdAt}`);
  if (info.status === 'retired' && signedAt > info.retiredAt) throw new Fail('signed_after_retirement', `${signedAt} > ${info.retiredAt}`);
}
function envelopeWithPolicy(env, ring, type, requirePurpose) {
  const { payload, key } = verifyEnvelope(env, ring, type);
  const obj = JSON.parse(payload.toString('utf8'));
  checkPolicy(key, obj?.signedAt, requirePurpose);
  return { obj, key };
}

// ---- manifest ------------------------------------------------------------------------------------------------------
function safeRel(p) {
  if (typeof p !== 'string' || !p || p.includes('\\') || p.includes('\0') || p.includes(':') || p.startsWith('/') || p.split('/').some((x) => x === '..' || x === '')) throw new Fail('unsafe_path', `unsafe path ${JSON.stringify(p)}`);
  return p;
}
export function loadManifest(path) {
  const d = JSON.parse(readFileSync(path, 'utf8'));
  const legacy = !('schema' in d) && Array.isArray(d.raw_files);
  const files = legacy ? d.raw_files : d.files;
  if (!legacy && d.schema !== 'exo.manifest/v1') throw new Fail('bad_manifest', 'unknown schema');
  if (!Array.isArray(files) || !files.length) throw new Fail('bad_manifest', 'empty file list');
  const out = files.map((f) => {
    safeRel(f.path);
    if (!Number.isInteger(f.bytes) || f.bytes < 0 || !HEX64.test(f.sha256)) throw new Fail('bad_manifest', `bad entry ${f.path}`);
    return { path: f.path, bytes: f.bytes, sha256: f.sha256 };
  });
  const digest = sha256(Buffer.from(canonical({ schema: 'exo.manifest/v1', files: out })));
  if (!legacy && d.manifestSha256 !== digest) throw new Fail('bad_manifest', 'manifestSha256 does not match the file list');
  return { files: out, manifestSha256: digest, legacy };
}
export function verifyManifest(m, root, allowMissing = false) {
  const rootReal = realpathSync(resolve(root));
  const rows = [];
  for (const f of m.files) {
    const full = resolve(rootReal, f.path);
    if (!existsSync(full)) { rows.push([allowMissing ? 'skipped' : 'missing', f.path]); continue; }
    const real = realpathSync(full);
    if (real !== rootReal && !real.startsWith(rootReal + sep)) { rows.push(['unsafe', f.path]); continue; }
    if (!statSync(real).isFile()) { rows.push(['missing', f.path]); continue; }
    const buf = readFileSync(real);
    if (buf.length !== f.bytes) rows.push(['size_mismatch', f.path]);
    else rows.push([sha256(buf) === f.sha256 ? 'ok' : 'hash_mismatch', f.path]);
  }
  return rows;
}

// ---- chain ---------------------------------------------------------------------------------------------------------
const FIELDS = ['data', 'hash', 'prev', 'seq', 'time', 'type'];
export function verifyChain(buf, expectHead, expectLength) {
  const problems = [];
  let lines = [];
  if (buf.length) {
    if (buf[buf.length - 1] !== 0x0a) problems.push([null, 'no_final_newline']);
    const body = buf[buf.length - 1] === 0x0a ? buf.subarray(0, buf.length - 1) : buf;
    let start = 0;
    for (let i = 0; i <= body.length; i++) if (i === body.length || body[i] === 0x0a) { lines.push(body.subarray(start, i)); start = i + 1; }
  }
  let prevHash = GENESIS, prevTime = null, head = GENESIS;
  lines.forEach((raw, i) => {
    let e;
    try { e = JSON.parse(raw.toString('utf8')); } catch { problems.push([i, 'not_json']); prevHash = sha256(raw); return; }
    if (typeof e !== 'object' || e === null || Object.keys(e).sort().join() !== FIELDS.join()) { problems.push([i, 'bad_fields']); prevHash = sha256(raw); return; }
    let canon;
    try { canon = canonical(e); } catch (err) { problems.push([i, 'not_canonical']); prevHash = sha256(raw); return; }
    if (Buffer.from(canon, 'ascii').compare(raw) !== 0) problems.push([i, 'not_canonical']);
    if (e.seq !== i) problems.push([i, 'bad_seq']);
    if (typeof e.type !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(e.type)) problems.push([i, 'bad_type']);
    if (typeof e.data !== 'object' || e.data === null || Array.isArray(e.data)) problems.push([i, 'bad_data']);
    if (typeof e.time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(e.time) || !validTime(e.time)) problems.push([i, 'bad_time']);
    else {
      if (prevTime !== null && e.time < prevTime) problems.push([i, 'time_goes_back']);
      prevTime = e.time;
    }
    if (!HEX64.test(e.prev) || !HEX64.test(e.hash)) { problems.push([i, 'bad_hash_format']); prevHash = sha256(raw); return; }
    if (e.prev !== prevHash) problems.push([i, 'broken_link']);
    const { hash, ...bodyObj } = e;
    if (hash !== sha256(Buffer.concat([DOMAIN, Buffer.from(canonical(bodyObj), 'ascii')]))) problems.push([i, 'bad_hash']);
    prevHash = e.hash;
  });
  head = lines.length ? prevHash : GENESIS;
  if (expectLength != null && lines.length < expectLength) problems.push([null, 'truncated']);
  if (expectHead != null) {
    if (expectLength != null && expectLength > 0 && expectLength <= lines.length) {
      let h = null; try { h = JSON.parse(lines[expectLength - 1].toString('utf8')).hash; } catch { /* reported above */ }
      if (h !== expectHead) problems.push([expectLength - 1, 'anchor_mismatch']);
    } else if (expectLength == null && head !== expectHead) problems.push([null, 'anchor_mismatch']);
  }
  return { length: lines.length, head, problems };
}

// A timestamp must survive a round trip through Date: Date.parse alone accepts 2026-02-30 and T24:00:00.
export const validTime = (t) => { const d = new Date(t); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 19) + 'Z' === t; };

// ---- command line --------------------------------------------------------------------------------------------------
function opts(argv) {
  const o = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { const k = argv[i].slice(2); o[k] = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : true; } else pos.push(argv[i]);
  }
  return { o, pos };
}
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

export function main(argv) {
  const [cmd, ...rest] = argv;
  const { o, pos } = opts(rest);
  try {
    if (cmd === 'dsse') {
      const { obj, key } = envelopeWithPolicy(readJson(pos[0]), loadRing(o.keys), o.type, o['require-purpose']);
      console.log(`OK signature valid, key ${key.kid.slice(0, 16)} (${key.purpose}), signed at ${obj.signedAt}`);
      return 0;
    }
    if (cmd === 'result') {
      const { obj, key } = envelopeWithPolicy(readJson(pos[0]), loadRing(o.keys), PT.result, o['require-purpose']);
      const r = obj.result;
      if (obj.schema !== 'exo.published-result/v1' || r?.visibility !== 'public' || typeof r?.publicIdentifier !== 'string') throw new Fail('bad_payload', 'not a published public result');
      const modelSha = r.provenance?.modelArtifactSha256;
      if (!HEX64.test(modelSha ?? '')) throw new Fail('bad_payload', 'no model SHA-256 in the provenance');
      console.log(`OK signature valid, key ${key.kid.slice(0, 16)} (${key.purpose}), signed at ${obj.signedAt}, result ${r.publicIdentifier}`);
      if (key.purpose === 'demo') console.log('NOTE DEMO key: integrity of the content, not the publisher identity');
      if (o.release) {
        const rel = loadManifest(o.release);
        const hit = rel.files.find((f) => f.sha256 === modelSha && ('/' + f.path).includes('/models/'));
        if (!hit) throw new Fail('unknown_model', `model ${modelSha.slice(0, 16)} is not in the release manifest`);
        console.log(`OK model is the released file ${hit.path}`);
      } else if (o['no-release-required']) console.log('NOTE model not checked (--no-release-required)');
      else throw new Fail('no_release', 'pass --release <manifest> (or --no-release-required to skip the model check)');
      return 0;
    }
    if (cmd === 'manifest') {
      const m = loadManifest(pos[0]);
      const rows = verifyManifest(m, o.root ?? '.', Boolean(o['allow-missing']));
      for (const [s, p] of rows) console.log(`${s.toUpperCase().padEnd(14)} ${p}`);
      const bad = rows.filter(([s]) => s !== 'ok' && s !== 'skipped').length;
      console.log(`manifestSha256 ${m.manifestSha256}`);
      return bad ? 1 : 0;
    }
    if (cmd === 'chain') {
      const r = verifyChain(readFileSync(pos[0]), o['expect-head'] || null, o['expect-length'] ? Number(o['expect-length']) : null);
      for (const [i, c] of r.problems) console.log(`FAIL entry ${i}: ${c}`);
      console.log(`${r.problems.length ? 'FAILED' : 'OK'}: ${r.length} entries, head ${r.head}`);
      return r.problems.length ? 1 : 0;
    }
    if (cmd === 'checkpoint') {
      const { obj } = envelopeWithPolicy(readJson(pos[0]), loadRing(o.keys), PT.checkpoint, o['require-purpose']);
      if (obj.schema !== 'exo.chain-checkpoint/v1' || !Number.isInteger(obj.length) || obj.length < 1) throw new Fail('bad_payload', 'bad checkpoint');
      const r = verifyChain(readFileSync(pos[1]), obj.head, obj.length);
      for (const [i, c] of r.problems) console.log(`FAIL entry ${i}: ${c}`);
      console.log(`${r.problems.length ? 'FAILED' : 'OK'}: ${r.length} entries, checkpoint of length ${obj.length}`);
      return r.problems.length ? 1 : 0;
    }
    console.error('usage: verify.mjs dsse|result|manifest|chain|checkpoint ...'); return 2;
  } catch (e) {
    if (e instanceof Fail) { console.log(`FAIL ${e.code}: ${e.message}`); return 1; }
    console.error(`error: ${e.message}`); return 2;
  }
}

// Run as a program, not when imported by the tests. The URL of this module is percent-encoded and, on Windows, has a drive
// letter, so it is compared as a file system path (a plain string comparison with `file://${argv[1]}` never matched in a
// directory whose name has a space, or on Windows, and the program then did nothing and exited 0).
function isMain() {
  if (!process.argv[1]) return false;
  try { return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1])); }
  catch { return basename(process.argv[1]) === basename(fileURLToPath(import.meta.url)); }
}

if (isMain()) process.exitCode = main(process.argv.slice(2));
