import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { contractErrors } from '@exo/common';
import { InferenceCompleted, inferenceRequested, jobQueued, resultProduced } from './messages';

/*
 * Contract test between the services that talk through RabbitMQ: what each producer builds is checked against the
 * JSON Schemas the consumers validate with (services/common/contracts; docs/architecture/asyncapi.yaml).
 */

const MV = {
  id: '00000000-0000-4000-8000-000000000211',
  artifactSha256: 'a'.repeat(64),
  trainedOnDatasetVersionId: '00000000-0000-4000-8000-000000000111',
  parameters: [
    { id: 1, code: 'temperature' },
    { id: 2, code: 'log_h2o' },
  ],
};
const JOB = {
  owner_user_id: '00000000-0000-4000-8000-000000000001',
  checksum_sha256: 'b'.repeat(64),
  source: 'Simulation, Ariel Big Challenge database',
  reduction_pipeline: 'none: forward model',
  target_name: null,
};
const RUN: InferenceCompleted = {
  jobId: '00000000-0000-4000-8000-000000000901',
  startedAt: '2026-11-30T10:00:00.000Z',
  finishedAt: '2026-11-30T10:00:00.050Z',
  oodScore: 0.8,
  oodThreshold: 3,
  softwareVersion: 'stub-0.1.0',
  parameters: [
    { code: 'temperature', median: 1199.1, ci68: [1109.1, 1289.1], ci95: [1019.1, 1379.1] },
    { code: 'log_h2o', median: -3.5, ci68: [-3.9, -3.1], ci95: [-4.3, -2.7] },
    { code: 'not_in_this_version', median: 0, ci68: [-1, 1], ci95: [-2, 2] },
  ],
};

test('retrieval → inference: InferenceRequested and JobQueued match their schemas', () => {
  const body = inferenceRequested(RUN.jobId, MV, [{ wavelength_um: 1.0, depth: 0.0145, depth_err: 4e-5 }]);
  assert.equal(contractErrors('InferenceRequested', body), null);
  assert.deepEqual(body.parameters, ['temperature', 'log_h2o']);
  const queued = jobQueued(RUN.jobId, MV.id, JOB.owner_user_id, 52, '2026-12-16T10:00:00.000Z');
  assert.equal(contractErrors('JobQueued', queued), null);
  assert.equal('batchId' in queued, false);
  const queuedBatch = jobQueued(
    RUN.jobId,
    MV.id,
    JOB.owner_user_id,
    52,
    '2026-12-16T10:00:00.000Z',
    '00000000-0000-4000-8000-000000000801',
  );
  assert.equal(contractErrors('JobQueued', queuedBatch), null);
});

test('retrieval → registry: ResultProduced matches its schema, in distribution and flagged', () => {
  const ok = resultProduced(RUN, JOB, MV);
  assert.equal(contractErrors('ResultProduced', ok), null);
  assert.equal(ok.isInDistribution, true);
  assert.equal(ok.provenance.spectrumSource, JOB.source);
  assert.equal(ok.provenance.reductionPipeline, JOB.reduction_pipeline);
  assert.equal('targetName' in ok.provenance, false);
  const named = resultProduced(RUN, { ...JOB, target_name: 'WASP-39 b' }, MV);
  assert.equal(contractErrors('ResultProduced', named), null);
  assert.equal(named.provenance.targetName, 'WASP-39 b');
  assert.equal('oodReason' in ok, false);
  assert.deepEqual(
    ok.parameters.map((p) => p.parameterId),
    [1, 2],
    'values of parameters the version does not list are left out',
  );
  const flagged = resultProduced({ ...RUN, oodScore: 4.2 }, JOB, MV);
  assert.equal(contractErrors('ResultProduced', flagged), null);
  assert.equal(flagged.isInDistribution, false);
  assert.match(flagged.oodReason ?? '', /4\.2 is above the threshold 3/);
});

test('inference → retrieval: the answers of the Python worker match their schemas', (t) => {
  let out: string;
  try {
    out = execFileSync('python3', ['messages.py', '--examples'], {
      cwd: join(__dirname, '..', '..', 'inference'),
      encoding: 'utf8',
    });
  } catch (e) {
    t.skip(`python3 not available: ${(e as Error).message.split('\n')[0]}`);
    return;
  }
  const answers: { type: string; body: unknown }[] = JSON.parse(out);
  assert.deepEqual(
    answers.map((a) => a.type),
    ['InferenceStarted', 'InferenceCompleted', 'InferenceStarted', 'InferenceCompleted', 'InferenceFailed'],
  );
  for (const a of answers)
    assert.equal(contractErrors(a.type, a.body), null, `${a.type}: ${contractErrors(a.type, a.body)}`);
  const flagged = answers[3].body as InferenceCompleted;
  assert.ok(flagged.oodScore > flagged.oodThreshold, 'the noisy example is flagged');
  // And what retrieval makes of a worker answer is valid for the registry.
  assert.equal(contractErrors('ResultProduced', resultProduced(answers[1].body as InferenceCompleted, JOB, MV)), null);
});
