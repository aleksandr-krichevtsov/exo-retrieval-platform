import type { ModelVersion, Parameter, Result, SpectrumDetail } from '@/api/types';
import { parameterName } from './queries';

const cell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * "Download CSV" of one result (UX spec, Figure 7): one row per parameter, with the same columns as the registry
 * export, so every value is marked as model-derived and carries the model version and the calibration report.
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
      'model-derived (neural surrogate)',
      model ? `${model.model} ${model.version}` : r.modelVersionId,
      model ? (model.calibrationPassed ? 'passed' : 'not passed') : '',
      model?.trainedOn.name,
      model?.trainedOn.licence.code,
      r.provenance.spectrumSha256,
      r.provenance.modelArtifactSha256,
      r.provenance.softwareVersion,
      r.provenance.activityEndedAt,
    ];
  });
  return [head, ...rows].map((row) => row.map(cell).join(',')).join('\n') + '\n';
}
