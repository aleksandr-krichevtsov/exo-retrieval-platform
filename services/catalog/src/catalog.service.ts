import { Injectable, NotFoundException } from '@nestjs/common';
import { Cache, cacheTtl } from '@exo/common';
import { CatalogRepository } from './catalog.repository';
import { DatasetDto, ModelVersionDto, ParameterDto } from './dto';

/** Reference data changes only by migrations (no write API), so a short TTL is the invalidation: at most this stale. */
const TTL = {
  datasets: cacheTtl('datasets', 300),
  parameters: cacheTtl('parameters', 300),
  modelVersion: cacheTtl('model-version', 60),
};
const ALL = 'all';

/**
 * Business layer of the catalog: answers from the Redis cache when it holds the data, otherwise from the database.
 * The catalog is read on every retrieval job, every result and every public result page, and its data are
 * reference data, so it is the service that gains most from a cache.
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly repo: CatalogRepository,
    private readonly cache: Cache,
  ) {}

  datasets(): Promise<DatasetDto[]> {
    return this.cache.getOrLoad('datasets', ALL, TTL.datasets, () => this.repo.datasets());
  }

  parameters(): Promise<ParameterDto[]> {
    return this.cache.getOrLoad('parameters', ALL, TTL.parameters, () => this.repo.parameters());
  }

  modelVersions(usable: boolean | undefined): Promise<ModelVersionDto[]> {
    return this.cache.getOrLoad('model-versions', usable ? 'usable' : ALL, TTL.modelVersion, () =>
      this.repo.modelVersions({ usable }),
    );
  }

  async modelVersion(id: string): Promise<ModelVersionDto> {
    const mv = await this.cache.getOrLoad(
      'model-version',
      id,
      TTL.modelVersion,
      async () => (await this.repo.modelVersions({ id }))[0],
    );
    if (!mv) throw new NotFoundException('No model version with this ID');
    return mv;
  }
}
