import type { ModelVersion, Parameter, Result, SpectrumDetail } from '@/api/types';
import { parameterName } from './queries';

/** Text typed by a user must not be read as a formula by a spreadsheet program (as in the registry export). */
const text = (v?: string) => (v && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const cell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Marks stub results explicitly as demonstration values so exported files are never mistaken for scientific results. */
export function methodLabel(softwareVersion: string): string {
  return softwareVersion.startsWith('stub-')
    ? 'demonstration values (inference stub; not a scientific result)'
    : 'model-derived (neural surrogate)';
}

/**
 * "Download CSV" of one result (UX spec, Figure 7): one row per parameter, with the same columns as the registry
 * export, so every value is marked as model-derived (or demonstration values when stub-generated) and carries the
 * model version and the calibration report.
 */
export function resultCsv(r: Result, params?: Parameter[], model?: ModelVersion, spectrum?: SpectrumDetail): string {
  const head = [
    'result_id',
    'spectrum_file',
    'parameter',
    'unit',
    'median',
    'ci68_low',
    'ci68_high',
    'ci95_low',
    'ci95_high',
    'in_distribution',
    'ood_score',
    'ood_threshold',
    'method',
    'model_version',
    'calibration_report',
    'training_dataset',
    'licence',
    'spectrum_sha256',
    'model_sha256',
    'software',
    'run_ended_at',
    'target',
    'spectrum_source',
    'reduction_pipeline',
  ];
  const rows = r.parameters.map((p) => {
    const { name, unit } = parameterName(params, p.parameterId);
    return [
      r.id,
      spectrum?.fileName,
      name,
      unit,
      p.median,
      p.ci68Low,
      p.ci68High,
      p.ci95Low,
      p.ci95High,
      r.isInDistribution,
      r.oodScore,
      r.oodThreshold,
      methodLabel(r.provenance.softwareVersion),
      model ? `${model.model} ${model.version}` : r.modelVersionId,
      model ? (model.calibrationPassed ? 'passed' : 'not passed') : '',
      model?.trainedOn.name,
      model?.trainedOn.licence.code,
      r.provenance.spectrumSha256,
      r.provenance.modelArtifactSha256,
      r.provenance.softwareVersion,
      r.provenance.activityEndedAt,
      text(r.provenance.targetName),
      text(r.provenance.spectrumSource),
      text(r.provenance.reductionPipeline),
    ];
  });
  return [head, ...rows].map((row) => row.map(cell).join(',')).join('\n') + '\n';
}
