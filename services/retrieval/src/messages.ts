import { ModelVersion } from './clients';

/* Message bodies the retrieval service sends (contracts: services/common/contracts, docs/architecture/asyncapi.yaml).
 * Pure functions, so the contract test can check them against the schemas (messages.test.ts). */

export interface SpectrumPoint {
  wavelength_um: number;
  depth: number;
  depth_err: number;
}

export interface InferenceCompleted {
  jobId: string;
  startedAt: string;
  finishedAt: string;
  oodScore: number;
  oodThreshold: number;
  softwareVersion: string;
  parameters: { code: string; median: number; ci68: [number, number]; ci95: [number, number] }[];
}

/** Command for the inference worker: run the model version on the spectrum of a job. */
export function inferenceRequested(
  jobId: string,
  mv: Pick<ModelVersion, 'id' | 'parameters'>,
  spectrum: SpectrumPoint[],
) {
  return { jobId, modelVersionId: mv.id, parameters: mv.parameters.map((p) => p.code), spectrum };
}

/** Domain event for real-time analytics: a job entered the inference queue (queue depth and wait latency). */
export function jobQueued(
  jobId: string,
  modelVersionId: string,
  ownerUserId: string,
  spectrumBins: number,
  queuedAt = new Date().toISOString(),
  batchId?: string,
) {
  return {
    jobId,
    ...(batchId ? { batchId } : {}),
    modelVersionId,
    ownerUserId,
    spectrumBins,
    queuedAt,
  };
}

/**
 * Domain event for the registry: the result of a job with its provenance (W3C PROV-style: the spectrum, the model file
 * and its training data, the software, the run times and the user). Values for parameters the model version does not
 * list are left out; the reliability flag is decided by the threshold the model sent with the run.
 */
export function resultProduced(
  run: InferenceCompleted,
  job: {
    owner_user_id: string;
    checksum_sha256: string;
    source: string;
    reduction_pipeline: string;
    target_name: string | null;
  },
  mv: Pick<ModelVersion, 'id' | 'parameters' | 'artifactSha256' | 'trainedOnDatasetVersionId'>,
) {
  const inDistribution = run.oodScore <= run.oodThreshold;
  const byCode = new Map(mv.parameters.map((p) => [p.code, p.id]));
  return {
    jobId: run.jobId,
    ownerUserId: job.owner_user_id,
    modelVersionId: mv.id,
    isInDistribution: inDistribution,
    oodScore: run.oodScore,
    oodThreshold: run.oodThreshold,
    ...(inDistribution
      ? {}
      : { oodReason: `Distance score ${run.oodScore.toFixed(1)} is above the threshold ${run.oodThreshold}` }),
    parameters: run.parameters
      .filter((p) => byCode.has(p.code))
      .map((p) => ({
        parameterId: byCode.get(p.code)!,
        median: p.median,
        ci68Low: p.ci68[0],
        ci68High: p.ci68[1],
        ci95Low: p.ci95[0],
        ci95High: p.ci95[1],
      })),
    provenance: {
      spectrumSha256: job.checksum_sha256,
      spectrumSource: job.source,
      reductionPipeline: job.reduction_pipeline,
      ...(job.target_name ? { targetName: job.target_name } : {}),
      modelArtifactSha256: mv.artifactSha256,
      datasetVersionId: mv.trainedOnDatasetVersionId,
      softwareVersion: run.softwareVersion,
      activityStartedAt: run.startedAt,
      activityEndedAt: run.finishedAt,
      agentUserId: job.owner_user_id,
      agentService: 'retrieval-service',
    },
  };
}
