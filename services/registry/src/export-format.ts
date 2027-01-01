import { ResultDto } from './dto';

export interface ExportMeta {
  model: string;
  version: string;
  dataset: string;
  licence: string;
  calibrationPassed: boolean;
  parameterCodes: Map<number, string>;
}

/** Text typed by a user must not be read as a formula by a spreadsheet program (CSV injection). */
const csvText = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : v instanceof Date ? v.toISOString() : String(v); // times in ISO 8601, UTC
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Marks stub results explicitly as demonstration values so exported files are never mistaken for scientific results. */
export function methodLabel(softwareVersion: string): string {
  return softwareVersion.startsWith('stub-')
    ? 'demonstration values (inference stub; not a scientific result)'
    : 'model-derived (neural surrogate)';
}

/** CSV: one row per result and parameter; every value is marked as model-derived (BA R9) or demonstration values when stub-generated. */
export function toCsv(results: ResultDto[], meta: Map<string, ExportMeta>): string {
  const head = [
    'result_id',
    'public_identifier',
    'parameter',
    'median',
    'ci68_low',
    'ci68_high',
    'ci95_low',
    'ci95_high',
    'in_distribution',
    'method',
    'model_version',
    'calibration_report',
    'training_dataset',
    'licence',
    'spectrum_sha256',
    'model_sha256',
    'run_ended_at',
    'target',
    'spectrum_source',
    'reduction_pipeline',
  ];
  const rows = results.flatMap((r) => {
    const m = meta.get(r.modelVersionId)!;
    return r.parameters.map((p) => [
      r.id,
      r.publicIdentifier,
      m.parameterCodes.get(p.parameterId) ?? p.parameterId,
      p.median,
      p.ci68Low,
      p.ci68High,
      p.ci95Low,
      p.ci95High,
      r.isInDistribution,
      methodLabel(r.provenance.softwareVersion),
      `${m.model} ${m.version}`,
      m.calibrationPassed ? 'passed' : 'not passed',
      m.dataset,
      m.licence,
      r.provenance.spectrumSha256,
      r.provenance.modelArtifactSha256,
      r.provenance.activityEndedAt,
      csvText(r.provenance.targetName),
      csvText(r.provenance.spectrumSource),
      csvText(r.provenance.reductionPipeline),
    ]);
  });
  return [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

/** JSON: the full record with provenance in the terms of W3C PROV (entity, activity, agent). */
export function toJson(results: ResultDto[], meta: Map<string, ExportMeta>): string {
  return JSON.stringify(
    results.map((r) => {
      const m = meta.get(r.modelVersionId)!;
      return {
        resultId: r.id,
        publicIdentifier: r.publicIdentifier,
        method: methodLabel(r.provenance.softwareVersion),
        reliability: { inDistribution: r.isInDistribution, oodScore: r.oodScore, reason: r.oodReason },
        parameters: r.parameters.map((p) => ({
          parameter: m.parameterCodes.get(p.parameterId) ?? p.parameterId,
          median: p.median,
          ci68: [p.ci68Low, p.ci68High],
          ci95: [p.ci95Low, p.ci95High],
        })),
        provenance: {
          entity: {
            spectrumSha256: r.provenance.spectrumSha256,
            source: r.provenance.spectrumSource,
            reductionPipeline: r.provenance.reductionPipeline,
            target: r.provenance.targetName,
            model: `${m.model} ${m.version}`,
            modelSha256: r.provenance.modelArtifactSha256,
            calibrationReport: m.calibrationPassed ? 'passed' : 'not passed',
            trainingDataset: m.dataset,
            licence: m.licence,
            datasetVersionId: r.provenance.datasetVersionId,
          },
          activity: {
            startedAt: r.provenance.activityStartedAt,
            endedAt: r.provenance.activityEndedAt,
            software: r.provenance.softwareVersion,
          },
          agent: { user: r.provenance.agentUserId, service: r.provenance.agentService },
        },
      };
    }),
    null,
    2,
  );
}
