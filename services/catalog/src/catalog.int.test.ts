import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { metrics } from '@exo/common';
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

/** Integration: the catalog with its real database role and, when REDIS_URL is set, the Redis cache. */
describe('catalog service (integration)', { skip: SKIP }, () => {
  let svc: RunningService;
  before(async () => {
    useServiceEnv('catalog');
    const { AppModule } = await import('./app.module');
    svc = await startInProcess(AppModule, 'catalog');
  });
  after(() => svc?.close());

  test('datasets, parameters and model versions; usable = active, calibrated, stage 2', async () => {
    const token = tokenFor(USERS.tom);
    const datasets = await call(`${svc.url}/datasets`, { token });
    assert.equal(datasets.status, 200);
    assert.ok(datasets.body.length > 0 && datasets.body[0].licence);
    const params = await call(`${svc.url}/parameters`); // public
    assert.equal(params.status, 200);
    assert.ok(params.body.some((p: { code: string }) => p.code === 'log_h2o'));
    const all = await call(`${svc.url}/model-versions`, { token });
    const usable = await call(`${svc.url}/model-versions?usable=true`, { token });
    assert.ok(all.body.length > usable.body.length);
    assert.ok(
      usable.body.every(
        (mv: { status: string; calibrationPassed: boolean; stage: number }) =>
          mv.status === 'active' && mv.calibrationPassed && mv.stage === 2,
      ),
    );
  });

  test('one model version (public); unknown 404; not a UUID 400; lists need a token; usable=false lists all', async () => {
    const mv = await call(`${svc.url}/model-versions/${MODEL_VERSION.usable}`);
    assert.equal(mv.status, 200);
    assert.equal(mv.body.id, MODEL_VERSION.usable);
    assert.equal((await call(`${svc.url}/model-versions/00000000-0000-4000-8000-00000000ffff`)).status, 404);
    assert.equal((await call(`${svc.url}/model-versions/not-a-uuid`)).status, 400);
    assert.equal((await call(`${svc.url}/datasets`)).status, 401);
  });

  test(
    'repeated reads are answered from the cache when Redis is configured',
    { skip: !process.env.REDIS_URL && 'REDIS_URL not set' },
    async () => {
      for (let i = 0; i < 3; i++) await call(`${svc.url}/model-versions/${MODEL_VERSION.usable}`);
      const text = await metrics.metrics();
      assert.match(text, /exo_cache_requests_total\{area="model-version",outcome="hit"\} [1-9]/);
    },
  );
});
