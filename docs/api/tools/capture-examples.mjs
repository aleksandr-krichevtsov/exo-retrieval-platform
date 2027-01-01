/**
 * Step 2: runs real requests against the running stack and records every request and response as an example
 * (docs/api/examples/captured/<operationId>.json). bundle.mjs puts them into the reference, so every example in the
 * documentation is an answer the API really gave, not one typed by hand.
 *
 *   node capture-examples.mjs [gateway URL, default http://localhost:8080]
 *
 * Needs the test data of db/test-data (users tom.novak, anna.weber, Lea.Martin with the documented test password).
 * It creates a few objects in that database: one account, a few spectra, jobs, a batch, one shared result, exports.
 * Tokens in the recorded examples are shortened; they are never written in full.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:8080';
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret
const OUT = new URL('../examples/captured/', import.meta.url);
const captured = new Map(); // operationId -> cases
const RANDOM_UUID = '00000000-0000-4000-8000-000000000000';
const SPACING_MS = 600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Shortens a JWT so the example shows its form but cannot be used. */
const shortToken = (t) => (typeof t === 'string' && t.split('.').length === 3 ? `${t.split('.')[0]}.<payload>.<signature>` : t);

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'accessToken' ? shortToken(v) : redact(v)]));
  }
  return value;
}

/**
 * Sends one request and records it. `body` is JSON, or { file: { name, text } } for a multipart upload.
 * Returns { status, body, headers }.
 */
async function call(operationId, name, summary, { method = 'GET', path, token, body, realBody, expect, wait = true }) {
  const headers = {};
  let payload;
  let requestBody;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body?.file) {
    const form = new FormData();
    for (const [k, v] of Object.entries(body.fields ?? {})) form.append(k, v);
    form.append('file', new Blob([body.file.text], { type: 'text/csv' }), body.file.name);
    payload = form;
    requestBody = { multipart: { ...body.fields, file: { fileName: body.file.name, contentType: 'text/csv', text: body.file.text } } };
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(realBody ?? body); // realBody: sent, but not written into the example (a secret)
    requestBody = body;
  }
  if (wait) await sleep(SPACING_MS); // stay under the rate limit of the gateway (120 requests per minute per user)
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  if (expect && res.status !== expect) {
    throw new Error(`${operationId}/${name}: expected ${expect}, got ${res.status}: ${text.slice(0, 300)}`);
  }
  const record = {
    name,
    summary,
    request: {
      method,
      path,
      headers: token ? { authorization: 'Bearer <access token>' } : {},
      ...(requestBody !== undefined ? { body: requestBody } : {}),
    },
    response: {
      status: res.status,
      headers: Object.fromEntries(
        ['content-type', 'retry-after', 'x-correlation-id'].filter((h) => res.headers.has(h)).map((h) => [h, res.headers.get(h)]),
      ),
      body: redact(json),
    },
  };
  if (!captured.has(operationId)) captured.set(operationId, []);
  captured.get(operationId).push(record);
  return { status: res.status, body: json, headers: res.headers };
}

/** The reset token from the newest e-mail to `email`, or null when no mail catcher can be read. */
async function readResetToken(email) {
  const find = (text) => text?.match(/reset-password\?token=([A-Za-z0-9_-]+)/)?.[1] ?? null;
  await sleep(1000);
  if (process.env.MAIL_LOG) {
    const raw = readFileSync(process.env.MAIL_LOG, 'utf8').split('\n----\n').reverse().find((m) => m.includes(email));
    return find(raw?.replace(/=\r?\n/g, '').replace(/=3D/g, '=')); // undo quoted-printable line breaks and '='
  }
  // Mailpit REST API: GET /api/v1/messages (newest first), GET /api/v1/message/{ID} (field Text = plain-text body).
  const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';
  try {
    const list = await fetch(`${mailpit}/api/v1/messages`).then((r) => r.json());
    const msg = list.messages?.find((m) => m.To?.some((t) => t.Address.toLowerCase() === email.toLowerCase()));
    if (!msg) return null;
    const full = await fetch(`${mailpit}/api/v1/message/${msg.ID}`).then((r) => r.json());
    return find(full.Text);
  } catch {
    return null;
  }
}

async function signIn(email) {
  const r = await fetch(`${BASE}/api/identity/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`sign-in of ${email} failed: ${r.status}`);
  return (await r.json()).accessToken;
}

async function until(check, what) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Identity
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const newEmail = `example.${stamp}@example.org`;
await call('register', 'created', 'A new account (role researcher)', {
  method: 'POST',
  path: '/api/identity/auth/register',
  body: { email: newEmail, fullName: 'Example Researcher', password: 'Correct-horse-7' },
  expect: 201,
});
await call('register', 'exists', 'The e-mail is already used', {
  method: 'POST',
  path: '/api/identity/auth/register',
  body: { email: 'tom.novak@example.org', fullName: 'Tom Novak', password: 'Correct-horse-7' },
  expect: 409,
});
await call('register', 'invalid', 'Fields break the rules; every problem is listed', {
  method: 'POST',
  path: '/api/identity/auth/register',
  body: { email: 'tom.novak', fullName: 'Tom Novak', password: 'short' },
  expect: 400,
});
await call('signIn', 'ok', 'Correct e-mail and password', {
  method: 'POST',
  path: '/api/identity/auth/login',
  body: { email: 'tom.novak@example.org', password: PASSWORD },
  expect: 200,
});
await call('signIn', 'wrong', 'Wrong password (the answer does not say which field is wrong)', {
  method: 'POST',
  path: '/api/identity/auth/login',
  body: { email: 'tom.novak@example.org', password: 'Wrong-password-1' },
  expect: 401,
});
await call('requestPasswordReset', 'sent', 'Same answer whether or not the account exists', {
  method: 'POST',
  path: '/api/identity/auth/password-reset',
  body: { email: 'nobody@example.org' },
  expect: 202,
});
await call('confirmPasswordReset', 'invalid-link', 'The token is unknown, used or expired', {
  method: 'POST',
  path: '/api/identity/auth/password-reset/confirm',
  body: { token: 'x'.repeat(43), password: 'Correct-horse-8' },
  expect: 400,
});

await call('signIn', 'invalid', 'The e-mail is not an e-mail address', {
  method: 'POST',
  path: '/api/identity/auth/login',
  body: { email: 'tom.novak', password: PASSWORD },
  expect: 400,
});

// Full password reset of the new example account: the link is read from the local mail catcher (Mailpit in
// docker compose, or a file of raw e-mails given in MAIL_LOG). Without either, the 200 case is not recorded.
await call('requestPasswordReset', 'sent-existing', 'An existing account: the e-mail with the link is sent', {
  method: 'POST',
  path: '/api/identity/auth/password-reset',
  body: { email: newEmail },
  expect: 202,
});
const resetToken = await readResetToken(newEmail);
if (resetToken) {
  await call('confirmPasswordReset', 'changed', 'A valid link and a new password', {
    method: 'POST',
    path: '/api/identity/auth/password-reset/confirm',
    body: { token: '<token from the link in the e-mail>', password: 'Correct-horse-8' },
    realBody: { token: resetToken, password: 'Correct-horse-8' },
    expect: 200,
  });
} else console.warn('No mail catcher found: the successful password reset is not recorded.');

// The example account deletes itself; the password depends on whether the reset above could be recorded.
const leaving = await fetch(`${BASE}/api/identity/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: newEmail, password: resetToken ? 'Correct-horse-8' : 'Correct-horse-7' }),
}).then((r) => r.json());
await call('deleteAccount', 'wrong-password', 'The password is not correct: nothing is deleted', {
  method: 'POST',
  path: '/api/identity/users/me/delete',
  token: leaving.accessToken,
  body: { password: 'Wrong-password-1' },
  expect: 403,
});
await call('deleteAccount', 'deleted', 'The personal data of the account are erased', {
  method: 'POST',
  path: '/api/identity/users/me/delete',
  token: leaving.accessToken,
  body: { password: resetToken ? 'Correct-horse-8' : 'Correct-horse-7' },
  expect: 200,
});

const tom = await signIn('tom.novak@example.org');
const anna = await signIn('anna.weber@example.org');
await call('getCurrentUser', 'ok', 'The signed-in user with the roles', { path: '/api/identity/users/me', token: tom, expect: 200 });
await call('getCurrentUser', 'no-token', 'No token sent (answered by the gateway)', { path: '/api/identity/users/me', expect: 401 });

// ---------------------------------------------------------------------------------------------------------------
// Catalog
await call('listDatasets', 'ok', 'Datasets with licences and terms', { path: '/api/catalog/datasets', token: tom, expect: 200 });
await call('listParameters', 'ok', 'Parameters (no token needed)', { path: '/api/catalog/parameters', expect: 200 });
const usable = await call('listModelVersions', 'usable', 'Only versions that may be used', {
  path: '/api/catalog/model-versions?usable=true',
  token: tom,
  expect: 200,
});
const modelVersionId = usable.body[0].id;
await call('listModelVersions', 'unknown-field', 'A query field that does not exist', {
  path: '/api/catalog/model-versions?status=active',
  token: tom,
  expect: 400,
});
const all = await fetch(`${BASE}/api/catalog/model-versions`, { headers: { authorization: `Bearer ${tom}` } }).then((r) => r.json());
// Two versions that may not be used: a retrieval model that is not active or not calibrated, and a stage-1 model.
const notCalibrated = all.find((m) => m.stage === 2 && !(m.status === 'active' && m.calibrationPassed));
const notRetrieval = all.find((m) => m.stage !== 2);
await call('getModelVersion', 'ok', 'One model version (no token needed)', {
  path: `/api/catalog/model-versions/${modelVersionId}`,
  expect: 200,
});
await call('getModelVersion', 'unknown', 'No model version with this ID', {
  path: `/api/catalog/model-versions/${RANDOM_UUID}`,
  expect: 404,
});
await call('getModelVersion', 'malformed', 'The ID is not a UUID (with a token; without one the gateway answers 401)', {
  path: '/api/catalog/model-versions/abc',
  token: tom,
  expect: 400,
});

// ---------------------------------------------------------------------------------------------------------------
// Retrieval
const grid = await call('getGrid', 'ok', 'The active grid', { path: '/api/retrieval/grid', token: tom, expect: 200 });
// Every run gets files of its own (the same file cannot be uploaded twice by one user): a random seed changes the
// last digits of the depths.
const csv = (seed) =>
  ['wavelength_um,depth,depth_err', ...grid.body.bins.map((b, i) => `${b.wavelengthUm},${(0.0145 + (i % 3) * 1e-6 + (seed % 1000000) * 1e-12).toFixed(12)},0.00004`)].join('\n') + '\n';
const seed = Math.floor(Math.random() * 1e6);
const fileText = csv(seed);
// US-5.1: source and reduction pipeline are required, the target is optional.
const fields = { source: 'Simulation, API example', reductionPipeline: 'none: forward model', targetName: 'Example planet b' };
const spectrum = await call('uploadSpectrum', 'created', 'A file that matches the grid', {
  method: 'POST',
  path: '/api/retrieval/spectra',
  token: tom,
  body: { fields, file: { name: `example-${stamp}.csv`, text: fileText } },
  expect: 201,
});
await call('uploadSpectrum', 'duplicate', 'The same file again', {
  method: 'POST',
  path: '/api/retrieval/spectra',
  token: tom,
  body: { fields, file: { name: `example-${stamp}.csv`, text: fileText } },
  expect: 409,
});
await call('uploadSpectrum', 'wrong-format', 'A column is missing; the message says what to fix', {
  method: 'POST',
  path: '/api/retrieval/spectra',
  token: tom,
  body: { fields, file: { name: 'missing-column.csv', text: 'wavelength_um,depth\n1.0,0.0145\n' } },
  expect: 422,
});
await call('uploadSpectrum', 'wrong-role', 'A curator cannot upload', {
  method: 'POST',
  path: '/api/retrieval/spectra',
  token: anna,
  body: { fields, file: { name: 'planet.csv', text: fileText } },
  expect: 403,
});
await call('uploadSpectrum', 'no-source', 'The source and the reduction pipeline are missing', {
  method: 'POST',
  path: '/api/retrieval/spectra',
  token: tom,
  body: { file: { name: 'planet.csv', text: fileText } },
  expect: 400,
});
await call('listSpectra', 'ok', 'Own spectra, newest first', { path: '/api/retrieval/spectra', token: tom, expect: 200 });

const job = await call('createJob', 'queued', 'A new job', {
  method: 'POST',
  path: '/api/retrieval/jobs',
  token: tom,
  body: { spectrumId: spectrum.body.id, modelVersionId },
  expect: 201,
});
await call('createJob', 'repeated', 'The same spectrum and model again: the existing job is returned', {
  method: 'POST',
  path: '/api/retrieval/jobs',
  token: tom,
  body: { spectrumId: spectrum.body.id, modelVersionId },
  expect: 201,
});
await call('createJob', 'not-yours', 'The spectrum does not exist or belongs to someone else', {
  method: 'POST',
  path: '/api/retrieval/jobs',
  token: tom,
  body: { spectrumId: RANDOM_UUID, modelVersionId },
  expect: 404,
});
if (notCalibrated) {
  await call('createJob', 'not-calibrated', 'The model version is not active or has not passed its calibration report', {
    method: 'POST',
    path: '/api/retrieval/jobs',
    token: tom,
    body: { spectrumId: spectrum.body.id, modelVersionId: notCalibrated.id },
    expect: 422,
  });
}
if (notRetrieval) {
  await call('createJob', 'not-retrieval-model', 'The model version is not an atmospheric retrieval model (stage 1)', {
    method: 'POST',
    path: '/api/retrieval/jobs',
    token: tom,
    body: { spectrumId: spectrum.body.id, modelVersionId: notRetrieval.id },
    expect: 422,
  });
}
await call('createJob', 'invalid', 'A field is not a UUID', {
  method: 'POST',
  path: '/api/retrieval/jobs',
  token: tom,
  body: { spectrumId: 'abc', modelVersionId },
  expect: 400,
});
await until(async () => {
  const r = await fetch(`${BASE}/api/retrieval/jobs/${job.body.id}`, { headers: { authorization: `Bearer ${tom}` } }).then((x) => x.json());
  return r.status === 'succeeded' || r.status === 'failed';
}, 'the job');
await call('getJob', 'succeeded', 'A finished job', { path: `/api/retrieval/jobs/${job.body.id}`, token: tom, expect: 200 });
await call('getJob', 'unknown', 'No such job (or not yours)', { path: `/api/retrieval/jobs/${RANDOM_UUID}`, token: tom, expect: 404 });
await call('getJobSpectrum', 'ok', 'The input spectrum of the job', {
  path: `/api/retrieval/jobs/${job.body.id}/spectrum`,
  token: tom,
  expect: 200,
});

const extra = [];
for (const i of [1, 2]) {
  const r = await fetch(`${BASE}/api/retrieval/spectra`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tom}` },
    body: (() => {
      const f = new FormData();
      for (const [k, v] of Object.entries(fields)) f.append(k, v);
      f.append('file', new Blob([csv((seed + i * 7919) % 1e6)], { type: 'text/csv' }), `batch-${stamp}-${i}.csv`);
      return f;
    })(),
  });
  if (r.status !== 201) throw new Error(`batch upload ${i}: ${r.status}`);
  extra.push((await r.json()).id);
}
const batch = await call('createBatch', 'queued', 'Two spectra with one model version', {
  method: 'POST',
  path: '/api/retrieval/batches',
  token: tom,
  body: { label: `Example batch ${stamp}`, spectrumIds: extra, modelVersionId },
  expect: 201,
});
await call('createBatch', 'invalid', 'The list is empty', {
  method: 'POST',
  path: '/api/retrieval/batches',
  token: tom,
  body: { label: 'Empty', spectrumIds: [], modelVersionId },
  expect: 400,
});
await until(async () => {
  const r = await fetch(`${BASE}/api/retrieval/batches/${batch.body.id}`, { headers: { authorization: `Bearer ${tom}` } }).then((x) => x.json());
  return r.jobsOpen === 0;
}, 'the batch');
await call('getBatch', 'done', 'A finished batch', { path: `/api/retrieval/batches/${batch.body.id}`, token: tom, expect: 200 });
await call('getBatch', 'unknown', 'No such batch (or not yours)', { path: `/api/retrieval/batches/${RANDOM_UUID}`, token: tom, expect: 404 });
await call('listBatches', 'ok', 'Own batches, newest first', { path: '/api/retrieval/batches', token: tom, expect: 200 });

// ---------------------------------------------------------------------------------------------------------------
// Registry
const mine = await call('listMyResults', 'page', 'First page of two results, newest first', {
  path: '/api/registry/results?limit=2&offset=0&order=newest',
  token: tom,
  expect: 200,
});
await call('listMyResults', 'invalid', 'limit above 100', { path: '/api/registry/results?limit=500', token: tom, expect: 400 });
const all3 = await fetch(`${BASE}/api/registry/results?limit=100`, { headers: { authorization: `Bearer ${tom}` } }).then((r) => r.json());
const result = all3.items.find((r) => r.jobId === job.body.id);
if (!result) throw new Error('the result of the job was not found');
await call('getResult', 'ok', 'A private result of the owner', { path: `/api/registry/results/${result.id}`, token: tom, expect: 200 });
await call('getResult', 'unknown', 'No such result (or not visible to you)', {
  path: `/api/registry/results/${RANDOM_UUID}`,
  token: tom,
  expect: 404,
});
await call('shareResult', 'shared', 'The result is shared and frozen', {
  method: 'POST',
  path: `/api/registry/results/${result.id}/share`,
  token: tom,
  expect: 200,
});
await call('shareResult', 'unknown', 'No such result (or not yours)', {
  method: 'POST',
  path: `/api/registry/results/${RANDOM_UUID}/share`,
  token: tom,
  expect: 404,
});
await call('getPublicResult', 'ok', 'A public result (no token needed)', { path: '/api/registry/public/results/exo.test.result-0001', expect: 200 });
await call('getPublicResult', 'unknown', 'No public result with this identifier', {
  path: '/api/registry/public/results/exo.no-such-result',
  expect: 404,
});
await call('searchRegistry', 'page', 'Shared results, first page of two', { path: '/api/registry/registry/results?limit=2', token: anna, expect: 200 });
await call('searchRegistry', 'by-id', 'Search by the start of a result ID', {
  path: `/api/registry/registry/results?q=${result.id.slice(0, 8)}`,
  token: anna,
  expect: 200,
});
await call('searchRegistry', 'by-target', 'Search by the start of the target name (any letter case)', {
  path: '/api/registry/registry/results?target=example%20pl&limit=2',
  token: anna,
  expect: 200,
});
await call('searchRegistry', 'wrong-role', 'A researcher cannot search the registry', {
  path: '/api/registry/registry/results',
  token: tom,
  expect: 403,
});
await call('createExport', 'json', 'Export as JSON with provenance', {
  method: 'POST',
  path: '/api/registry/exports',
  token: anna,
  body: { resultIds: [result.id], format: 'json' },
  expect: 201,
});
await call('createExport', 'csv', 'Export as CSV', {
  method: 'POST',
  path: '/api/registry/exports',
  token: anna,
  body: { resultIds: [result.id], format: 'csv' },
  expect: 201,
});
await call('createExport', 'not-shared', 'One ID is unknown or private: nothing is exported', {
  method: 'POST',
  path: '/api/registry/exports',
  token: anna,
  body: { resultIds: [result.id, RANDOM_UUID], format: 'csv' },
  expect: 404,
});
await call('createExport', 'invalid', 'Unknown format', {
  method: 'POST',
  path: '/api/registry/exports',
  token: anna,
  body: { resultIds: [result.id], format: 'xlsx' },
  expect: 400,
});

// ---------------------------------------------------------------------------------------------------------------
// Gateway
await call('gatewayInternal', 'blocked', 'Internal endpoints of the services are not reachable from outside', {
  path: '/api/registry/internal/results',
  expect: 404,
});
await call('liveness', 'ok', 'The gateway runs', { path: '/health/live', expect: 200 });
await call('readiness', 'ok', 'The gateway and every service behind it are ready', { path: '/health/ready', expect: 200 });

// Rate limit, last, with a user of its own so the other examples are not affected.
const lea = await signIn('Lea.Martin@Example.org');
let limited = false;
// Use up the burst of 30 requests; the next request is then refused until the bucket refills.
for (let i = 0; i < 200 && !limited; i++) {
  const r = await fetch(`${BASE}/api/identity/users/me`, { headers: { authorization: `Bearer ${lea}` } });
  await r.arrayBuffer();
  if (r.status === 429) limited = true;
}
if (!limited) throw new Error('the rate limit was not reached');
await call('getCurrentUser', 'rate-limited', 'Too many requests from one user (answered by the gateway)', {
  path: '/api/identity/users/me',
  token: lea,
  expect: 429,
  wait: false,
});

// ---------------------------------------------------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [op, cases] of captured) writeFileSync(new URL(`${op}.json`, OUT), JSON.stringify(cases, null, 2) + '\n');
console.log(`${[...captured.values()].flat().length} examples of ${captured.size} operations written to docs/api/examples/captured`);
