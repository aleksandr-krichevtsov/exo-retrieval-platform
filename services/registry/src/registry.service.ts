import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuthUser, Cache, STAFF_ROLES, VISIBILITY, cacheTtl } from '@exo/common';
import { CatalogClient, ModelVersionTerms } from './clients';
import {
  CreateExportDto,
  CreateResultDto,
  ExportDto,
  MyResultsQueryDto,
  RegistrySearchDto,
  ResultDto,
  ResultPageDto,
  VisibilityDto,
} from './dto';
import { ExportMeta, toCsv, toJson } from './export-format';
import { RegistryRepository } from './registry.repository';

const PRIVATE = VISIBILITY.private;
const isStaff = (u: AuthUser) => u.roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));

/**
 * Cached: the public result page (read without an account, possibly by many people at once) and the visibility of a
 * job's result (asked by the retrieval service every time a curator opens an input spectrum). A shared result is
 * frozen by the database (trigger results_protect_shared), so a cached public page cannot go stale; the visibility
 * entry is removed when the owner shares the result.
 */
const TTL = { publicResult: cacheTtl('public-result', 300), visibility: cacheTtl('visibility', 60) };

@Injectable()
export class RegistryService {
  constructor(
    private readonly repo: RegistryRepository,
    private readonly catalog: CatalogClient,
    private readonly cache: Cache,
  ) {}

  async create(dto: CreateResultDto): Promise<{ id: string }> {
    return { id: await this.repo.create(dto) };
  }

  async mine(user: AuthUser, q: MyResultsQueryDto): Promise<ResultPageDto> {
    const { total, ids } = await this.repo.idsOfOwner(user.userId, q);
    return { total, items: (await this.repo.load(ids)).map(strip) };
  }

  /** The owner sees own results; curators and admins see shared ones; everybody else gets 404. */
  async get(user: AuthUser, id: string): Promise<ResultDto> {
    const [r] = await this.repo.load([id]);
    if (!r || (r.ownerUserId !== user.userId && !(isStaff(user) && r.visibility !== PRIVATE)))
      throw new NotFoundException('No such result');
    return strip(r);
  }

  async getPublic(publicIdentifier: string): Promise<ResultDto> {
    const page = await this.cache.getOrLoad('public-result', publicIdentifier, TTL.publicResult, async () => {
      const id = await this.repo.idByPublicIdentifier(publicIdentifier);
      return id ? stripPublic((await this.repo.load([id]))[0]) : undefined; // "not found" is not cached
    });
    if (!page) throw new NotFoundException('No public result with this identifier');
    return page;
  }

  /** Internal: lets the retrieval service decide whether a curator may see the input spectrum of a result. */
  async visibilityOfJob(jobId: string): Promise<VisibilityDto> {
    const visibility = await this.cache.getOrLoad('visibility', jobId, TTL.visibility, () =>
      this.repo.visibilityOfJob(jobId),
    );
    if (!visibility) throw new NotFoundException('No result for this job');
    return { visibility };
  }

  /** Sharing cannot be undone: from now on the database freezes the result (trigger results_protect_shared). */
  async share(user: AuthUser, id: string): Promise<ResultDto> {
    const [r] = await this.repo.load([id]);
    if (!r || r.ownerUserId !== user.userId) throw new NotFoundException('No such result');
    if (r.visibility === PRIVATE) {
      await this.repo.share(id);
      await this.cache.invalidate('visibility', r.jobId);
    }
    return this.get(user, id);
  }

  async search(f: RegistrySearchDto): Promise<ResultPageDto> {
    const { total, ids } = await this.repo.searchShared(f);
    return { total, items: (await this.repo.load(ids)).map(strip) };
  }

  /**
   * UC-2: export of shared results. The terms of the training data are checked per model version in the
   * catalog; results whose terms forbid export are refused with the reason, the others are exported (A1).
   * If the catalog cannot be reached, nothing is exported: the terms cannot be checked, so refusing is the safe default.
   */
  async export(user: AuthUser, dto: CreateExportDto): Promise<ExportDto> {
    const ids = [...new Set(dto.resultIds)];
    const results = await this.repo.load(ids);
    // Unknown and private IDs get one and the same answer, so a curator cannot learn that a private result exists.
    if (results.length !== ids.length || results.some((r) => r.visibility === PRIVATE)) {
      throw new NotFoundException('Some of the selected results do not exist or are not shared.');
    }

    const versions = new Map<string, ModelVersionTerms>();
    try {
      for (const mv of new Set(results.map((r) => r.modelVersionId)))
        versions.set(mv, await this.catalog.modelVersion(mv));
    } catch {
      throw new ServiceUnavailableException(
        'The terms of the training data cannot be checked right now, so nothing was exported. Try again in a minute.',
      );
    }

    const refused = results
      .filter((r) => !versions.get(r.modelVersionId)!.trainedOn.derivedExportAllowed)
      .map((r) => {
        const t = versions.get(r.modelVersionId)!.trainedOn;
        return {
          resultId: r.id,
          reason: `Produced by a model trained on ${t.name} (${t.licence.code}); its terms do not allow results derived from it to be exported.`,
        };
      });
    const included = results.filter((r) => !refused.some((x) => x.resultId === r.id));
    const exportId = await this.repo.recordExport(
      user.userId,
      dto.format,
      included.map((r) => r.id),
      refused[0]?.reason,
    );
    if (!included.length) return { id: exportId, included: [], refused };

    const meta = new Map<string, ExportMeta>(
      [...versions].map(([id, v]) => [
        id,
        {
          model: v.model,
          version: v.version,
          dataset: v.trainedOn.name,
          licence: v.trainedOn.licence.code,
          calibrationPassed: v.calibrationPassed,
          parameterCodes: new Map(v.parameters.map((p) => [p.id, p.code])),
        },
      ]),
    );
    // recordExport has made the included results public (US-6.3): read them again, so the file carries the
    // identifiers of their public pages, and drop the cached visibility.
    for (const r of included) await this.cache.invalidate('visibility', r.jobId);
    const published = new Map((await this.repo.load(included.map((r) => r.id))).map((r) => [r.id, r]));
    const items = included.map((r) => strip(published.get(r.id)!));
    return dto.format === 'csv'
      ? { id: exportId, included: items.map((r) => r.id), refused, mediaType: 'text/csv', content: toCsv(items, meta) }
      : {
          id: exportId,
          included: items.map((r) => r.id),
          refused,
          mediaType: 'application/json',
          content: toJson(items, meta),
        };
  }
}

/** The owner's user ID is not part of any answer of the public API. */
function strip(r: ResultDto & { ownerUserId?: string }): ResultDto {
  const { ownerUserId: _owner, ...rest } = r;
  return rest;
}

/** Public result pages are read without an account: the provenance keeps the service, not the user ID. */
function stripPublic(r: ResultDto & { ownerUserId?: string }): ResultDto {
  const rest = strip(r);
  const { agentUserId: _agent, ...provenance } = rest.provenance;
  return { ...rest, provenance: provenance as ResultDto['provenance'] };
}
