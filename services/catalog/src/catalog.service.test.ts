import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { Cache } from '@exo/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

/** The catalog's business layer and controller over a fake repository (the cache itself: common/src/cache.test.ts). */
function setup() {
  const calls: string[] = [];
  const mv = { id: 'mv-1', stage: 2 };
  const repo = {
    datasets: async () => {
      calls.push('datasets');
      return [{ code: 'abc' }];
    },
    parameters: async () => {
      calls.push('parameters');
      return [{ code: 'log_h2o' }];
    },
    modelVersions: async (f: { id?: string; usable?: boolean }) => {
      calls.push(`modelVersions:${JSON.stringify(f)}`);
      return f.id === 'missing' ? [] : [mv];
    },
  };
  const service = new CatalogService(repo as never, new Cache('catalog', null));
  return { service, controller: new CatalogController(service), calls, mv };
}

test('the controller passes the requests to the service, which reads the repository', async () => {
  const { controller, calls, mv } = setup();
  assert.deepEqual(await controller.datasets(), [{ code: 'abc' }]);
  assert.deepEqual(await controller.parameters(), [{ code: 'log_h2o' }]);
  assert.deepEqual(await controller.modelVersions({ usable: true }), [mv]);
  assert.deepEqual(await controller.modelVersions({}), [mv]);
  assert.deepEqual(await controller.modelVersion('mv-1'), mv);
  assert.deepEqual(calls, [
    'datasets',
    'parameters',
    'modelVersions:{"usable":true}',
    'modelVersions:{}',
    'modelVersions:{"id":"mv-1"}',
  ]);
});

test('an unknown model version is 404', async () => {
  const { service } = setup();
  await assert.rejects(service.modelVersion('missing'), NotFoundException);
});
