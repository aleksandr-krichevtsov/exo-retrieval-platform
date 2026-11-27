import { Injectable } from '@nestjs/common';
import { JsonLogger, ServiceClient, required } from '@exo/common';

export interface ModelVersion {
  id: string; model: string; stage: number; version: string; status: string; calibrationPassed: boolean;
  artifactSha256: string; trainedOnDatasetVersionId: string; parameters: { id: number; code: string }[];
}

export interface InferenceOutput {
  parameters: { code: string; median: number; ci68: [number, number]; ci95: [number, number] }[];
  oodScore: number;
  oodThreshold: number;
  softwareVersion: string;
}

/** Clients for the services that retrieval depends on. Timeouts, retries and circuit breakers are in ServiceClient. */
@Injectable()
export class Dependencies {
  private readonly logger = new JsonLogger('retrieval');
  readonly catalog = new ServiceClient('catalog', required('CATALOG_URL'), this.logger);
  readonly inference = new ServiceClient('inference', required('INFERENCE_URL'), this.logger);
  readonly registry = new ServiceClient('registry', required('REGISTRY_URL'), this.logger);

  modelVersion(id: string): Promise<ModelVersion> {
    return this.catalog.call<ModelVersion>(`/model-versions/${id}`, { timeoutMs: 2000 });
  }

  infer(body: unknown): Promise<InferenceOutput> {
    // Inference is idempotent: the same spectrum and model give the same answer, so one retry is safe.
    return this.inference.call<InferenceOutput>('/infer', { method: 'POST', body, timeoutMs: 5000, retries: 1 });
  }

  storeResult(body: unknown): Promise<{ id: string }> {
    // Idempotent on the registry side: one result per job (unique job_id), so a retry cannot duplicate it.
    return this.registry.call<{ id: string }>('/internal/results', {
      method: 'POST', body, timeoutMs: 3000, retries: 2, headers: { 'x-internal-token': required('INTERNAL_TOKEN') },
    });
  }

  /** Visibility of the result of a job (registry is the system of record for sharing). */
  resultVisibility(jobId: string): Promise<{ visibility: string }> {
    return this.registry.call<{ visibility: string }>(`/internal/results/by-job/${jobId}/visibility`, {
      timeoutMs: 2000, retries: 1, headers: { 'x-internal-token': required('INTERNAL_TOKEN') },
    });
  }
}
