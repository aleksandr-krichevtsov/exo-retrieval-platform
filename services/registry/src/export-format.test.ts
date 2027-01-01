import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toJson } from './export-format';

const r: any = {
  id: 'r1',
  modelVersionId: 'mv',
  isInDistribution: true,
  oodScore: 1.1,
  parameters: [{ parameterId: 1, median: 1250, ci68Low: 1160, ci68High: 1340, ci95Low: 1080, ci95High: 1430 }],
  provenance: {
    spectrumSha256: 'a'.repeat(64),
    spectrumSource: 'Simulation, test',
    reductionPipeline: 'none',
    targetName: 'WASP-39 b',
    modelArtifactSha256: 'b'.repeat(64),
    datasetVersionId: 'dv',
    softwareVersion: 's',
    activityStartedAt: 't0',
    activityEndedAt: 't1',
    agentUserId: 'u',
    agentService: 'retrieval-service',
  },
};
const meta = new Map([
  [
    'mv',
    {
      model: 'surrogate',
      version: '0.1.0',
      dataset: 'ABC, "test"',
      licence: 'CC-BY-4.0',
      calibrationPassed: true,
      parameterCodes: new Map([[1, 'temperature']]),
    },
  ],
]);

test('CSV has a header, one row per parameter and quotes cells with commas', () => {
  const lines = toCsv([r], meta).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(
    lines[1],
    /^r1,,temperature,1250,1160,1340,1080,1430,true,model-derived \(neural surrogate\),surrogate 0\.1\.0,passed,"ABC, ""test""",/,
  );
});

test('JSON keeps the provenance as entity, activity and agent', () => {
  const [doc] = JSON.parse(toJson([r], meta));
  assert.equal(doc.method, 'model-derived (neural surrogate)');
  assert.deepEqual(Object.keys(doc.provenance), ['entity', 'activity', 'agent']);
  assert.equal(doc.provenance.entity.spectrumSha256, 'a'.repeat(64));
  assert.equal(doc.provenance.entity.modelSha256, 'b'.repeat(64));
  assert.deepEqual(doc.parameters[0].ci95, [1080, 1430]);
});

test('CSV writes times in ISO 8601 (UTC), not in the server locale', () => {
  const dated = { ...r, provenance: { ...r.provenance, activityEndedAt: new Date('2026-11-24T17:08:29.587Z') } };
  const row = toCsv([dated], meta).trim().split('\n')[1];
  assert.ok(row.includes(',2026-11-24T17:08:29.587Z,'), row);
});

test('exports carry the source, reduction pipeline and target of the spectrum; typed text is never a formula', () => {
  const [head, row] = toCsv([r], meta).trim().split('\n');
  assert.ok(head.endsWith(',run_ended_at,target,spectrum_source,reduction_pipeline'), head);
  assert.ok(row.endsWith(',WASP-39 b,"Simulation, test",none'), row);
  const { entity } = JSON.parse(toJson([r], meta))[0].provenance;
  assert.equal(entity.source, 'Simulation, test');
  assert.equal(entity.reductionPipeline, 'none');
  assert.equal(entity.target, 'WASP-39 b');
  const hostile = {
    ...r,
    provenance: { ...r.provenance, targetName: '=1+1', spectrumSource: '@x', reductionPipeline: '-2' },
  };
  assert.ok(toCsv([hostile], meta).trim().endsWith(",'=1+1,'@x,'-2"));
  const broken = { ...r, provenance: { ...r.provenance, targetName: 'x\r=1+1' } };
  assert.ok(toCsv([broken], meta).includes(',"x\r=1+1",'), 'a carriage return does not start a new row');
});

test('CSV and JSON exports keep the demonstration-values mark for inference stub results', () => {
  const stubResult = { ...r, provenance: { ...r.provenance, softwareVersion: 'stub-0.1.0' } };
  const csvLines = toCsv([stubResult], meta).trim().split('\n');
  assert.match(csvLines[1], /,demonstration values \(inference stub; not a scientific result\),/);
  assert.doesNotMatch(csvLines[1], /model-derived \(neural surrogate\)/);
  const [doc] = JSON.parse(toJson([stubResult], meta));
  assert.equal(doc.method, 'demonstration values (inference stub; not a scientific result)');
});
