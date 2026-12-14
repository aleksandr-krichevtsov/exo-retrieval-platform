import { Injectable } from '@nestjs/common';
import { Cache, JsonLogger, ServiceClient, cacheTtl, required } from '@exo/common';

export interface ModelVersion {
  id: string;
  model: string;
  stage: number;
  version: string;
  status: string;
  calibrationPassed: boolean;
  artifactSha256: string;
  trainedOnDatasetVersionId: string;
  parameters: { id: number; code: string }[];
}

/** Clients for the services that retrieval depends on. Timeouts, retries and circuit breakers are in ServiceClient. */
@Injectable()
export class Dependencies {
  private readonly logger = new JsonLogger('retrieval');
  readonly catalog = new ServiceClient('catalog', required('CATALOG_URL'), this.logger);
  readonly registry = new ServiceClient('registry', required('REGISTRY_URL'), this.logger);

  constructor(private readonly cache: Cache) {}

  /**
   * A model version from the catalog. `cached` accepts a copy from the Redis cache (TTL 60 s): the result handler
   * uses it, because a batch of 1,000 results asks for the same version 1,000 times and the fields it uses
   * (parameters, model file, training data) do not change for a registered version. Starting a job always asks the
   * catalog (status and calibration may change).
   */
  modelVersion(id: string, cached = false): Promise<ModelVersion> {
    const load = () => this.catalog.call<ModelVersion>(`/model-versions/${id}`, { timeoutMs: 2000 });
    return cached ? this.cache.getOrLoad('model-version', id, cacheTtl('model-version', 60), load) : load();
  }

  /** Visibility of the result of a job (registry is the system of record for sharing). */
  resultVisibility(jobId: string): Promise<{ visibility: string }> {
    return this.registry.call<{ visibility: string }>(`/internal/results/by-job/${jobId}/visibility`, {
      timeoutMs: 2000,
      retries: 1,
      headers: { 'x-internal-token': required('INTERNAL_TOKEN') },
    });
  }
}
