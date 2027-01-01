#!/usr/bin/env node
// NFR-3 (BA section 2.7) and the acceptance criterion of US-5.1: every stored result carries all mandatory provenance
// fields, and re-running 100 randomly chosen stored results from their records gives the same medians within 1 %.
// Through the public API only.
//
//   1. A new researcher retrieves a pool of spectra (default 2 x N, chosen with a fixed seed); the results are stored.
//   2. N of these STORED results are chosen at random. For each one the record gives the SHA-256 of the input file and the
//      model version. The platform does not give the uploaded file back, so the file with that SHA-256 is taken from the
//      input folder.
//   3. A second new researcher uploads these files and retrieves them with the model version of the record. A second
//      account is needed because the platform answers a repeated request of one account with the stored job (JOB-5).
//   4. The two records of every spectrum are compared: every median, the model SHA-256 and the reliability flag. Each
//      record is checked for the mandatory provenance fields. The check fails if anything differs, if a median is missing
//      or if the inference service runs the stub.
//
// The input is a folder written by ml/scripts/export_heldout_csv.py (spectra/*.csv and manifest.json).
//
//   node scripts/reproducibility-check.mjs --base http://localhost:8080 --spectra <folder> [--n 100] [--pool 200]
//        [--seed 20270101] [--commit <commit of the platform under test>] [--out docs/testing/evidence]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { loadSpectra, SPECTRUM_PIPELINE, SPECTRUM_SOURCE } from './measure-kpi.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const base = String(opt('--base', 'http://localhost:8080')).replace(/\/+$/, '');
const folder = opt('--spectra', '');
const n = Number(opt('--n', 100));
const seed = Number(opt('--seed', 20270101));
const out = opt('--out', '');
const poolSize = Number(opt('--pool', 2 * n));
const commit = opt('--commit', '');
const LIMIT_PCT = 1;
if (!Number.isInteger(n) || !Number.isInteger(poolSize) || n < 1 || poolSize < n) throw new Error('--n and --pool must be whole numbers with 1 <= n <= pool');
if (!folder) throw new Error('usage: reproducibility-check.mjs --base <gateway URL> --spectra <folder> [--n 100] [--pool 200] [--seed <int>] [--commit <hash>] [--out <folder>]');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** One request; waits when the gateway's rate limit answers 429. */
async function call(method, path, { token, json, form, expect = [200] } = {}) {
  for (let attempt = 0; ; attempt++) {
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    if (json !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: form ? form() : json !== undefined ? JSON.stringify(json) : undefined });
    const text = await res.text();
    if (res.status === 429 && attempt < 50) {
      await sleep(Math.min(60, Number(res.headers.get('retry-after')) || 2) * 1000);
      continue;
    }
    if (!expect.includes(res.status)) throw new Error(`${method} ${path.split('?')[0]} -> ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : undefined;
  }
}

/** Seeded Fisher-Yates shuffle (mulberry32), so that the random choice can be repeated. */
function choose(items, count, start) {
  let s = start >>> 0;
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, count);
}

async function retrieveAll(label, files, modelVersionOf, detailsOf = (f) => ({ source: SPECTRUM_SOURCE, reductionPipeline: SPECTRUM_PIPELINE, targetName: `ABC Planet_${f.abcId}` })) {
  const email = `repro.${label}.${Date.now()}.${randomBytes(3).toString('hex')}@example.org`;
  const password = `Repro-${randomBytes(12).toString('base64url')}-7a`; // a throw-away account, never written anywhere
  await call('POST', '/api/identity/auth/register', { json: { email, fullName: `Repetition ${label}`, password }, expect: [200, 201] });
  const token = (await call('POST', '/api/identity/auth/login', { json: { email, password } })).accessToken;
  const ids = [];
  for (const f of files) {
    const spectrum = await call('POST', '/api/retrieval/spectra', {
      token,
      form: () => {
        const fd = new FormData();
        for (const [k, v] of Object.entries(detailsOf(f))) if (v) fd.append(k, v);
        fd.append('file', new Blob([f.data], { type: 'text/csv' }), f.name);
        return fd;
      },
      expect: [201],
    });
    ids.push(spectrum.id);
  }
  // One batch per model version (a batch has one version).
  const groups = new Map();
  files.forEach((f, i) => {
    const version = modelVersionOf(f);
    groups.set(version, [...(groups.get(version) ?? []), ids[i]]);
  });
  for (const [modelVersionId, spectrumIds] of groups) {
    let batch = await call('POST', '/api/retrieval/batches', { token, json: { label: `repetition ${label}`, spectrumIds, modelVersionId }, expect: [200, 201] });
    const deadline = Date.now() + 30 * 60_000;
    while (batch.jobsOpen > 0 && Date.now() < deadline) {
      await sleep(1000);
      batch = await call('GET', `/api/retrieval/batches/${batch.id}`, { token });
    }
    if (batch.jobsSucceeded !== spectrumIds.length) throw new Error(`run ${label}: ${batch.jobsSucceeded} of ${spectrumIds.length} jobs succeeded`);
  }
  const results = [];
  for (let offset = 0; results.length < files.length; offset += 100) {
    const page = await call('GET', `/api/registry/results?limit=100&offset=${offset}`, { token });
    results.push(...page.items);
    if (page.items.length === 0) break;
  }
  return new Map(results.map((r) => [r.provenance.spectrumSha256, r]));
}

const startedAt = new Date().toISOString();
const { manifest, files } = loadSpectra(folder, 1000);
if (poolSize > files.length) throw new Error(`--pool ${poolSize}: the folder has only ${files.length} spectra`);
const pool = choose(files, poolSize, seed);
const byHash = new Map(pool.map((f) => [sha256(f.data), f]));
const probeEmail = `repro.probe.${Date.now()}@example.org`;
const probePassword = `Repro-${randomBytes(12).toString('base64url')}-7a`;
await call('POST', '/api/identity/auth/register', { json: { email: probeEmail, fullName: 'Repetition probe', password: probePassword }, expect: [200, 201] });
const probe = (await call('POST', '/api/identity/auth/login', { json: { email: probeEmail, password: probePassword } })).accessToken;
const model = (await call('GET', '/api/catalog/model-versions?usable=true', { token: probe }))[0];
if (!model) throw new Error('no usable model version');

console.log(`first run: ${pool.length} spectra ...`);
const first = await retrieveAll('first', pool, () => model.id);
// From here on only the stored records decide what is run again.
const stored = [...first.values()].sort((x, y) => (x.provenance.spectrumSha256 < y.provenance.spectrumSha256 ? -1 : 1));
const chosen = choose(stored, n, seed + 1);
if (chosen.length !== n) throw new Error(`${chosen.length} stored results chosen, ${n} requested`);
const again = chosen.map((r) => {
  const file = byHash.get(r.provenance.spectrumSha256);
  if (!file) throw new Error(`result ${r.id}: no input file with the SHA-256 of its record`);
  const { spectrumSource: source, reductionPipeline, targetName } = r.provenance;
  return { ...file, modelVersionId: r.modelVersionId, details: { source, reductionPipeline, targetName } };
});
console.log(`second run (another account): ${again.length} stored results ...`);
const second = await retrieveAll('second', again, (f) => f.modelVersionId, (f) => f.details);

const MANDATORY = ['spectrumSha256', 'spectrumSource', 'reductionPipeline', 'modelArtifactSha256', 'datasetVersionId', 'softwareVersion', 'activityStartedAt', 'activityEndedAt', 'agentUserId', 'agentService'];
const missing = new Set();
let compared = 0, identical = 0, worst = 0, flagDiffers = 0, modelDiffers = 0, over = 0, notNumbers = 0;
const parameterCounts = new Set();
for (const a of chosen) {
  const b = second.get(a.provenance.spectrumSha256);
  if (!b) throw new Error(`result ${a.id}: no record of the second run with its SHA-256`);
  if (a.jobId === b.jobId) throw new Error(`result ${a.id}: the second request returned the first job`);
  for (const r of [a, b]) for (const key of MANDATORY) if (!r.provenance[key]) missing.add(key);
  if (a.modelVersionId !== b.modelVersionId || a.provenance.modelArtifactSha256 !== b.provenance.modelArtifactSha256) modelDiffers++;
  if (a.isInDistribution !== b.isInDistribution) flagDiffers++;
  parameterCounts.add(a.parameters.length).add(b.parameters.length);
  for (const p of a.parameters) {
    const q = b.parameters.find((x) => x.parameterId === p.parameterId);
    if (!q || !Number.isFinite(p.median) || !Number.isFinite(q.median)) {
      notNumbers++;
      continue;
    }
    compared++;
    if (p.median === q.median) identical++;
    const pct = p.median === q.median ? 0 : (100 * Math.abs(q.median - p.median)) / Math.abs(p.median);
    if (pct > LIMIT_PCT) over++;
    if (pct > worst) worst = pct;
  }
}
const versions = [...new Set([...chosen, ...second.values()].map((r) => r.provenance.softwareVersion))];
const parameters = parameterCounts.size === 1 ? [...parameterCounts][0] : 0;
const stub = versions.some((v) => String(v).startsWith('stub'));
const pass =
  parameters > 0 && compared === n * parameters && notNumbers === 0 && over === 0 && missing.size === 0 && modelDiffers === 0 && flagDiffers === 0 && !stub;
const report = {
  check: 'NFR-3 / US-5.1 repetition', startedAt, gatewayHost: new URL(base).host, platformCommit: commit || null,
  environment: { node: process.version, platform: process.platform }, dataset: manifest.dataset, seed,
  storedResults: stored.length, spectra: chosen.length, modelVersionId: model.id, modelSha256: chosen[0].provenance.modelArtifactSha256,
  softwareVersion: versions.join(', '), parameters, mediansCompared: compared, mediansIdentical: identical, mediansMissing: notNumbers,
  mediansOverLimit: over, limitPct: LIMIT_PCT, largestDifferencePct: worst, mandatoryFieldsChecked: MANDATORY.length,
  missingProvenanceFields: [...missing], differentModel: modelDiffers, differentReliabilityFlag: flagDiffers, pass,
};
console.log(JSON.stringify(report, null, 2));
if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `reproducibility-${startedAt.slice(0, 10)}.json`), `${JSON.stringify(report, null, 2)}\n`);
}
process.exit(pass ? 0 : 1);
