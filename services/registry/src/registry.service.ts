import { ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuthUser } from '@exo/common';
import { CatalogClient, ModelVersionTerms } from './clients';
import { CreateExportDto, CreateResultDto, ExportDto, RegistrySearchDto, ResultDto, ResultPageDto } from './dto';
import { ExportMeta, toCsv, toJson } from './export-format';
import { RegistryRepository } from './registry.repository';

const isStaff = (u: AuthUser) => u.roles.includes('curator') || u.roles.includes('admin');

@Injectable()
export class RegistryService {
  constructor(private readonly repo: RegistryRepository, private readonly catalog: CatalogClient) {}

  async create(dto: CreateResultDto): Promise<{ id: string }> {
    return { id: await this.repo.create(dto) };
  }

  async mine(user: AuthUser, limit = 20, offset = 0): Promise<ResultPageDto> {
    const { total, ids } = await this.repo.idsOfOwner(user.userId, limit, offset);
    return { total, items: (await this.repo.load(ids)).map(strip) };
  }

  /** The owner sees own results; curators and admins see shared ones; everybody else gets 404. */
  async get(user: AuthUser, id: string): Promise<ResultDto> {
    const [r] = await this.repo.load([id]);
    if (!r || (r.ownerUserId !== user.userId && !(isStaff(user) && r.visibility !== 'private'))) throw new NotFoundException('No such result');
    return strip(r);
  }

  async getPublic(publicIdentifier: string): Promise<ResultDto> {
    const id = await this.repo.idByPublicIdentifier(publicIdentifier);
    if (!id) throw new NotFoundException('No public result with this identifier');
    return strip((await this.repo.load([id]))[0]);
  }

  /** Sharing cannot be undone: from now on the database freezes the result (trigger results_protect_shared). */
  async share(user: AuthUser, id: string): Promise<ResultDto> {
    const [r] = await this.repo.load([id]);
    if (!r || r.ownerUserId !== user.userId) throw new NotFoundException('No such result');
    if (r.visibility === 'private') await this.repo.share(id);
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
    if (results.length !== ids.length) throw new NotFoundException('One or more results do not exist');
    const notShared = results.filter((r) => r.visibility === 'private');
    if (notShared.length) throw new ForbiddenException(`Only shared results can be exported: ${notShared.map((r) => r.id).join(', ')}`);

    const versions = new Map<string, ModelVersionTerms>();
    try {
      for (const mv of new Set(results.map((r) => r.modelVersionId))) versions.set(mv, await this.catalog.modelVersion(mv));
    } catch (e) {
      throw new ServiceUnavailableException('The terms of the training data cannot be checked right now, so nothing was exported. Try again in a minute.');
    }

    const refused = results.filter((r) => !versions.get(r.modelVersionId)!.trainedOn.derivedExportAllowed).map((r) => {
      const t = versions.get(r.modelVersionId)!.trainedOn;
      return { resultId: r.id, reason: `Produced by a model trained on ${t.name} (${t.licence.code}); its terms do not allow results derived from it to be exported.` };
    });
    const included = results.filter((r) => !refused.some((x) => x.resultId === r.id));
    const exportId = await this.repo.recordExport(user.userId, dto.format, included.map((r) => r.id), refused[0]?.reason);
    if (!included.length) return { id: exportId, included: [], refused };

    const meta = new Map<string, ExportMeta>([...versions].map(([id, v]) => [id, {
      model: v.model, version: v.version, dataset: v.trainedOn.name, licence: v.trainedOn.licence.code,
      parameterCodes: new Map(v.parameters.map((p) => [p.id, p.code])),
    }]));
    const items = included.map(strip);
    return dto.format === 'csv'
      ? { id: exportId, included: items.map((r) => r.id), refused, mediaType: 'text/csv', content: toCsv(items, meta) }
      : { id: exportId, included: items.map((r) => r.id), refused, mediaType: 'application/json', content: toJson(items, meta) };
  }
}

/** The owner's user ID is not part of the public answer. */
function strip(r: ResultDto & { ownerUserId?: string }): ResultDto {
  const { ownerUserId, ...rest } = r;
  return rest;
}
