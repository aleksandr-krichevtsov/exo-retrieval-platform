import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBatchDto, CreateJobDto } from './dto';

/** Input rules of the retrieval endpoints (the same pipe options as bootstrap.ts: whitelist, forbid unknown fields). */
async function problems(cls: new () => object, body: object): Promise<string[]> {
  return (await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true })).map(
    (e) => e.property,
  );
}
const U = '00000000-0000-4000-8000-000000000211';

test('a job needs two UUIDs and nothing else', async () => {
  assert.deepEqual(await problems(CreateJobDto, { spectrumId: U, modelVersionId: U }), []);
  assert.deepEqual(await problems(CreateJobDto, { spectrumId: 'x', modelVersionId: 1 }), [
    'spectrumId',
    'modelVersionId',
  ]);
  assert.deepEqual(await problems(CreateJobDto, { spectrumId: U, modelVersionId: U, status: 'succeeded' }), ['status']);
});

test('a batch needs a non-blank label and 1 to 1,000 spectrum UUIDs', async () => {
  assert.deepEqual(await problems(CreateBatchDto, { label: 'Survey', spectrumIds: [U], modelVersionId: U }), []);
  assert.deepEqual(await problems(CreateBatchDto, { label: '   ', spectrumIds: [], modelVersionId: U }), [
    'label',
    'spectrumIds',
  ]);
  assert.deepEqual(
    await problems(CreateBatchDto, { label: 'x'.repeat(121), spectrumIds: ['nope'], modelVersionId: U }),
    ['label', 'spectrumIds'],
  );
  assert.deepEqual(
    await problems(CreateBatchDto, { label: 'L', spectrumIds: Array(1001).fill(U), modelVersionId: U }),
    ['spectrumIds'],
  );
});
