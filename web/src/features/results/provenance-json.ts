import type { ModelVersion, Result, SpectrumDetail } from '@/api/types';
import { methodLabel } from './result-csv';

/** Provenance record in the terms of W3C PROV: what was used, which activity, who started it. */
export function provenanceJson(result: Result, model?: ModelVersion, spectrum?: SpectrumDetail) {
  const p = result.provenance;
  return {
    resultId: result.id,
    method: methodLabel(p.softwareVersion),
    entity: {
      spectrumFile: spectrum?.fileName,
      spectrumSha256: p.spectrumSha256,
      source: p.spectrumSource,
      reductionPipeline: p.reductionPipeline,
      target: p.targetName,
      model: model ? `${model.model} ${model.version}` : result.modelVersionId,
      modelSha256: p.modelArtifactSha256,
      calibrationReport: model ? (model.calibrationPassed ? 'passed' : 'not passed') : undefined,
      trainingDataset: model?.trainedOn.name,
      datasetVersion: model?.trainedOnDatasetVersionLabel ?? p.datasetVersionId,
      licence: model?.trainedOn.licence.code,
    },
    activity: {
      startedAt: p.activityStartedAt,
      endedAt: p.activityEndedAt,
      software: p.softwareVersion,
      service: p.agentService,
    },
    agent: p.agentUserId ? { user: p.agentUserId } : undefined,
  };
}
