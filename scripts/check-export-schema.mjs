#!/usr/bin/env node
// Checks JSON export records against the published schema docs/api/export/export-record.schema.json (KPI K4).
//
//   node scripts/check-export-schema.mjs <file>
//       <file> holds the answer of POST /api/registry/exports with format json ({ included, refused, content }).
//   node scripts/check-export-schema.mjs --from-code services/registry/dist/export-format.js
//       runs the registry's own JSON writer (toJson, compiled) on sample results — with and without the optional fields,
//       flagged and not flagged — and checks what it writes. CI job `node` runs this after the build, so the schema
//       cannot drift from the code without a red build.
// Exit 0 when there is at least one record and every record is valid; 1 otherwise.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { validate } from './lib/json-schema-lite.mjs';
import { SCHEMA_PATH } from './measure-kpi.mjs';

function sampleRecords(modulePath) {
  const { toJson } = createRequire(import.meta.url)(resolve(modulePath));
  const base = {
    id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b', jobId: '4a3b2c1d-6e5f-4a7b-8c9d-0e1f2a3b4c5d', modelVersionId: 'mv',
    isInDistribution: true, oodScore: 0.42,
    parameters: [
      { parameterId: 1, median: -4.1, ci68Low: -4.4, ci68High: -3.8, ci95Low: -4.9, ci95High: -3.3 },
      { parameterId: 2, median: 1200, ci68Low: 1100, ci68High: 1300, ci95Low: 950, ci95High: 1450 },
    ],
    provenance: {
      spectrumSha256: 'a'.repeat(64), spectrumSource: 'Simulation', reductionPipeline: 'none', modelArtifactSha256: 'b'.repeat(64), datasetVersionId: '5b4c3d2e-7f6a-4b8c-9d0e-1f2a3b4c5d6e',
      softwareVersion: 'inference 1.0.0', activityStartedAt: new Date('2026-12-12T10:00:00Z'), activityEndedAt: new Date('2026-12-12T10:00:00.060Z'),
      agentUserId: '6c5d4e3f-8a7b-4c9d-0e1f-2a3b4c5d6e7f', agentService: 'inference',
    },
  };
  const flagged = { ...base, id: '7d6e5f4a-9b8c-4d0e-1f2a-3b4c5d6e7f8a', isInDistribution: false, oodScore: 7.3, oodReason: 'far from the training data', publicIdentifier: 'exo.7d6e5f4a-9b8c-4d0e-1f2a-3b4c5d6e7f8a',
    provenance: { ...base.provenance, targetName: 'WASP-39 b' } };
  const meta = new Map([['mv', { model: 'abc-flow', version: '1.0.0', calibrationPassed: true, dataset: 'ABC (Zenodo 6770103)', licence: 'CC BY 4.0', parameterCodes: new Map([[1, 'log_h2o'], [2, 'temperature']]) }]]);
  return JSON.parse(toJson([base, flagged], meta));
}

const args = process.argv.slice(2);
if (args.length === 0) { console.error('usage: check-export-schema.mjs <file> | --from-code <dist/export-format.js>'); process.exit(2); }
const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
const records = args[0] === '--from-code' ? sampleRecords(args[1]) : JSON.parse(JSON.parse(readFileSync(args[0], 'utf8')).content);
let bad = 0;
for (const r of records) {
  const problems = validate(schema, r);
  if (problems.length) { bad++; console.error(`record ${r?.resultId}: ${problems.join('; ')}`); }
}
console.log(`${records.length - bad} of ${records.length} records valid against docs/api/export/export-record.schema.json`);
process.exit(records.length > 0 && bad === 0 ? 0 : 1);
