import { Injectable } from '@nestjs/common';
import { JsonLogger, ServiceClient, required } from '@exo/common';

export interface ModelVersion {
  id: string; model: string; stage: number; version: string; status: string; calibrationPassed: boolean;
  artifactSha256: string; trainedOnDatasetVersionId: string; parameters: { id: number; code: string }[];
}

/** Clients for the services that retrieval depends on. Timeouts, retries and circuit breakers are in ServiceClient. */
@Injectable()
export class Dependencies {
  private readonly logger = new JsonLogger('retrieval');
  readonly catalog = new ServiceClient('catalog', required('CATALOG_URL'), this.logger);
  readonly registry = new ServiceClient('registry', required('REGISTRY_URL'), this.logger);

  private readonly cache = new Map<string, { at: number; value: ModelVersion }>();

  /**
   * A model version from the catalog. `maxAgeMs` > 0 accepts a copy fetched that recently: the result handler uses 60 s,
   * because a batch of 1,000 results asks for the same version 1,000 times and the fields it uses (parameters, model
   * file, training data) do not change for a registered version. Starting a job always asks the catalog (status and
   * calibration may change).
   */
  async modelVersion(id: string, maxAgeMs = 0): Promise<ModelVersion> {
    const hit = this.cache.get(id);
    if (maxAgeMs > 0 && hit && Date.now() - hit.at < maxAgeMs) return hit.value;
    const value = await this.catalog.call<ModelVersion>(`/model-versions/${id}`, { timeoutMs: 2000 });
    this.cache.set(id, { at: Date.now(), value });
    return value;
  }

  /** Visibility of the result of a job (registry is the system of record for sharing). */
  resultVisibility(jobId: string): Promise<{ visibility: string }> {
    return this.registry.call<{ visibility: string }>(`/internal/results/by-job/${jobId}/visibility`, {
      timeoutMs: 2000, retries: 1, headers: { 'x-internal-token': required('INTERNAL_TOKEN') },
    });
  }
}
