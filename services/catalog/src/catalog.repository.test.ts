import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { CatalogRepository } from './catalog.repository';
import { ModelVersionQuery } from './dto';

const DATASET = {
  dataset_id: 'd1',
  code: 'abc',
  name: 'Atmospheric Big Challenge (ABC) database',
  source_url: 'https://zenodo.org/records/6770103',
  redistribution_allowed: true,
  derived_export_allowed: true,
  terms_note: null,
  licence_code: 'CC-BY-4.0',
  licence_name: 'Creative Commons Attribution 4.0',
  licence_url: 'https://creativecommons.org/licenses/by/4.0/',
  commercial_use_allowed: true,
};
const VERSION = (id: string) => ({
  model_version_id: id,
  model: 'surrogate',
  stage: 2,
  version_label: '0.1.0',
  status: 'active',
  calibration_passed: true,
  artifact_sha256: 'a'.repeat(64),
  trained_on_dataset_version_id: 'dv1',
  dataset_id: 'd1',
  dataset_version_label: '2022',
});

/** Repository over a fake database that records the SQL and answers by the table queried. */
function repo(versions: unknown[], params: unknown[]) {
  const sql: { q: string; args: unknown[] }[] = [];
  const db = {
    query: async (q: string, args: unknown[] = []) => {
      sql.push({ q, args });
      if (q.includes('FROM catalog.model_versions')) return versions;
      if (q.includes('FROM catalog.model_version_parameters')) return params;
      if (q.includes('FROM catalog.datasets')) return [DATASET];
      return [];
    },
  };
  const parameters = {
    find: async () => [{ id: 1, code: 'temperature', name: 'Atmospheric temperature', unit: 'K', description: null }],
  };
  return { r: new CatalogRepository(db as never, parameters as never), sql };
}

test('usable model versions: active, calibration passed and stage 2 (atmospheric retrieval) are all required', async () => {
  const { r, sql } = repo([], []);
  await r.modelVersions({ usable: true });
  const q = sql[0].q;
  assert.match(q, /s\.code = \$1/);
  assert.match(q, /mv\.calibration_passed/);
  assert.match(q, /m\.stage = \$2/);
  assert.deepEqual(sql[0].args, ['active', 2]);
});

test('without the filter no condition is added; with an ID the ID is a bound parameter, not text in the SQL', async () => {
  const { r, sql } = repo([], []);
  await r.modelVersions({});
  assert.doesNotMatch(sql[0].q, /WHERE/);
  await r.modelVersions({ id: "x' OR '1'='1" });
  assert.match(sql[1].q, /mv\.model_version_id = \$1/);
  assert.deepEqual(sql[1].args, ["x' OR '1'='1"]);
});

test('each model version gets only its own parameters and its training dataset with the licence terms', async () => {
  const { r } = repo(
    [VERSION('v1'), VERSION('v2')],
    [
      { model_version_id: 'v1', parameter_id: 1, code: 'temperature', name: 'Atmospheric temperature', unit: 'K' },
      { model_version_id: 'v2', parameter_id: 2, code: 'log_h2o', name: 'Water abundance', unit: 'log10 mixing ratio' },
    ],
  );
  const [v1, v2] = await r.modelVersions({});
  assert.deepEqual(
    v1.parameters.map((p) => p.code),
    ['temperature'],
  );
  assert.deepEqual(
    v2.parameters.map((p) => p.code),
    ['log_h2o'],
  );
  assert.equal(v1.trainedOn.licence.code, 'CC-BY-4.0');
  assert.equal(v1.trainedOn.derivedExportAllowed, true);
  assert.equal(v1.trainedOn.termsNote, undefined);
});

test('the query parameter usable=true is read as a boolean, anything else as false', () => {
  const q = (v: unknown) => plainToInstance(ModelVersionQuery, { usable: v }).usable;
  assert.equal(q('true'), true);
  assert.equal(q(true), true);
  assert.equal(q('false'), false);
  assert.equal(q('yes'), false);
});

test('parameters come from the ParameterEntity repository, in ID order', async () => {
  const { r } = repo([], []);
  assert.deepEqual(await r.parameters(), [{ id: 1, code: 'temperature', name: 'Atmospheric temperature', unit: 'K' }]);
});
