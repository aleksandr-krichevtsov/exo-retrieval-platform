import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateExportDto, CreateResultDto, MyResultsQueryDto, RegistrySearchDto } from './dto';

/** Input rules of the registry endpoints; query strings arrive as text and are converted (transform: true). */
async function check<T extends object>(cls: new () => T, body: object): Promise<{ problems: string[]; value: T }> {
  const value = plainToInstance(cls, body);
  return {
    problems: (await validate(value, { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property),
    value,
  };
}
const U = '00000000-0000-4000-8000-000000000211';
const H = 'a'.repeat(64);
const result = {
  jobId: U,
  ownerUserId: U,
  modelVersionId: U,
  isInDistribution: true,
  oodScore: 0.5,
  oodThreshold: 3,
  parameters: [{ parameterId: 1, median: 1, ci68Low: 0, ci68High: 2, ci95Low: -1, ci95High: 3 }],
  provenance: {
    spectrumSha256: H,
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: H,
    datasetVersionId: U,
    softwareVersion: 'stub-0.1.0',
    activityStartedAt: '2026-12-05T00:00:00Z',
    activityEndedAt: '2026-12-05T00:00:01Z',
    agentUserId: U,
    agentService: 'retrieval',
  },
};

test('a stored result: valid; negative OOD score, no parameters or a bad checksum are refused', async () => {
  assert.deepEqual((await check(CreateResultDto, result)).problems, []);
  assert.deepEqual((await check(CreateResultDto, { ...result, oodScore: -1, parameters: [] })).problems, [
    'oodScore',
    'parameters',
  ]);
  assert.deepEqual(
    (await check(CreateResultDto, { ...result, provenance: { ...result.provenance, spectrumSha256: 'xyz' } })).problems,
    ['provenance'],
  );
  // US-5.1: a result without the source or the reduction pipeline of its spectrum is refused.
  for (const field of ['spectrumSource', 'reductionPipeline'])
    assert.deepEqual(
      (await check(CreateResultDto, { ...result, provenance: { ...result.provenance, [field]: undefined } })).problems,
      ['provenance'],
    );
  assert.deepEqual((await check(CreateResultDto, { ...result, parameters: [{ parameterId: 'one' }] })).problems, [
    'parameters',
  ]);
});

test('query strings: booleans and numbers are converted; limits are checked', async () => {
  const mine = await check(MyResultsQueryDto, { inDistribution: 'false', order: 'oldest', limit: '5', offset: '10' });
  assert.deepEqual(mine.problems, []);
  assert.equal(mine.value.inDistribution, false);
  assert.equal(mine.value.limit, 5);
  assert.deepEqual((await check(MyResultsQueryDto, { order: 'random', limit: '0', offset: '-1' })).problems, [
    'order',
    'limit',
    'offset',
  ]);
  const search = await check(RegistrySearchDto, {
    q: '0ef5',
    modelVersionId: U,
    inDistribution: 'true',
    parameterId: '2',
    min: '-4.5',
    max: '-3',
    limit: '100',
    offset: '0',
  });
  assert.deepEqual(search.problems, []);
  assert.equal(search.value.inDistribution, true);
  assert.equal(search.value.min, -4.5);
  assert.deepEqual((await check(RegistrySearchDto, { q: '', modelVersionId: 'x', limit: '101' })).problems, [
    'q',
    'modelVersionId',
    'limit',
  ]);
});

test('an export: 1 to 1,000 UUIDs, format csv or json', async () => {
  assert.deepEqual((await check(CreateExportDto, { resultIds: [U], format: 'csv' })).problems, []);
  assert.deepEqual((await check(CreateExportDto, { resultIds: [], format: 'xml' })).problems, ['resultIds', 'format']);
  assert.deepEqual((await check(CreateExportDto, { resultIds: Array(1001).fill(U), format: 'json' })).problems, [
    'resultIds',
  ]);
});
