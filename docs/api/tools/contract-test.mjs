/**
 * Step 5: contract test of the running API against reference/openapi.yaml (provider-side verification).
 *
 *   node contract-test.mjs [gateway URL, default http://localhost:8080]
 *
 * 1. Every recorded example (examples/captured) must have a status the reference documents for that operation,
 *    and its body must be valid against the documented schema.
 * 2. Every GET operation is called again now, with IDs taken from the API itself, by a user with the right role;
 *    the answer must have a documented status and match the schema.
 * 3. Every protected operation (any method) must answer 401 without a token, and every operation limited to roles
 *    must answer 403 to a user without them; both with the error body. These calls change nothing: the token and
 *    the roles are checked before the request body is read.
 * Exit code 1 if anything does not match.
 */
import { readFileSync, readdirSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import YAML from 'yaml';

const BASE = process.argv[2] ?? 'http://localhost:8080';
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret
const root = new URL('../', import.meta.url);
const spec = YAML.parse(readFileSync(new URL('reference/openapi.yaml', root), 'utf8'));

const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
// OpenAPI 3.0 schema objects are JSON Schema with a few extra keywords; register them under their reference path.
ajv.addSchema({ $id: 'openapi', components: spec.components, paths: spec.paths });
const validatorFor = (ref) => ajv.getSchema(`openapi${ref}`) ?? ajv.compile({ $ref: `openapi${ref}` });

const ops = new Map();
for (const [path, item] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(item)) ops.set(op.operationId, { path, method, op });
}

const failures = [];
let checks = 0;
function check(where, id, status, body) {
  checks++;
  const { op } = ops.get(id) ?? {};
  if (!op) return failures.push(`${where}: unknown operation ${id}`);
  const response = op.responses[String(status)];
  if (!response) return failures.push(`${where}: ${id} answered ${status}, which is not documented`);
  const schema = response.content?.['application/json']?.schema;
  if (!schema) return;
  const pointer = `#/paths/${ops.get(id).path.replaceAll('~', '~0').replaceAll('/', '~1')}/${ops.get(id).method}/responses/${status}/content/application~1json/schema`;
  const validate = validatorFor(pointer);
  if (!validate(body)) {
    failures.push(`${where}: ${id} ${status} body does not match the schema: ${ajv.errorsText(validate.errors).slice(0, 300)}`);
  }
}

// 1. Recorded examples.
let recorded = 0;
for (const file of readdirSync(new URL('examples/captured/', root))) {
  const id = file.replace(/\.json$/, '');
  if (id === 'gatewayInternal') continue; // not an operation: the gateway refuses internal paths
  for (const c of JSON.parse(readFileSync(new URL(`examples/captured/${file}`, root), 'utf8'))) {
    check(`example ${id}/${c.name}`, id, c.response.status, c.response.body);
    recorded++;
  }
}

// 2. Live calls.
async function signIn(email) {
  const r = await fetch(`${BASE}/api/identity/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`sign-in of ${email}: ${r.status}`);
  return (await r.json()).accessToken;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path, token) {
  await sleep(300); // stay under the rate limit
  const r = await fetch(BASE + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}

const researcher = await signIn('tom.novak@example.org');
const curator = await signIn('anna.weber@example.org');
const results = await get('/api/registry/results?limit=5', researcher);
const shared = await get('/api/registry/registry/results?limit=5', curator);
// The batches of the test data belong to Lea Martin (researcher and curator); Tom has none until he uploads one.
const batchOwner = await signIn('Lea.Martin@Example.org');
const batches = await get('/api/retrieval/batches', batchOwner);
const models = await get('/api/catalog/model-versions?usable=true', researcher);
const ownResult = results.body.items[0];
// The public result of the test data (db/test-data); it is always there.
const PUBLIC_ID = 'exo.test.result-0001';

const live = [
  ['getCurrentUser', '/api/identity/users/me', researcher],
  ['listDatasets', '/api/catalog/datasets', researcher],
  ['listParameters', '/api/catalog/parameters'],
  ['listModelVersions', '/api/catalog/model-versions', researcher],
  ['getModelVersion', `/api/catalog/model-versions/${models.body[0].id}`],
  ['getGrid', '/api/retrieval/grid', researcher],
  ['listSpectra', '/api/retrieval/spectra', researcher],
  ['getJob', `/api/retrieval/jobs/${ownResult.jobId}`, researcher],
  ['getJobSpectrum', `/api/retrieval/jobs/${ownResult.jobId}/spectrum`, researcher],
  ['listBatches', '/api/retrieval/batches', batchOwner],
  ['getBatch', `/api/retrieval/batches/${batches.body[0]?.id}`, batchOwner],
  ['listMyResults', '/api/registry/results?limit=5&order=oldest&inDistribution=true', researcher],
  ['getResult', `/api/registry/results/${ownResult.id}`, researcher],
  ['getPublicResult', `/api/registry/public/results/${PUBLIC_ID}`],
  ['searchRegistry', '/api/registry/registry/results?limit=5&inDistribution=false', curator],
  ['liveness', '/health/live'],
  ['readiness', '/health/ready'],
];
check('live listMyResults', 'listMyResults', results.status, results.body);
check('live searchRegistry', 'searchRegistry', shared.status, shared.body);
for (const [id, path, token] of live) {
  const r = await get(path, token);
  check(`live ${id}`, id, r.status, r.body);
  if (r.status >= 400) failures.push(`live ${id}: answered ${r.status} (${JSON.stringify(r.body).slice(0, 120)})`);
}
// 3. Without a token every protected operation must be refused with 401; with a user who lacks the roles, with 403.
async function send(method, path, token) {
  await sleep(300);
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(BASE + path, { method: method.toUpperCase(), headers, body: method === 'get' ? undefined : '{}' });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}
const fill = (path) => path.replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000000');
let protectedOps = 0;
let roleOps = 0;
for (const [id, { path, method, op }] of ops) {
  if (!path.startsWith('/api/')) continue;
  const roles = op['x-roles'];
  if (roles !== 'public') {
    protectedOps++;
    const r = await send(method, fill(path));
    if (r.status !== 401) failures.push(`no token ${id}: answered ${r.status}, expected 401`);
    check(`no token ${id}`, id, r.status, r.body);
  }
  if (Array.isArray(roles)) {
    const user = !roles.includes('researcher') ? researcher : !roles.includes('curator') ? curator : null;
    if (!user) continue; // allowed for every role
    roleOps++;
    const r = await send(method, fill(path), user);
    if (r.status !== 403) failures.push(`wrong role ${id}: answered ${r.status}, expected 403`);
    check(`wrong role ${id}`, id, r.status, r.body);
  }
}

if (failures.length) {
  console.error(failures.map((f) => `FAIL ${f}`).join('\n'));
  console.error(`${failures.length} of ${checks} checks failed`);
  process.exit(1);
}
console.log(
  `Contract test passed: ${checks} checks match reference/openapi.yaml: ${recorded} recorded answers; ` +
    `${checks - recorded - protectedOps - roleOps} live calls of the GET operations (all ${live.length} of them, plus two list pages); ` +
    `${protectedOps} protected operations refused without a token; ${roleOps} operations refused to a user without the role`,
);
