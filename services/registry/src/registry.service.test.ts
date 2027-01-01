import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Cache } from '@exo/common';
import { RegistryController } from './registry.controller';
import { RegistryService } from './registry.service';

/*
 * Business rules of the registry over a fake repository and catalog: who sees which result, sharing, the public page
 * without personal data, and the export rules (terms of the training data, one answer for private and unknown IDs).
 */
/** A working in-memory stand-in for Redis (the Redis client is tested in common/src/cache.test.ts). */
function memoryStore() {
  const data = new Map<string, string>();
  return {
    isReady: true,
    data,
    get: async (k: string) => data.get(k) ?? null,
    set: async (k: string, v: string) => data.set(k, v),
    del: async (keys: string[]) => keys.filter((k) => data.delete(k)).length,
  };
}

const TOM = { userId: 'u-tom', roles: ['researcher'] } as never;
const ANNA = { userId: 'u-anna', roles: ['curator'] } as never;
const OTHER = { userId: 'u-other', roles: ['researcher'] } as never;

function result(id: string, owner: string, visibility: string, mv = 'mv-open') {
  return {
    id,
    jobId: `job-${id}`,
    ownerUserId: owner,
    modelVersionId: mv,
    isInDistribution: true,
    oodScore: 0.5,
    oodThreshold: 3,
    visibility,
    publicIdentifier: visibility === 'public' ? `exo.${id}` : undefined,
    createdAt: new Date(0),
    parameters: [{ parameterId: 1, median: 1, ci68Low: 0, ci68High: 2, ci95Low: -1, ci95High: 3 }],
    provenance: {
      spectrumSha256: 'a',
      spectrumSource: 'Simulation',
      reductionPipeline: 'none',
      modelArtifactSha256: 'b',
      datasetVersionId: 'd',
      softwareVersion: 'stub-0.1.0',
      activityStartedAt: 's',
      activityEndedAt: 'e',
      agentUserId: owner,
      agentService: 'retrieval',
    },
  };
}

function setup(opts: { catalogDown?: boolean; store?: ReturnType<typeof memoryStore> } = {}) {
  const rows = new Map([
    ['r-private', result('r-private', 'u-tom', 'private')],
    ['r-shared', result('r-shared', 'u-tom', 'shared')],
    ['r-public', result('r-public', 'u-tom', 'public')],
    ['r-closed', result('r-closed', 'u-tom', 'shared', 'mv-closed')],
  ]);
  const exports: unknown[][] = [];
  const repo = {
    create: async () => 'new-id',
    load: async (ids: string[]) =>
      ids
        .map((i) => rows.get(i))
        .filter(Boolean)
        .map((r) => structuredClone(r)),
    idsOfOwner: async (owner: string) => {
      const ids = [...rows.values()].filter((r) => r.ownerUserId === owner).map((r) => r.id);
      return { total: ids.length, ids };
    },
    idByPublicIdentifier: async (pid: string) => [...rows.values()].find((r) => r.publicIdentifier === pid)?.id,
    visibilityOfJob: async (job: string) => [...rows.values()].find((r) => r.jobId === job)?.visibility,
    share: async (id: string) => {
      rows.get(id)!.visibility = 'shared';
    },
    searchShared: async () => {
      const ids = [...rows.values()].filter((r) => r.visibility !== 'private').map((r) => r.id);
      return { total: ids.length, ids };
    },
    recordExport: async (...a: unknown[]) => {
      exports.push(a);
      // as the SQL does: included shared results become public and get an identifier
      for (const id of a[2] as string[]) {
        const r = rows.get(id)!;
        if (r.visibility === 'shared') Object.assign(r, { visibility: 'public', publicIdentifier: `exo.${id}` });
      }
      return 'export-1';
    },
  };
  const terms = (open: boolean) => ({
    model: 'surrogate',
    version: '1',
    calibrationPassed: true,
    parameters: [{ id: 1, code: 'temperature' }],
    trainedOn: {
      name: open ? 'ABC' : 'ADC 2025',
      licence: { code: open ? 'CC-BY-4.0' : 'CC-BY-NC-4.0' },
      derivedExportAllowed: open,
    },
  });
  const catalog = {
    modelVersion: async (id: string) => {
      if (opts.catalogDown) throw new Error('down');
      return terms(id === 'mv-open');
    },
  };
  const invalidated: string[] = [];
  const cache = new Cache('registry', opts.store ?? null);
  if (!opts.store)
    cache.invalidate = async (area: string, ...ids: string[]) => {
      invalidated.push(`${area}:${ids.join(',')}`);
    };
  const service = new RegistryService(repo as never, catalog as never, cache);
  return { service, controller: new RegistryController(service), rows, exports, invalidated, repo };
}

test('the owner sees every own result; a curator only shared ones; other users none (404, not 403)', async () => {
  const { controller } = setup();
  assert.equal((await controller.get(TOM, 'r-private')).id, 'r-private');
  assert.equal((await controller.get(ANNA, 'r-shared')).id, 'r-shared');
  await assert.rejects(controller.get(ANNA, 'r-private'), NotFoundException);
  await assert.rejects(controller.get(OTHER, 'r-shared'), NotFoundException);
  await assert.rejects(controller.get(OTHER, 'r-private'), NotFoundException);
  await assert.rejects(controller.get(TOM, 'r-unknown'), NotFoundException);
  const mine = await controller.mine(TOM, { order: 'newest', limit: 20, offset: 0 } as never);
  assert.equal(mine.total, 4);
  assert.ok(
    mine.items.every((r) => !('ownerUserId' in r)),
    'the owner ID is not in any answer',
  );
});

test('sharing: only the owner, once; the cached visibility of the job is invalidated', async () => {
  const { controller, invalidated, rows } = setup();
  await assert.rejects(controller.share(OTHER, 'r-private'), NotFoundException);
  const shared = await controller.share(TOM, 'r-private');
  assert.equal(shared.visibility, 'shared');
  assert.deepEqual(invalidated, ['visibility:job-r-private']);
  await controller.share(TOM, 'r-private'); // already shared: nothing changes, nothing invalidated
  assert.equal(invalidated.length, 1);
  assert.equal(rows.get('r-private')!.visibility, 'shared');
});

test('public page: found by its identifier, without the user ID; unknown is 404', async () => {
  const { controller } = setup();
  const page = await controller.getPublic('exo.r-public');
  assert.equal(page.id, 'r-public');
  assert.equal((page.provenance as { agentUserId?: string }).agentUserId, undefined);
  await assert.rejects(controller.getPublic('exo.none'), NotFoundException);
});

test('visibility of a job for the retrieval service; internal create; curator search', async () => {
  const { controller } = setup();
  assert.deepEqual(await controller.visibilityOfJob('job-r-shared'), { visibility: 'shared' });
  await assert.rejects(controller.visibilityOfJob('job-none'), NotFoundException);
  assert.deepEqual(await controller.create({} as never), { id: 'new-id' });
  const found = await controller.search({ limit: 20, offset: 0 } as never);
  assert.ok(found.items.every((r) => r.visibility !== 'private'));
});

test('export: allowed terms are exported, forbidding terms are refused with the reason, the rest still exported', async () => {
  const { controller, exports } = setup();
  const csv = await controller.export(ANNA, { resultIds: ['r-shared', 'r-closed', 'r-shared'], format: 'csv' });
  assert.deepEqual(csv.included, ['r-shared']);
  assert.equal(csv.refused[0].resultId, 'r-closed');
  assert.match(csv.refused[0].reason, /CC-BY-NC-4\.0.*do not allow/);
  assert.equal(csv.mediaType, 'text/csv');
  assert.match(csv.content!, /^result_id,/);
  assert.equal(
    (await controller.export(ANNA, { resultIds: ['r-public'], format: 'json' })).mediaType,
    'application/json',
  );
  const none = await controller.export(ANNA, { resultIds: ['r-closed'], format: 'csv' });
  assert.deepEqual(none.included, []);
  assert.equal(none.content, undefined);
  assert.equal(exports.length, 3, 'every export, also a refused one, is recorded');
});

test('export: private and unknown IDs get the same 404; a catalog outage exports nothing (503)', async () => {
  const { controller } = setup();
  const a = await controller.export(ANNA, { resultIds: ['r-private'], format: 'csv' }).catch((e) => e);
  const b = await controller.export(ANNA, { resultIds: ['r-unknown'], format: 'csv' }).catch((e) => e);
  assert.ok(a instanceof NotFoundException && b instanceof NotFoundException);
  assert.equal(a.message, b.message);
  await assert.rejects(
    setup({ catalogDown: true }).controller.export(ANNA, { resultIds: ['r-shared'], format: 'csv' }),
    ServiceUnavailableException,
  );
});

test('export makes each exported result public with an identifier; refused results stay as they were (US-6.3)', async () => {
  const { controller, rows, invalidated } = setup();
  await assert.rejects(controller.getPublic('exo.r-shared'), NotFoundException);
  const out = await controller.export(ANNA, { resultIds: ['r-shared', 'r-closed'], format: 'json' });
  const [doc] = JSON.parse(out.content!);
  assert.equal(doc.publicIdentifier, 'exo.r-shared');
  assert.equal((await controller.getPublic('exo.r-shared')).id, 'r-shared');
  assert.equal(rows.get('r-closed')!.visibility, 'shared');
  assert.deepEqual(invalidated, ['visibility:job-r-shared']);
});

test('with a cache: the public page is read from the database once; "not found" is not cached', async () => {
  const store = memoryStore();
  const { controller, repo } = setup({ store });
  let loads = 0;
  const load = repo.load;
  repo.load = async (ids: string[]) => {
    loads++;
    return load(ids);
  };
  await controller.getPublic('exo.r-public');
  await new Promise((r) => setTimeout(r, 5));
  await controller.getPublic('exo.r-public');
  assert.equal(loads, 1);
  assert.ok(store.data.has('exo:registry:public-result:exo.r-public'));
  await assert.rejects(controller.getPublic('exo.none'), NotFoundException);
  assert.ok(!store.data.has('exo:registry:public-result:exo.none'));
});

test('with a cache: sharing removes the cached visibility of the job, so the next read sees "shared"', async () => {
  const store = memoryStore();
  const { controller } = setup({ store });
  assert.deepEqual(await controller.visibilityOfJob('job-r-private'), { visibility: 'private' });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(store.data.has('exo:registry:visibility:job-r-private'));
  await controller.share(TOM, 'r-private');
  assert.ok(!store.data.has('exo:registry:visibility:job-r-private'), 'share() deleted the cached entry');
  assert.deepEqual(await controller.visibilityOfJob('job-r-private'), { visibility: 'shared' });
});
