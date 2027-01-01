import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CreateResultDto, ResultDto } from './dto';
import { ResultEntity } from './entities';

const VIS = { private: 1, shared: 2, public: 3 } as const;
const VIS_NAME: Record<number, string> = { 1: 'private', 2: 'shared', 3: 'public' };

interface ResultRow {
  result_id: string;
  job_id: string;
  owner_user_id: string;
  model_version_id: string;
  is_in_distribution: boolean;
  ood_score: number;
  ood_threshold: number | null;
  ood_reason: string | null;
  visibility_id: number;
  public_identifier: string | null;
  created_at: Date;
  shared_at: Date | null;
}

interface ResultParamRow {
  result_id: string;
  parameter_id: number;
  median: number;
  ci68_low: number;
  ci68_high: number;
  ci95_low: number;
  ci95_high: number;
}

interface ProvenanceRow {
  result_id: string;
  spectrum_sha256: string;
  spectrum_source: string;
  reduction_pipeline: string;
  target_name: string | null;
  model_artifact_sha256: string;
  dataset_version_id: string;
  software_version: string;
  activity_started_at: string;
  activity_ended_at: string;
  agent_user_id: string;
  agent_service: string;
}

interface ResultIdRow {
  result_id: string;
}

/**
 * Data access of the registry service: reads and writes only its own schema. Single-row reads and the share update
 * through the ResultEntity repository; the result with its values and provenance (several tables, one transaction,
 * ON CONFLICT) and the search pages as parameterised SQL through the same connection.
 */
@Injectable()
export class RegistryRepository {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(ResultEntity) private readonly results: Repository<ResultEntity>,
  ) {}

  /** Result, values and provenance are written in one transaction. Repeated calls for the same job return the first result. */
  async create(dto: CreateResultDto): Promise<string> {
    return this.db.transaction((tx: EntityManager) => this.createIn(tx, dto));
  }

  /** The same inside a transaction the caller holds (the message handler adds the inbox and outbox rows to it). */
  async createIn(tx: EntityManager, dto: CreateResultDto): Promise<string> {
    // One result per job (UNIQUE job_id). Two messages for the same job at the same moment cannot both insert: the
    // second finds the row of the first (ON CONFLICT waits for its commit) and returns the same result ID.
    const inserted = await tx.query(
      `INSERT INTO registry.results (job_id, owner_user_id, model_version_id, is_in_distribution, ood_score, ood_threshold, ood_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (job_id) DO NOTHING RETURNING result_id`,
      [
        dto.jobId,
        dto.ownerUserId,
        dto.modelVersionId,
        dto.isInDistribution,
        dto.oodScore,
        dto.oodThreshold ?? null,
        dto.oodReason ?? null,
      ],
    );
    if (!inserted.length) {
      const [existing] = await tx.query('SELECT result_id FROM registry.results WHERE job_id = $1', [dto.jobId]);
      return existing.result_id as string;
    }
    const [r] = inserted;
    for (const p of dto.parameters) {
      await tx.query(
        `INSERT INTO registry.result_parameters (result_id, parameter_id, median, ci68_low, ci68_high, ci95_low, ci95_high)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [r.result_id, p.parameterId, p.median, p.ci68Low, p.ci68High, p.ci95Low, p.ci95High],
      );
    }
    const v = dto.provenance;
    await tx.query(
      `INSERT INTO registry.provenance_records (result_id, spectrum_sha256, model_artifact_sha256, dataset_version_id, software_version,
         activity_started_at, activity_ended_at, agent_user_id, agent_service, spectrum_source, reduction_pipeline, target_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        r.result_id,
        v.spectrumSha256,
        v.modelArtifactSha256,
        v.datasetVersionId,
        v.softwareVersion,
        v.activityStartedAt,
        v.activityEndedAt,
        v.agentUserId,
        v.agentService,
        v.spectrumSource,
        v.reductionPipeline,
        v.targetName ?? null,
      ],
    );
    return r.result_id as string;
  }

  /** Loads full results (values and provenance) in three queries, whatever the number of results. */
  async load(ids: string[]): Promise<(ResultDto & { ownerUserId: string })[]> {
    if (!ids.length) return [];
    const rows: ResultRow[] = await this.db.query('SELECT * FROM registry.results WHERE result_id = ANY($1)', [ids]);
    const params: ResultParamRow[] = await this.db.query(
      'SELECT * FROM registry.result_parameters WHERE result_id = ANY($1) ORDER BY parameter_id',
      [ids],
    );
    const prov: ProvenanceRow[] = await this.db.query(
      'SELECT * FROM registry.provenance_records WHERE result_id = ANY($1)',
      [ids],
    );
    const byId = new Map<string, ResultRow>(rows.map((r) => [r.result_id, r]));
    return ids
      .filter((id) => byId.has(id))
      .map((id) => {
        const r = byId.get(id)!;
        const p = prov.find((x) => x.result_id === id)!;
        return {
          id,
          jobId: r.job_id,
          ownerUserId: r.owner_user_id,
          modelVersionId: r.model_version_id,
          isInDistribution: r.is_in_distribution,
          oodScore: r.ood_score,
          oodThreshold: r.ood_threshold ?? undefined,
          oodReason: r.ood_reason ?? undefined,
          visibility: VIS_NAME[r.visibility_id],
          publicIdentifier: r.public_identifier ?? undefined,
          createdAt: r.created_at,
          sharedAt: r.shared_at ?? undefined,
          parameters: params
            .filter((x) => x.result_id === id)
            .map((x) => ({
              parameterId: x.parameter_id,
              median: x.median,
              ci68Low: x.ci68_low,
              ci68High: x.ci68_high,
              ci95Low: x.ci95_low,
              ci95High: x.ci95_high,
            })),
          provenance: {
            spectrumSha256: p.spectrum_sha256,
            spectrumSource: p.spectrum_source,
            reductionPipeline: p.reduction_pipeline,
            targetName: p.target_name ?? undefined,
            modelArtifactSha256: p.model_artifact_sha256,
            datasetVersionId: p.dataset_version_id,
            softwareVersion: p.software_version,
            activityStartedAt: p.activity_started_at,
            activityEndedAt: p.activity_ended_at,
            agentUserId: p.agent_user_id,
            agentService: p.agent_service,
          },
        };
      });
  }

  /** Own results with an optional reliability filter, newest or oldest first (server-side, so counts cover all results). */
  async idsOfOwner(
    ownerId: string,
    f: { inDistribution?: boolean; order: 'newest' | 'oldest'; limit: number; offset: number },
  ) {
    const args: unknown[] = [ownerId];
    let where = 'owner_user_id = $1';
    if (f.inDistribution !== undefined) {
      args.push(f.inDistribution);
      where += ` AND is_in_distribution = $${args.length}`;
    }
    const [{ total }] = await this.db.query(`SELECT count(*)::int AS total FROM registry.results WHERE ${where}`, args);
    const dir = f.order === 'oldest' ? 'ASC' : 'DESC';
    const rows: ResultIdRow[] = await this.db.query(
      `SELECT result_id FROM registry.results WHERE ${where} ORDER BY created_at ${dir}, result_id LIMIT ${f.limit} OFFSET ${f.offset}`,
      args,
    );
    return { total, ids: rows.map((r) => r.result_id) };
  }

  async visibilityOfJob(jobId: string): Promise<string | undefined> {
    const r = await this.results.findOne({ where: { jobId }, select: { id: true, visibilityId: true } });
    return r ? VIS_NAME[r.visibilityId] : undefined;
  }

  /** Search over shared and public results only (US-5.2). */
  async searchShared(f: {
    q?: string;
    target?: string;
    modelVersionId?: string;
    inDistribution?: boolean;
    parameterId?: number;
    min?: number;
    max?: number;
    limit: number;
    offset: number;
  }) {
    const where = ['r.visibility_id > 1'];
    const args: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      where.push(sql.replace('?', `$${args.length}`));
    };
    if (f.q) {
      // Prefix search: result ID, public identifier or checksum of the input spectrum (UX spec S2 step 1).
      args.push(
        `${f.q
          .trim()
          .toLowerCase()
          .replace(/[%_\\]/g, '')}%`,
      );
      const n = `$${args.length}`;
      where.push(`(r.result_id::text LIKE ${n} OR lower(r.public_identifier) LIKE ${n}
        OR EXISTS (SELECT 1 FROM registry.provenance_records v WHERE v.result_id = r.result_id AND v.spectrum_sha256 LIKE ${n}))`);
    }
    if (f.target) {
      // Prefix search on the target name (US-5.2); % and _ typed by the user are not wildcards.
      add(
        'EXISTS (SELECT 1 FROM registry.provenance_records v WHERE v.result_id = r.result_id AND lower(v.target_name) LIKE ?)',
        `${f.target
          .trim()
          .toLowerCase()
          .replace(/[%_\\]/g, '\\$&')}%`,
      );
    }
    if (f.modelVersionId) add('r.model_version_id = ?', f.modelVersionId);
    if (f.inDistribution !== undefined) add('r.is_in_distribution = ?', f.inDistribution);
    if (f.parameterId !== undefined) {
      const cond: string[] = [];
      args.push(f.parameterId);
      cond.push(`p.parameter_id = $${args.length}`);
      if (f.min !== undefined) {
        args.push(f.min);
        cond.push(`p.median >= $${args.length}`);
      }
      if (f.max !== undefined) {
        args.push(f.max);
        cond.push(`p.median <= $${args.length}`);
      }
      where.push(
        `EXISTS (SELECT 1 FROM registry.result_parameters p WHERE p.result_id = r.result_id AND ${cond.join(' AND ')})`,
      );
    }
    const sql = `FROM registry.results r WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.db.query(`SELECT count(*)::int AS total ${sql}`, args);
    const rows: ResultIdRow[] = await this.db.query(
      `SELECT r.result_id ${sql} ORDER BY r.shared_at DESC, r.result_id LIMIT ${f.limit} OFFSET ${f.offset}`,
      args,
    );
    return { total, ids: rows.map((r) => r.result_id) };
  }

  async share(id: string): Promise<void> {
    // Only a private result changes; shared_at is set by the database trigger (migration 0007).
    await this.results.update({ id, visibilityId: VIS.private }, { visibilityId: VIS.shared });
  }

  /**
   * US-6.3: exported results get a public page. Only shared results change (the trigger allows shared → public and
   * setting the identifier once); a result that is already public keeps its identifier.
   */
  private async publish(tx: EntityManager, ids: string[]): Promise<void> {
    await tx.query(
      `UPDATE registry.results SET visibility_id = $2, public_identifier = COALESCE(public_identifier, 'exo.' || result_id::text)
       WHERE result_id = ANY($1) AND visibility_id = $3`,
      [ids, VIS.public, VIS.shared],
    );
  }

  async idByPublicIdentifier(pid: string): Promise<string | undefined> {
    const r = await this.results.findOne({
      where: { publicIdentifier: pid, visibilityId: VIS.public },
      select: { id: true },
    });
    return r?.id;
  }

  async recordExport(userId: string, format: 'csv' | 'json', included: string[], refusal?: string): Promise<string> {
    return this.db.transaction(async (tx) => {
      const [e] = await tx.query(
        `INSERT INTO registry.exports (requested_by_user_id, export_format_id, is_refused, refusal_reason)
         VALUES ($1, (SELECT export_format_id FROM registry.export_formats WHERE code = $2), $3, $4) RETURNING export_id`,
        [userId, format, !included.length, included.length ? null : (refusal ?? 'No result may be exported')],
      );
      if (included.length) {
        await tx.query('INSERT INTO registry.export_items (export_id, result_id) SELECT $1, unnest($2::uuid[])', [
          e.export_id,
          included,
        ]);
        await this.publish(tx, included);
      }
      return e.export_id as string;
    });
  }
}
