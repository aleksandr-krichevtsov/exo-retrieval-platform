/**
 * The integration tutorial (docs/api/guides/tutorial-retrieval-to-export.md) as one runnable script:
 * sign in → choose a model version → upload a spectrum → start a retrieval → wait → read the result → share it →
 * a curator exports it with its provenance.
 *
 *   node tutorial.mjs [gateway URL, default http://localhost:8080]
 *
 * Needs Node.js 18 or later (built-in fetch) and the local stack with the test data (docker compose, root README).
 * Every run uploads a new file (the depths get a small random change), because one user cannot upload the same file
 * twice (409).
 */
const BASE = process.argv[2] ?? 'http://localhost:8080';
const PASSWORD = 'Test-password-1'; // documented password of the invented test users, not a secret

/** One API call. Throws with the error body of the API, which says what went wrong. */
async function api(method, path, { token, json, form } = {}, retried = false) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: json ? JSON.stringify(json) : form });
  const body = await res.json();
  if (res.status === 429 && !retried) {
    // Rate limit: wait the seconds the gateway asks for, then try once more.
    await new Promise((r) => setTimeout(r, Number(res.headers.get('Retry-After') ?? 1) * 1000));
    return api(method, path, { token, json, form }, true);
  }
  if (!res.ok) {
    const error = new Error(`${method} ${path} → ${res.status}: ${[].concat(body.message).join('; ')} (correlation ID ${body.correlationId})`);
    error.status = res.status;
    throw error;
  }
  return body;
}

// 1. Sign in as a researcher.
const { accessToken: researcher } = await api('POST', '/api/identity/auth/login', {
  json: { email: 'tom.novak@example.org', password: PASSWORD },
});
console.log('1. Signed in as a researcher');

// 2. Choose a model version that may be used, and read the grid the file must match.
const [model] = await api('GET', '/api/catalog/model-versions?usable=true', { token: researcher });
const grid = await api('GET', '/api/retrieval/grid', { token: researcher });
console.log(`2. Model ${model.model} ${model.version}; grid ${grid.code} with ${grid.bins.length} bins`);

// 3. Upload a spectrum: one row per bin of the grid, with its source and reduction pipeline for the provenance.
const rows = grid.bins.map((b) => `${b.wavelengthUm},${(0.0145 + Math.random() * 1e-4).toFixed(7)},0.00004`);
const form = new FormData();
form.append('source', 'Simulation, tutorial'); // where the spectrum comes from (required)
form.append('reductionPipeline', 'none: forward model'); // how it was made (required)
form.append('targetName', 'Tutorial planet b'); // optional
form.append('file', new Blob([['wavelength_um,depth,depth_err', ...rows].join('\n')], { type: 'text/csv' }), 'my-planet.csv');
const spectrum = await api('POST', '/api/retrieval/spectra', { token: researcher, form });
console.log(`3. Uploaded spectrum ${spectrum.id} (${spectrum.bins} bins)`);

// 4. Start the retrieval. Repeating this call is safe: it returns the same job.
let job = await api('POST', '/api/retrieval/jobs', { token: researcher, json: { spectrumId: spectrum.id, modelVersionId: model.id } });
console.log(`4. Job ${job.id} is ${job.status}`);

// 5. Wait until the job has finished (poll once a second, at most one minute).
for (let i = 0; i < 60 && !['succeeded', 'failed'].includes(job.status); i++) {
  await new Promise((r) => setTimeout(r, 1000));
  job = await api('GET', `/api/retrieval/jobs/${job.id}`, { token: researcher });
}
if (job.status !== 'succeeded') throw new Error(`The job ended as ${job.status}: ${job.error ?? 'no reason given'}`);
console.log(`5. Job ${job.status}`);

// 6. Read the result: parameters with credible intervals, reliability flag, provenance.
const page = await api('GET', '/api/registry/results?limit=20', { token: researcher });
const result = page.items.find((r) => r.jobId === job.id);
const names = Object.fromEntries((await api('GET', '/api/catalog/parameters')).map((p) => [p.id, `${p.name} (${p.unit})`]));
console.log(`6. Result ${result.id}: ${result.isInDistribution ? 'in distribution' : 'UNUSUAL INPUT, check with nested sampling'}`);
for (const p of result.parameters) console.log(`   ${names[p.parameterId]}: ${p.median}, 68 % ${p.ci68Low} to ${p.ci68High}`);
if (result.provenance.softwareVersion.startsWith('stub-')) console.log('   (placeholder values of the inference stub)');

// 7. Share it with the registry. This cannot be undone.
await api('POST', `/api/registry/results/${result.id}/share`, { token: researcher });
console.log('7. Shared with the registry');

// 8. A curator exports it as CSV; results whose training data forbid export would be listed in `refused`.
const { accessToken: curator } = await api('POST', '/api/identity/auth/login', {
  json: { email: 'anna.weber@example.org', password: PASSWORD },
});
const exported = await api('POST', '/api/registry/exports', { token: curator, json: { resultIds: [result.id], format: 'csv' } });
console.log(`8. Export ${exported.id}: ${exported.included.length} included, ${exported.refused.length} refused`);
console.log(exported.content);
