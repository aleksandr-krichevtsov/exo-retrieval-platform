import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { MODEL_STAGE, MODEL_STATUS_ACTIVE } from '@exo/common';
import { DatasetDto, ModelVersionDto, ParameterDto } from './dto';
import { ParameterEntity } from './entities';

const DATASET_SQL = `
  SELECT d.dataset_id, d.code, d.name, d.source_url, d.redistribution_allowed, d.derived_export_allowed, d.terms_note,
         l.code AS licence_code, l.name AS licence_name, l.url AS licence_url, l.commercial_use_allowed
  FROM catalog.datasets d JOIN catalog.licences l ON l.licence_id = d.licence_id`;

type Row = Record<string, any>;

function toDataset(r: Row): DatasetDto {
  return {
    id: r.dataset_id,
    code: r.code,
    name: r.name,
    sourceUrl: r.source_url,
    licence: {
      code: r.licence_code,
      name: r.licence_name,
      url: r.licence_url,
      commercialUseAllowed: r.commercial_use_allowed,
    },
    redistributionAllowed: r.redistribution_allowed,
    derivedExportAllowed: r.derived_export_allowed,
    termsNote: r.terms_note ?? undefined,
  };
}

/**
 * Data access of the catalog service: reads only its own schema. Simple tables through TypeORM entities; the joins
 * over model versions, statuses, datasets and licences as parameterised SQL through the same connection.
 */
@Injectable()
export class CatalogRepository {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(ParameterEntity) private readonly params: Repository<ParameterEntity>,
  ) {}

  async datasets(): Promise<DatasetDto[]> {
    return (await this.db.query(`${DATASET_SQL} ORDER BY d.code`)).map(toDataset);
  }

  async parameters(): Promise<ParameterDto[]> {
    const rows = await this.params.find({ order: { id: 'ASC' } });
    return rows.map((p) => ({ id: p.id, code: p.code, name: p.name, unit: p.unit }));
  }

  async modelVersions(filter: { id?: string; usable?: boolean }): Promise<ModelVersionDto[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.id) {
      args.push(filter.id);
      where.push(`mv.model_version_id = $${args.length}`);
    }
    // Usable for a retrieval: active, calibration report passed, and an atmospheric retrieval model (stage 2).
    if (filter.usable) {
      args.push(MODEL_STATUS_ACTIVE, MODEL_STAGE.retrieval);
      where.push(`s.code = $${args.length - 1} AND mv.calibration_passed AND m.stage = $${args.length}`);
    }
    const rows: Row[] = await this.db.query(
      `
      SELECT mv.model_version_id, m.code AS model, m.stage, mv.version_label, s.code AS status, mv.calibration_passed,
             mv.artifact_sha256, mv.trained_on_dataset_version_id, dv.dataset_id, dv.version_label AS dataset_version_label
      FROM catalog.model_versions mv
      JOIN catalog.models m ON m.model_id = mv.model_id
      JOIN catalog.model_statuses s ON s.model_status_id = mv.model_status_id
      JOIN catalog.dataset_versions dv ON dv.dataset_version_id = mv.trained_on_dataset_version_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY m.code, mv.created_at DESC`,
      args,
    );
    if (!rows.length) return [];
    const datasets = new Map((await this.datasets()).map((d) => [d.id, d]));
    const params: Row[] = await this.db.query(
      `
      SELECT mvp.model_version_id, p.parameter_id, p.code, p.name, p.unit
      FROM catalog.model_version_parameters mvp JOIN catalog.parameters p ON p.parameter_id = mvp.parameter_id
      WHERE mvp.model_version_id = ANY($1) ORDER BY p.parameter_id`,
      [rows.map((r) => r.model_version_id)],
    );
    return rows.map((r) => ({
      id: r.model_version_id,
      model: r.model,
      stage: r.stage,
      version: r.version_label,
      status: r.status,
      calibrationPassed: r.calibration_passed,
      artifactSha256: r.artifact_sha256,
      trainedOn: datasets.get(r.dataset_id)!,
      trainedOnDatasetVersionId: r.trained_on_dataset_version_id,
      trainedOnDatasetVersionLabel: r.dataset_version_label,
      parameters: params
        .filter((p) => p.model_version_id === r.model_version_id)
        .map((p) => ({ id: p.parameter_id, code: p.code, name: p.name, unit: p.unit })),
    }));
  }
}
