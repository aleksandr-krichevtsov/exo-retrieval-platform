import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  MODEL_VERSION,
  RunningService,
  SKIP,
  USERS,
  call,
  startInProcess,
  tokenFor,
  useServiceEnv,
} from '@exo/common/dist/testing/integration';

/**
 * Integration: the registry with its real database role, the catalog (export terms) started in the same process,
 * RabbitMQ (its consumer starts with the app) and, when REDIS_URL is set, the cache.
 */
describe('registry service (integration)', { skip: SKIP }, () => {
  let catalog: RunningService;
  let registry: RunningService;
  const internal = () => ({ 'x-internal-token': process.env.INTERNAL_TOKEN! });
  const result = (jobId: string, ownerUserId: string) => ({
    jobId,
    ownerUserId,
    modelVersionId: MODEL_VERSION.usable,
    isInDistribution: true,
    oodScore: 0.8,
    oodThreshold: 3,
    parameters: [{ parameterId: 1, median: 1200, ci68Low: 1100, ci68High: 1300, ci95Low: 1000, ci95High: 1400 }],
    provenance: {
      spectrumSha256: createHash('sha256').update(jobId).digest('hex'),
      spectrumSource: 'Simulation, integration test',
      reductionPipeline: 'none: forward model',
      targetName: 'Int-Test 1 b',
      modelArtifactSha256: 'a'.repeat(64),
      datasetVersionId: '00000000-0000-4000-8000-000000000111',
      softwareVersion: 'stub-0.1.0',
      activityStartedAt: '2026-12-05T10:00:00.000Z',
      activityEndedAt: '2026-12-05T10:00:01.000Z',
      agentUserId: ownerUserId,
      agentService: 'retrieval',
    },
  });

  before(async () => {
    useServiceEnv('catalog');
    const catalogModule = await import(join(__dirname, '..', '..', 'catalog', 'dist', 'app.module'));
    catalog = await startInProcess(catalogModule.AppModule, 'catalog');
    process.env.CATALOG_URL = catalog.url;
    useServiceEnv('registry');
    const { AppModule } = await import('./app.module');
    registry = await startInProcess(AppModule, 'registry');
  });
  after(async () => {
    await registry?.close();
    await catalog?.close();
  });

  test('internal store is idempotent per job and needs the internal token', async () => {
    const jobId = randomUUID();
    assert.equal((await call(`${registry.url}/internal/results`, { body: result(jobId, USERS.tom.id) })).status, 403);
    const first = await call(`${registry.url}/internal/results`, {
      body: result(jobId, USERS.tom.id),
      headers: internal(),
    });
    const again = await call(`${registry.url}/internal/results`, {
      body: result(jobId, USERS.tom.id),
      headers: internal(),
    });
    assert.equal(first.status, 201);
    assert.equal(again.body.id, first.body.id);
    const invalid = await call(`${registry.url}/internal/results`, {
      body: { ...result(randomUUID(), USERS.tom.id), parameters: [] },
      headers: internal(),
    });
    assert.equal(invalid.status, 400);
  });

  test('a private result: owner sees it, curators do not, until the owner shares it (visibility cached and invalidated)', async () => {
    const jobId = randomUUID();
    const {
      body: { id },
    } = await call(`${registry.url}/internal/results`, { body: result(jobId, USERS.tom.id), headers: internal() });
    const tom = tokenFor(USERS.tom);
    const anna = tokenFor(USERS.anna);
    assert.equal((await call(`${registry.url}/results/${id}`, { token: tom })).status, 200);
    assert.equal((await call(`${registry.url}/results/${id}`, { token: anna })).status, 404);
    const vis = () => call(`${registry.url}/internal/results/by-job/${jobId}/visibility`, { headers: internal() });
    assert.equal((await vis()).body.visibility, 'private');
    assert.equal((await vis()).body.visibility, 'private'); // second read from the cache when Redis is on
    assert.equal(
      (await call(`${registry.url}/results/${id}/share`, { method: 'POST', token: anna })).status,
      404,
      'only the owner shares',
    );
    const shared = await call(`${registry.url}/results/${id}/share`, { method: 'POST', token: tom });
    assert.equal(shared.body.visibility, 'shared');
    assert.equal((await vis()).body.visibility, 'shared', 'the cached visibility was invalidated');
    assert.equal((await call(`${registry.url}/results/${id}`, { token: anna })).status, 200);
    assert.equal(
      (await call(`${registry.url}/internal/results/by-job/${randomUUID()}/visibility`, { headers: internal() }))
        .status,
      404,
    );
  });

  test('my results page, the public page without the owner, and the curator search', async () => {
    const mine = await call(`${registry.url}/results?limit=5&order=oldest`, { token: tokenFor(USERS.tom) });
    assert.equal(mine.status, 200);
    assert.ok(mine.body.total >= mine.body.items.length && mine.body.items.length <= 5);
    assert.ok(mine.body.items.every((r: Record<string, unknown>) => !('ownerUserId' in r)));
    const page = await call(`${registry.url}/public/results/exo.test.result-0001`);
    assert.equal(page.status, 200);
    assert.equal(page.body.provenance.agentUserId, undefined);
    assert.equal((await call(`${registry.url}/public/results/exo.test.result-0001`)).status, 200); // cached copy
    assert.equal((await call(`${registry.url}/public/results/no-such-page`)).status, 404);
    const search = await call(`${registry.url}/registry/results?inDistribution=true&limit=3`, {
      token: tokenFor(USERS.anna),
    });
    assert.equal(search.status, 200);
    assert.ok(
      search.body.items.every(
        (r: { visibility: string; isInDistribution: boolean }) => r.visibility !== 'private' && r.isInDistribution,
      ),
    );
    assert.equal((await call(`${registry.url}/registry/results`, { token: tokenFor(USERS.tom) })).status, 403);
    assert.equal((await call(`${registry.url}/registry/results?limit=0`, { token: tokenFor(USERS.anna) })).status, 400);
  });

  test('search by target; export gives a public page that needs no sign-in (US-5.2, US-6.3)', async () => {
    const tom = tokenFor(USERS.tom);
    const anna = tokenFor(USERS.anna);
    const {
      body: { id },
    } = await call(`${registry.url}/internal/results`, {
      body: result(randomUUID(), USERS.tom.id),
      headers: internal(),
    });
    await call(`${registry.url}/results/${id}/share`, { method: 'POST', token: tom });
    const find = async (target: string) =>
      (
        await call(`${registry.url}/registry/results?limit=100&target=${encodeURIComponent(target)}`, { token: anna })
      ).body.items.map((r: { id: string }) => r.id);
    assert.ok((await find('int-test')).includes(id), 'prefix, any letter case');
    assert.deepEqual(await find('no such target'), []);
    assert.deepEqual(await find('%'), [], '% is not a wildcard');
    const out = await call(`${registry.url}/exports`, { token: anna, body: { resultIds: [id], format: 'json' } });
    assert.equal(out.status, 201);
    assert.deepEqual(out.body.included, [id]);
    const pid = JSON.parse(out.body.content)[0].publicIdentifier;
    assert.equal(pid, `exo.${id}`);
    const page = await call(`${registry.url}/public/results/${pid}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.visibility, 'public');
    assert.equal(page.body.provenance.targetName, 'Int-Test 1 b');
    assert.equal(page.body.provenance.spectrumSource, 'Simulation, integration test');
    assert.equal(page.body.provenance.agentUserId, undefined);
    // a second export keeps the identifier
    const again = await call(`${registry.url}/exports`, { token: anna, body: { resultIds: [id], format: 'json' } });
    assert.equal(JSON.parse(again.body.content)[0].publicIdentifier, pid);
  });

  test('export of shared results as CSV and JSON; private or unknown IDs are refused with one answer', async () => {
    const anna = tokenFor(USERS.anna);
    const search = await call(`${registry.url}/registry/results?limit=2`, { token: anna });
    const ids = search.body.items.map((r: { id: string }) => r.id);
    const csv = await call(`${registry.url}/exports`, { token: anna, body: { resultIds: ids, format: 'csv' } });
    assert.equal(csv.status, 201);
    assert.equal(csv.body.included.length + csv.body.refused.length, ids.length);
    if (csv.body.included.length) assert.match(csv.body.content, /^result_id,/);
    const json = await call(`${registry.url}/exports`, { token: anna, body: { resultIds: ids, format: 'json' } });
    assert.equal(json.status, 201);
    const {
      body: { id: privateId },
    } = await call(`${registry.url}/internal/results`, {
      body: result(randomUUID(), USERS.tom.id),
      headers: internal(),
    });
    const refusedPrivate = await call(`${registry.url}/exports`, {
      token: anna,
      body: { resultIds: [privateId], format: 'csv' },
    });
    const refusedUnknown = await call(`${registry.url}/exports`, {
      token: anna,
      body: { resultIds: [randomUUID()], format: 'csv' },
    });
    assert.equal(refusedPrivate.status, 404);
    assert.equal(refusedPrivate.body.message, refusedUnknown.body.message);
  });
});
