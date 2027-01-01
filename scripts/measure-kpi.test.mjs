// Tests of scripts/measure-kpi.mjs against a fake platform API (node:test, no dependencies): node --test scripts/measure-kpi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, parseArgs, markdown, SCHEMA_PATH } from './measure-kpi.mjs';
import { validate } from './lib/json-schema-lite.mjs';

const H = 'a'.repeat(64);

function spectraFolder(n) {
  const dir = mkdtempSync(join(tmpdir(), 'kpi spectra '));
  mkdirSync(join(dir, 'spectra'));
  const files = [];
  for (let i = 0; i < n; i++) {
    const text = `wavelength_um,depth,depth_err\n1.000000,0.0100${String(i).padStart(4, '0')},0.00001000\n2.000000,0.01000000,0.00001000\n`;
    const name = `abc_heldout_${i}.csv`;
    writeFileSync(join(dir, 'spectra', name), text);
    files.push({ file: name, abcId: i, sha256: createHash('sha256').update(text).digest('hex') });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ dataset: 'abc-heldout', count: n, seed: 1, sourceDatasetSha256: H, files }));
  return dir;
}

function record(id, opts = {}) {
  const r = {
    resultId: id, method: 'model-derived (neural surrogate)',
    reliability: { inDistribution: opts.outOfDomain !== true, oodScore: 0.4 },
    parameters: [{ parameter: 'log_h2o', median: -4, ci68: [-4.2, -3.8], ci95: [-4.5, -3.5] }],
    provenance: {
      entity: { spectrumSha256: H, source: 'Simulation', reductionPipeline: 'none', model: 'flow 1.0.0', modelSha256: H, calibrationReport: 'passed', trainingDataset: 'ABC', licence: 'CC BY 4.0', datasetVersionId: randomUUID() },
      activity: { startedAt: '2026-12-12T10:00:00.000Z', endedAt: '2026-12-12T10:00:00.050Z', software: 'inference 1.0.0' },
      agent: { user: randomUUID(), service: 'inference' },
    },
  };
  if (opts.noProvenance) delete r.provenance.entity.modelSha256;
  return r;
}

/** A fake gateway: register, login, grid, model versions, upload, batch, results, share, export. */
function fakeApi({ failJobs = 0, badRecords = 0, throttleFirstUploads = 0, pollsToFinish = 2, bins = 2, dropResults = 0, dropUploads = 0, exportStatus = 0, outOfDomain = 0 } = {}) {
  const st = { spectra: [], results: [], shared: new Set(), polls: 0, uploads: 0, throttled: 0, batch: null, dropped: 0 };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/api/identity/auth/register') return send(201, { id: randomUUID() });
    if (p === '/api/identity/auth/login') return send(200, { accessToken: `t-${JSON.parse(body).email}`, expiresIn: 3600 });
    if (!req.headers.authorization) return send(401, { message: 'no token' });
    if (p === '/api/retrieval/grid') return send(200, { code: 'abc-52', bins: Array.from({ length: bins }, (_, i) => ({ binIndex: i, wavelengthUm: i + 1 })), maxFileBytes: 1 << 20 });
    if (p === '/api/catalog/model-versions') return send(200, [{ id: 'mv-1' }]);
    if (p === '/api/retrieval/spectra' && req.method === 'POST') {
      if (st.dropped < dropUploads) { st.dropped++; return req.socket.destroy(); }
      if (st.throttled < throttleFirstUploads) { st.throttled++; return send(429, { message: 'slow down' }, { 'retry-after': '0' }); }
      if (!/name="source"[\s\S]*name="reductionPipeline"/.test(body)) return send(400, { message: 'Enter the source of the spectrum' });
      st.uploads++;
      const id = randomUUID(); st.spectra.push(id); return send(201, { id });
    }
    if (p === '/api/retrieval/batches' && req.method === 'POST') {
      const b = JSON.parse(body);
      st.batch = { id: randomUUID(), jobsTotal: b.spectrumIds.length, jobsSucceeded: 0, jobsFailed: 0, jobsOpen: b.spectrumIds.length };
      return send(201, st.batch);
    }
    if (p.startsWith('/api/retrieval/batches/')) {
      st.polls++;
      if (st.polls >= pollsToFinish) {
        const n = st.batch.jobsTotal;
        Object.assign(st.batch, { jobsSucceeded: n - failJobs, jobsFailed: failJobs, jobsOpen: 0 });
        while (st.results.length < n - failJobs) st.results.push(randomUUID());
      }
      return send(200, st.batch);
    }
    if (p === '/api/registry/results') {
      if (st.dropped < dropResults) { st.dropped++; return req.socket.destroy(); }
      const limit = Number(url.searchParams.get('limit')), offset = Number(url.searchParams.get('offset'));
      return send(200, { total: st.results.length, items: st.results.slice(offset, offset + limit).map((id) => ({ id })) });
    }
    if (p.endsWith('/share')) { st.shared.add(p.split('/')[4]); return send(200, { visibility: 'shared' }); }
    if (p === '/api/registry/exports') {
      if (exportStatus) return send(exportStatus, { message: 'export failed' });
      if (!req.headers.authorization.includes('curator')) return send(403, { message: 'curators only' });
      const ids = JSON.parse(body).resultIds.filter((id) => st.shared.has(id));
      const content = JSON.stringify(ids.map((id, i) => record(id, { noProvenance: i < badRecords, outOfDomain: i >= ids.length - outOfDomain })));
      return send(201, { id: randomUUID(), included: ids, refused: [], content });
    }
    return send(404, { message: p });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, st, base: `http://127.0.0.1:${server.address().port}` })));
}

const curator = { EXO_CURATOR_EMAIL: 'curator@example.org', EXO_CURATOR_PASSWORD: 'x' };
const quiet = () => {};

test('the published schema accepts a record in the shape the registry writes and rejects a missing provenance field', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  assert.deepEqual(validate(schema, record(randomUUID())), []);
  assert.match(validate(schema, record(randomUUID(), { noProvenance: true })).join(), /missing "modelSha256"/);
  assert.match(validate(schema, { ...record(randomUUID()), extra: 1 }).join(), /unexpected "extra"/);
});

test('all jobs succeed and every record is valid: K1 and K4 pass', async () => {
  const { server, st, base } = await fakeApi();
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(12), '--n', '12']), pollMs: 5 }, curator, quiet);
    assert.equal(st.uploads, 12);
    assert.equal(r.K1.pass, true);
    assert.equal(r.batch.jobsSucceeded, 12);
    assert.equal(r.K4.schemaValid, 12);
    assert.equal(r.K4.percent, 100);
    assert.equal(r.K4.pass, true);
    assert.doesNotMatch(JSON.stringify(r) + markdown(r), /example\.org|t-kpi|password/i);
  } finally { server.close(); }
});

test('failed jobs and invalid records lower K4 and fail K1', async () => {
  const { server, base } = await fakeApi({ failJobs: 1, badRecords: 1 });
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(10), '--n', '10']), pollMs: 5 }, curator, quiet);
    assert.equal(r.K1.pass, false, 'K1 needs every job stored');
    assert.equal(r.K4.exported, 9);
    assert.equal(r.K4.schemaValid, 8);
    assert.equal(r.K4.publishable, 8);
    assert.equal(r.K4.percent, 80);
    assert.equal(r.K4.pass, false);
    assert.match(r.K4.invalidExamples[0].problems.join(), /modelSha256/);
  } finally { server.close(); }
});

test('a valid record flagged out of the training domain is not publication-ready (BA Table 2.2)', async () => {
  // 10 records: the first one lacks provenance, the last three are flagged out of the training domain.
  const { server, base } = await fakeApi({ badRecords: 1, outOfDomain: 3 });
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(10), '--n', '10']), pollMs: 5 }, curator, quiet);
    assert.equal(r.K4.schemaValid, 9);
    assert.equal(r.K4.flaggedInDomain, 7);
    assert.equal(r.K4.publishable, 6, 'valid AND within the training domain');
    assert.equal(r.K4.percent, 60);
    assert.equal(r.K4.pass, false);
    assert.match(markdown(r), /\*\*K4\*\* \| 60 % \(6 publishable records of 10/);
  } finally { server.close(); }
});

test('a batch that does not finish in time fails K1', async () => {
  const { server, base } = await fakeApi({ pollsToFinish: 1e9 });
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(3), '--n', '3']), pollMs: 5, timeoutMin: 0.002 }, {}, quiet);
    assert.equal(r.K1.finished, false);
    assert.equal(r.K1.pass, false);
    assert.equal(r.K4.measured, false);
  } finally { server.close(); }
});

test('HTTP 429 is retried after Retry-After', async () => {
  const { server, st, base } = await fakeApi({ throttleFirstUploads: 3 });
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(4), '--n', '4']), pollMs: 5 }, {}, quiet);
    assert.equal(st.uploads, 4);
    assert.equal(r.rateLimitRetries, 3);
  } finally { server.close(); }
});

test('a grid mismatch and a changed file stop the run before the batch', async () => {
  const { server, st, base } = await fakeApi({ bins: 52 });
  try {
    await assert.rejects(run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(2), '--n', '2']), pollMs: 5 }, {}, quiet), /52 bins/);
    assert.equal(st.batch, null);
  } finally { server.close(); }
  const dir = spectraFolder(2);
  writeFileSync(join(dir, 'spectra', 'abc_heldout_0.csv'), 'changed');
  await assert.rejects(run({ ...parseArgs(['--base', 'http://127.0.0.1:1', '--spectra', dir, '--n', '2']) }, {}, quiet), /SHA-256 differs/);
  assert.throws(() => parseArgs(['--base', 'http://x', '--spectra', dir, '--n', '1001']), /1\.\.1000/);
});

test('a dropped connection on a request that is safe to repeat (GET) is retried', async () => {
  const { server, st, base } = await fakeApi({ dropResults: 2 });
  try {
    const r = await run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(3), '--n', '3']), pollMs: 5 }, curator, quiet);
    assert.equal(st.dropped, 2);
    assert.equal(r.networkRetries, 2);
    assert.equal(r.K4.schemaValid, 3);
    assert.match(markdown(r), /Dropped connections retried \| 2 \|/);
  } finally { server.close(); }
});

test('a dropped connection during an upload is not repeated (no second spectrum) and stops the run', async () => {
  const { server, st, base } = await fakeApi({ dropUploads: 1 });
  try {
    await assert.rejects(run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(2), '--n', '2', '--concurrency', '1']), pollMs: 5 }, curator, quiet), /connection failed/);
    assert.equal(st.batch, null);
  } finally { server.close(); }
});

test('the K1 result is saved before the K4 phase, so an error there does not lose it', async () => {
  const { server, base } = await fakeApi({ exportStatus: 500 });
  const saved = [], state = {};
  try {
    await assert.rejects(run({ ...parseArgs(['--base', base, '--spectra', spectraFolder(4), '--n', '4']), pollMs: 5 }, curator, quiet,
      (r) => saved.push(JSON.parse(JSON.stringify(r))), state), /exports -> 500/);
    assert.equal(saved.length, 1, 'saved once, right after K1');
    assert.equal(saved[0].K1.finished, true);
    assert.equal(saved[0].K4.measured, false);
    state.report.error = 'POST /api/registry/exports -> 500';
    const md = markdown(state.report);
    assert.match(md, /\*\*K1\*\* \| [0-9.]+ min/);
    assert.match(md, /Run stopped by an error\*\* \| POST \/api\/registry\/exports -> 500/);
  } finally { server.close(); }
});

test('the default time limit is 180 min, so a slow platform still yields a measured K1', () => {
  assert.equal(parseArgs(['--base', 'http://x', '--spectra', 'y']).timeoutMin, 180);
});
