#!/usr/bin/env node
// Measures KPI K1 and K4 of the Business Analysis (Table 2.2) on a running platform, through the public API only.
//
//   K1  wall-clock time from submitting a batch of 1,000 in-distribution held-out spectra to stored first-pass parameters
//       with intervals and reliability flags; target <= 20 min. Measured from the moment the batch request is sent to the
//       first poll that shows no open job (poll interval 2 s, so the value is at most 2 s late).
//   K4  share of the same batch that, after the researcher shares it with the registry (US-5.4), gets a publishable record:
//       an exported JSON record that validates against docs/api/export/export-record.schema.json (parameters with 68 % and
//       95 % intervals, complete provenance) AND carries the flag "within training domain" (reliability.inDistribution);
//       target >= 90 % of the batch. A valid record flagged "out of distribution" is counted, but not as publishable.
//
// The input is the folder written by ml/scripts/export_heldout_csv.py (spectra/*.csv and manifest.json); on Azure it is
// downloaded from Blob Storage by infra/scripts/measure-kpi.sh. A new researcher account is registered for every run,
// so every result of that account belongs to the batch. K4 needs a curator account (the export is a curator action):
//   EXO_CURATOR_EMAIL, EXO_CURATOR_PASSWORD   (environment only; if absent, K4 is reported as not measured)
// Uploads and shares are not timed; they are paced by the gateway's rate limit (HTTP 429 with Retry-After is retried).
// The evidence (JSON and Markdown) holds counts, times and IDs, never a token, password or e-mail address.
//
//   node scripts/measure-kpi.mjs --base https://<gateway> --spectra <folder> [--n 1000] [--out docs/cloud/evidence]
//        [--archive-sha256 <hex>] [--inference-cpu <vCPU>]   (recorded in the evidence; infra/scripts/measure-kpi.sh passes them)
// Zero dependencies: Node.js 22 (fetch, FormData).

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validate } from './lib/json-schema-lite.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = resolve(HERE, '..', 'docs', 'api', 'export', 'export-record.schema.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseArgs(argv) {
  const o = { n: 1000, out: resolve(HERE, '..', 'docs', 'cloud', 'evidence'), pollMs: 2000, timeoutMin: 180, k1TargetMin: 20,
    k4TargetPct: 90, concurrency: 4, modelVersion: undefined, label: undefined };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    const take = () => { if (v === undefined) throw new Error(`${k} needs a value`); i++; return v; };
    if (k === '--base') o.base = take().replace(/\/+$/, '');
    else if (k === '--spectra') o.spectra = take();
    else if (k === '--n') o.n = Number(take());
    else if (k === '--out') o.out = take();
    else if (k === '--model-version') o.modelVersion = take();
    else if (k === '--label') o.label = take();
    else if (k === '--poll-ms') o.pollMs = Number(take());
    else if (k === '--timeout-min') o.timeoutMin = Number(take());
    else if (k === '--concurrency') o.concurrency = Number(take());
    else if (k === '--archive-sha256') o.archiveSha256 = take();
    else if (k === '--inference-cpu') o.inferenceCpu = take();
    else throw new Error(`unknown argument ${k}`);
  }
  if (!o.base || !o.spectra) throw new Error('usage: measure-kpi.mjs --base <gateway URL> --spectra <folder> [--n 1000] [--out <folder>]');
  if (!Number.isInteger(o.n) || o.n < 1 || o.n > 1000) throw new Error('--n must be 1..1000 (one batch holds at most 1,000 spectra)');
  return o;
}

/**
 * HTTP client with Bearer token, retry on 429 (Retry-After) and on transient 502/503/504, and one re-login on 401.
 * A dropped connection (fetch throws, e.g. undici "terminated", seen in the first Azure run of 19.12.2026) is retried up to
 * five times for requests that are safe to repeat: GET, and calls marked `repeatable` (sharing a result is idempotent).
 * Uploads, the batch request and the export are never repeated, so a retry cannot create a second spectrum, batch or export.
 */
class Api {
  constructor(base, log) { this.base = base; this.log = log; this.token = undefined; this.relogin = undefined; this.retries429 = 0; this.networkRetries = 0; }
  async call(method, path, { json, form, expect = [200], auth = true, repeatable = method === 'GET' } = {}) {
    for (let attempt = 0, dropped = 0; ; attempt++) {
      const headers = {};
      if (auth && this.token) headers.authorization = `Bearer ${this.token}`;
      let body;
      if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
      if (form) body = form();
      let res, text;
      try {
        res = await fetch(this.base + path, { method, headers, body });
        text = await res.text();
      } catch (e) {
        if (!repeatable || dropped >= 5) throw new Error(`${method} ${path.split('?')[0]}: connection failed (${e.cause?.code ?? e.message})`);
        dropped++; this.networkRetries++;
        this.log(`  ${method} ${path.split('?')[0]}: connection failed (${e.cause?.code ?? e.message}), retry ${dropped} of 5`);
        await sleep(2000 * dropped);
        continue;
      }
      if (res.status === 429 && attempt < 50) {
        this.retries429++;
        const ra = Number(res.headers.get('retry-after') ?? 'x');
        const wait = Math.min(60, Number.isFinite(ra) && ra >= 0 ? ra : 2);
        await sleep(wait * 1000);
        continue;
      }
      if ([502, 503, 504].includes(res.status) && attempt < 5) { await sleep(2000 * (attempt + 1)); continue; }
      if (res.status === 401 && auth && this.relogin && attempt === 0) { await this.relogin(); continue; }
      if (!expect.includes(res.status)) {
        const err = new Error(`${method} ${path.split('?')[0]} -> ${res.status} ${text.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      return text ? JSON.parse(text) : undefined;
    }
  }
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export function loadSpectra(folder, n) {
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  const dir = join(folder, 'spectra');
  const present = new Set(readdirSync(dir));
  const files = manifest.files.slice(0, n).map((e) => {
    if (!present.has(e.file)) throw new Error(`${e.file} is listed in manifest.json but missing`);
    const data = readFileSync(join(dir, e.file));
    if (createHash('sha256').update(data).digest('hex') !== e.sha256) throw new Error(`${e.file}: SHA-256 differs from manifest.json`);
    return { name: e.file, data, abcId: e.abcId };
  });
  if (files.length < n) throw new Error(`manifest.json lists ${files.length} spectra, ${n} requested`);
  return { manifest, files };
}

/** What the platform stores about the held-out ABC spectra (US-5.1), the same words as in db/migrations/0013. The manifest says: noisy realisations. */
export const SPECTRUM_SOURCE = 'Simulation: ABC database, Zenodo 6770103 (CC BY 4.0)';
export const SPECTRUM_PIPELINE = 'None: TauREx 3 forward model with Gaussian noise of one sigma added';

/**
 * Runs the measurement. `save(report)` is called as soon as K1 is known and again at the end, so a later failure (K4 phase,
 * a dropped connection) never loses a measured value; `state.report` holds the report for the caller's error handler.
 */
export async function run(o, env = process.env, log = console.log, save = () => {}, state = {}) {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  const { manifest, files } = loadSpectra(o.spectra, o.n);
  const api = new Api(o.base, log);
  const report = { kpi: 'K1, K4 (BA Table 2.2)', startedAt: new Date().toISOString(), gatewayHost: new URL(o.base).host,
    dataset: { name: manifest.dataset, seed: manifest.seed, count: files.length, sourceDatasetSha256: manifest.sourceDatasetSha256, archiveSha256: o.archiveSha256 ?? null },
    inferenceCpu: o.inferenceCpu ?? null };
  state.report = report;

  // 1. A fresh researcher, so that every result of this account belongs to the batch.
  const email = `kpi.${Date.now()}.${randomBytes(3).toString('hex')}@example.org`;
  const password = `Kpi-${randomBytes(12).toString('base64url')}-7a`;
  await api.call('POST', '/api/identity/auth/register', { json: { email, fullName: 'KPI benchmark', password }, expect: [201, 200], auth: false });
  api.relogin = async () => { api.token = (await api.call('POST', '/api/identity/auth/login', { json: { email, password }, auth: false })).accessToken; };
  await api.relogin();

  const grid = await api.call('GET', '/api/retrieval/grid');
  const rows = files[0].data.toString('ascii').trim().split('\n').length - 1;
  if (grid.bins.length !== rows) throw new Error(`the platform grid ${grid.code} has ${grid.bins.length} bins, the spectra have ${rows}`);
  let mv = o.modelVersion;
  if (!mv) {
    const usable = await api.call('GET', '/api/catalog/model-versions?usable=true');
    if (!usable.length) throw new Error('no usable (active, calibrated) model version');
    mv = usable[0].id;
  }
  report.grid = grid.code; report.modelVersionId = mv;

  // 2. Uploads (not timed).
  log(`uploading ${files.length} spectra ...`);
  const t0u = Date.now();
  const spectrumIds = await pool(files, o.concurrency, async (f) => (await api.call('POST', '/api/retrieval/spectra', {
    form: () => { const fd = new FormData(); fd.append('source', SPECTRUM_SOURCE); fd.append('reductionPipeline', SPECTRUM_PIPELINE); if (f.abcId !== undefined) fd.append('targetName', `ABC Planet_${f.abcId}`); fd.append('file', new Blob([f.data], { type: 'text/csv' }), f.name); return fd; }, expect: [201],
  })).id);
  report.uploadSeconds = Math.round((Date.now() - t0u) / 1000);

  // 3. K1: batch request to the first poll with no open job.
  log('submitting the batch; K1 clock starts');
  const t0 = Date.now();
  let batch = await api.call('POST', '/api/retrieval/batches', { json: { label: o.label ?? `KPI K1/K4 ${report.startedAt}`, spectrumIds, modelVersionId: mv }, expect: [201, 200] });
  const deadline = t0 + o.timeoutMin * 60_000;
  while (batch.jobsOpen > 0 && Date.now() < deadline) {
    await sleep(o.pollMs);
    batch = await api.call('GET', `/api/retrieval/batches/${batch.id}`);
  }
  const k1Seconds = (Date.now() - t0) / 1000;
  const finished = batch.jobsOpen === 0;
  report.batch = { id: batch.id, jobsTotal: batch.jobsTotal, jobsSucceeded: batch.jobsSucceeded, jobsFailed: batch.jobsFailed, jobsOpen: batch.jobsOpen };
  report.K1 = {
    seconds: Math.round(k1Seconds * 10) / 10, minutes: Math.round(k1Seconds / 6) / 10, secondsPerSpectrum: Math.round((k1Seconds / files.length) * 1000) / 1000,
    targetMinutes: o.k1TargetMin, finished,
    pass: finished && batch.jobsSucceeded === files.length && k1Seconds <= o.k1TargetMin * 60,
    note: finished ? `${batch.jobsSucceeded} of ${files.length} jobs stored a result; ${batch.jobsFailed} failed` : `stopped after ${o.timeoutMin} min with ${batch.jobsOpen} jobs open`,
  };
  log(`K1: ${report.K1.minutes} min (${report.K1.note})`);
  report.K4 = { measured: false, note: 'the K4 phase has not completed' };
  report.rateLimitRetries = api.retries429; report.networkRetries = api.networkRetries;
  save(report);

  // 4. K4: share every result, then export as curator and validate every record.
  const resultIds = [];
  for (let offset = 0; ; offset += 100) {
    const page = await api.call('GET', `/api/registry/results?limit=100&offset=${offset}`);
    resultIds.push(...page.items.map((r) => r.id));
    if (resultIds.length >= page.total || page.items.length === 0) break;
  }
  report.resultsStored = resultIds.length;
  const curatorEmail = env.EXO_CURATOR_EMAIL, curatorPassword = env.EXO_CURATOR_PASSWORD;
  if (!curatorEmail || !curatorPassword) {
    report.K4 = { measured: false, note: 'EXO_CURATOR_EMAIL / EXO_CURATOR_PASSWORD not set: the export is a curator action' };
  } else {
    log(`sharing ${resultIds.length} results ...`);
    await pool(resultIds, o.concurrency, (id) => api.call('POST', `/api/registry/results/${id}/share`, { repeatable: true }));
    const cur = new Api(o.base, log);
    cur.relogin = async () => { cur.token = (await cur.call('POST', '/api/identity/auth/login', { json: { email: curatorEmail, password: curatorPassword }, auth: false, repeatable: true })).accessToken; };
    await cur.relogin();
    const exp = resultIds.length ? await cur.call('POST', '/api/registry/exports', { json: { resultIds, format: 'json' }, expect: [201, 200] }) : { included: [], refused: [], content: '[]' };
    const records = JSON.parse(exp.content);
    const invalid = [];
    let valid = 0, inDomain = 0, publishable = 0;
    for (const r of records) {
      const problems = validate(schema, r);
      if (problems.length === 0) valid++; else invalid.push({ resultId: r?.resultId, problems: problems.slice(0, 5) });
      const within = r?.reliability?.inDistribution === true;
      if (within) inDomain++;
      if (within && problems.length === 0) publishable++;
    }
    const share = (100 * publishable) / files.length;
    report.K4 = {
      measured: true, batchSize: files.length, exported: records.length, refused: exp.refused.length, schemaValid: valid,
      flaggedInDomain: inDomain, publishable, percent: Math.round(share * 10) / 10, targetPercent: o.k4TargetPct, pass: share >= o.k4TargetPct,
      schema: 'docs/api/export/export-record.schema.json', invalidExamples: invalid.slice(0, 10),
    };
    log(`K4: ${report.K4.percent} % (${publishable} publishable records of ${files.length}; ${valid} schema-valid, ${inDomain} within the training domain)`);
  }
  report.rateLimitRetries = api.retries429; report.networkRetries = api.networkRetries;
  report.endedAt = new Date().toISOString();
  save(report);
  return report;
}

export function markdown(r) {
  const yes = (b) => (b ? 'PASS' : 'FAIL');
  const lines = [
    `# KPI measurement: K1 and K4 (${r.startedAt.slice(0, 10)})`, '',
    'Written by `scripts/measure-kpi.mjs`. Definitions: Business Analysis, Table 2.2. Every number below is read from the platform API during this run.', '',
    '| Item | Value |', '|---|---|',
    `| Gateway | ${r.gatewayHost} |`,
    `| Input | ${r.dataset.count} spectra, ${r.dataset.name}, seed ${r.dataset.seed}, grid ${r.grid} |`,
    `| Model version | ${r.modelVersionId} |`,
    `| Inference app | ${r.inferenceCpu ?? 'not recorded'} vCPU |`,
    `| Archive SHA-256 | ${r.dataset.archiveSha256 ?? 'not recorded'} |`,
    `| Batch | ${r.batch ? `${r.batch.id}: ${r.batch.jobsSucceeded} succeeded, ${r.batch.jobsFailed} failed, ${r.batch.jobsOpen} open` : 'not submitted'} |`,
    `| Upload time (not part of K1) | ${r.uploadSeconds ?? '-'} s |`,
    r.K1
      ? `| **K1** | ${r.K1.minutes} min (${r.K1.seconds} s, ${r.K1.secondsPerSpectrum} s per spectrum); target <= ${r.K1.targetMinutes} min: **${yes(r.K1.pass)}** |`
      : '| **K1** | not measured |',
  ];
  if (!r.K4) lines.push('| **K4** | not measured |');
  else if (r.K4.measured) {
    lines.push(`| **K4** | ${r.K4.percent} % (${r.K4.publishable} publishable records of ${r.K4.batchSize}: schema-valid and within the training domain); target >= ${r.K4.targetPercent} %: **${yes(r.K4.pass)}** |`);
    lines.push(`| Export | ${r.K4.exported} exported, ${r.K4.refused} refused, ${r.K4.schemaValid} schema-valid |`);
    lines.push(`| Records flagged "within training domain" | ${r.K4.flaggedInDomain} of ${r.K4.exported} |`);
  } else lines.push(`| **K4** | not measured: ${r.K4.note} |`);
  lines.push(`| HTTP 429 retries (rate limit) | ${r.rateLimitRetries ?? '-'} |`, `| Dropped connections retried | ${r.networkRetries ?? '-'} |`);
  if (r.error) lines.push(`| **Run stopped by an error** | ${r.error} |`);
  lines.push('', `Started ${r.startedAt}, ended ${r.endedAt ?? 'not ended (see the error above)'}.${r.K1 ? ` ${r.K1.note}.` : ''}`, '');
  return lines.join('\n');
}

/** Writes the JSON and Markdown evidence; the same two files are overwritten as the run progresses. */
export function writeEvidence(out, report) {
  mkdirSync(out, { recursive: true });
  const base = join(out, `kpi-k1-k4-${report.startedAt.replace(/[:.]/g, '-')}`);
  writeFileSync(`${base}.json`, JSON.stringify(report, null, 2) + '\n');
  writeFileSync(`${base}.md`, markdown(report));
  return base;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const state = {};
  let base;
  const save = (r) => { base = writeEvidence(o.out, r); console.log(`evidence saved: ${base}.json, ${base}.md`); };
  try {
    const report = await run(o, process.env, console.log, save, state);
    const ok = report.K1.pass && (!report.K4.measured || report.K4.pass);
    process.exitCode = ok ? 0 : 1;
  } catch (e) {
    console.error(`measure-kpi: ${e.message}`);
    if (state.report) {
      state.report.error = e.message;
      state.report.endedAt = null;
      save(state.report);
    }
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
