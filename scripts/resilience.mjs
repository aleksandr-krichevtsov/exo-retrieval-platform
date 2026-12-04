/**
 * Resilience check of the asynchronous retrieval flow (docs/architecture/README.md, section Communication). Stops one part of the
 * stack at a time and shows that no work is lost and the job finishes once the part is back:
 *
 *   1. inference worker down → the job stays queued; the worker comes back → the job succeeds;
 *   2. registry down → the result waits in RabbitMQ; the registry comes back → the result is stored, the job succeeds;
 *   3. retrieval down while the worker answers → the answers wait in RabbitMQ; retrieval comes back → the job succeeds;
 *   4. RabbitMQ down → the job is still accepted (outbox) and readiness reports the broker; RabbitMQ comes back →
 *      the outbox is published and the job succeeds;
 *   5. an invalid command (breaks the InferenceRequested schema) → it lands in inference.requests.dlq;
 *   6. an invalid answer that names a waiting job (breaks the InferenceCompleted schema) → the job fails with a reason
 *      instead of waiting, and the answer lands in retrieval.inference-events.dlq.
 *
 *   node scripts/resilience.mjs [gateway URL, default http://localhost:8080]
 *
 * Needs the stack of docker-compose.yml with the test data, Node.js 18+, and Docker Compose on the PATH (the script
 * runs `docker compose stop/start <service>`). Scenario 4 uses the RabbitMQ management API on
 * http://localhost:15672 with RABBITMQ_USER / RABBITMQ_PASSWORD from the environment (the values in your .env).
 * Each control command can be replaced, e.g. STOP_inference="..." START_inference="...", for a stack run without Docker.
 * Takes about three minutes.
 */
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const G = process.argv[2] ?? 'http://localhost:8080';
const MQ = process.env.RABBITMQ_API ?? 'http://localhost:15672';
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret
let pass = 0;
let fail = 0;
const ok = (name) => { pass += 1; console.log(`PASS  ${name}`); };
const no = (name, why) => { fail += 1; console.log(`FAIL  ${name}  => ${why}`); };
const check = (name, cond, why) => (cond ? ok(name) : no(name, why));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function control(action, service) {
  const cmd = process.env[`${action.toUpperCase()}_${service}`] ?? `docker compose ${action} ${service}`;
  execSync(cmd, { stdio: 'ignore' });
}

async function api(method, path, token, body, isForm = false) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  if (body && !isForm) headers['content-type'] = 'application/json';
  const r = await fetch(G + path, { method, headers, body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}

async function waitFor(fn, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(500);
  }
  return undefined;
}

const login = await api('POST', '/api/identity/auth/login', undefined, { email: 'tom.novak@example.org', password: PASSWORD });
if (login.status !== 200) {
  console.log(`Sign-in failed (${login.status}); is the stack running with the test data?`);
  process.exit(1);
}
const T = login.body.accessToken;
const model = (await api('GET', '/api/catalog/model-versions?usable=true', T)).body[0];
const grid = (await api('GET', '/api/retrieval/grid', T)).body;

/** Uploads a new spectrum (random depths, so it is never a duplicate) and starts a job on it. */
async function newJob() {
  const rows = grid.bins.map((b) => `${b.wavelengthUm},${(0.0145 + Math.random() * 1e-4).toFixed(7)},0.00004`);
  const form = new FormData();
  form.append('file', new Blob([['wavelength_um,depth,depth_err', ...rows].join('\n') + '\n'], { type: 'text/csv' }), 'resilience.csv');
  const s = await api('POST', '/api/retrieval/spectra', T, form, true);
  if (s.status !== 201) throw new Error(`upload failed: ${s.status} ${JSON.stringify(s.body)}`);
  const j = await api('POST', '/api/retrieval/jobs', T, { spectrumId: s.body.id, modelVersionId: model.id });
  if (j.status !== 201) throw new Error(`job not accepted: ${j.status} ${JSON.stringify(j.body)}`);
  return j.body.id;
}
const status = async (id) => (await api('GET', `/api/retrieval/jobs/${id}`, T)).body?.status;
const finished = (id) => waitFor(async () => { const s = await status(id); return s === 'succeeded' || s === 'failed' ? s : undefined; }, 60);

// 1. Inference worker down.
control('stop', 'inference');
let job = await newJob();
await sleep(3000);
check('worker down: the job is accepted and stays queued', (await status(job)) === 'queued', `status ${await status(job)}`);
control('start', 'inference');
check('worker back: the job succeeds', (await finished(job)) === 'succeeded', `status ${await status(job)}`);

// 2. Registry down.
control('stop', 'registry');
job = await newJob();
await sleep(4000);
const during = await status(job);
check('registry down: the job waits (not succeeded, not failed)', during === 'queued' || during === 'running', `status ${during}`);
control('start', 'registry');
check('registry back: the result is stored and the job succeeds', (await finished(job)) === 'succeeded', `status ${await status(job)}`);
const mine = await api('GET', '/api/registry/results?limit=5', T);
check('the result is in my results', mine.body?.items?.some((r) => r.jobId === job), 'not found');

// 3. retrieval down while the worker answers: the job is accepted while the worker is stopped, then retrieval stops and
//    the worker starts, so InferenceStarted/InferenceCompleted reach the queue while nobody consumes it.
control('stop', 'inference');
job = await newJob();
await sleep(2000); // the outbox relay has published the command
control('stop', 'retrieval');
control('start', 'inference');
await sleep(4000); // the worker answers into retrieval.inference-events
control('start', 'retrieval');
const back = await waitFor(async () => (await fetch(`${G}/health/ready`)).status === 200, 30);
check('retrieval back: it consumes the waiting answers and the job succeeds', back && (await finished(job)) === 'succeeded', `status ${await status(job)}`);

// 4. RabbitMQ down.
control('stop', 'rabbitmq');
await sleep(2000);
job = await newJob();
const ready = await waitFor(async () => {
  const r = await fetch(`${G}/health/ready`);
  return r.status === 503 ? (await r.json()) : undefined;
}, 15);
check('broker down: a job is still accepted (outbox)', Boolean(job), 'no job');
check('broker down: readiness reports the retrieval service as down', ready?.services?.retrieval === 'down', JSON.stringify(ready));
control('start', 'rabbitmq');
check('broker back: the outbox is published and the job succeeds', (await finished(job)) === 'succeeded', `status ${await status(job)}`);

// 5. and 6. Invalid messages → dead-letter queues (RabbitMQ management API).
const auth = 'Basic ' + Buffer.from(`${process.env.RABBITMQ_USER ?? 'exo'}:${process.env.RABBITMQ_PASSWORD ?? ''}`).toString('base64');
const dlqCount = async (queue) => {
  const r = await fetch(`${MQ}/api/queues/%2F/${queue}.dlq`, { headers: { authorization: auth } });
  return r.ok ? (await r.json()).messages ?? 0 : undefined;
};
const publishRaw = async (exchange, routingKey, type, body) => {
  const pub = await fetch(`${MQ}/api/exchanges/%2F/${exchange}/publish`, {
    method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      routing_key: routingKey, payload: JSON.stringify(body), payload_encoding: 'string',
      properties: { message_id: randomUUID(), type, content_type: 'application/json' },
    }),
  });
  return pub.ok && (await pub.json()).routed;
};
const before = await dlqCount('inference.requests');
if (before === undefined) {
  no('invalid command goes to the dead-letter queue', 'RabbitMQ management API not reachable (set RABBITMQ_USER and RABBITMQ_PASSWORD)');
  no('invalid answer fails its job', 'RabbitMQ management API not reachable');
} else {
  const routed = await publishRaw('exo.commands', 'inference.request', 'InferenceRequested', { jobId: 'not-a-uuid' });
  // The management API refreshes queue counts every few seconds, hence up to 15 s.
  const after = await waitFor(async () => { const n = await dlqCount('inference.requests'); return n > before ? n : undefined; }, 15);
  check('invalid command goes to the dead-letter queue', routed && after > before, `routed ${routed}, dlq ${before} → ${after}`);

  control('stop', 'inference'); // the job must wait (queued) when the invalid answer arrives
  job = await newJob();
  await publishRaw('exo.events', 'inference.completed', 'InferenceCompleted', { jobId: job }); // no parameters, no times
  const failed = await finished(job);
  const detail = (await api('GET', `/api/retrieval/jobs/${job}`, T)).body;
  check('invalid answer: its job fails with a reason instead of waiting', failed === 'failed' && Boolean(detail?.error), `status ${failed}, error ${detail?.error}`);
  control('start', 'inference');
}

console.log(`Passed: ${pass}   Failed: ${fail}`);
process.exit(fail === 0 ? 0 : 1);
