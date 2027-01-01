import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { MessageType, firstDelivery, writeOutbox } from '@exo/common';
import { JobEntity, JobStatus } from './entities';
import { GridBin, SpectrumPoint } from './spectrum-csv';

/*
 * Data-access layer of the retrieval service: every SQL statement of the schema `retrieval` is here, the business
 * rules are in retrieval.service.ts. Entities go through TypeORM repositories; set-based statements (unnest, views,
 * conditional updates that encode a status rule) are parameterised SQL run through the same TypeORM connection.
 */

export interface GridRow {
  gridId: number;
  code: string;
}
export interface SpectrumRow {
  id: string;
  fileName: string;
  checksumSha256: string;
  grid: string;
  bins: number;
  uploadedAt: Date;
  source: string;
  reductionPipeline: string;
  targetName?: string;
}
export interface SpectrumOfJobRow {
  spectrumId: string;
  ownerUserId: string;
  fileName: string;
  checksumSha256: string;
  uploadedAt: Date;
  grid: string;
  source: string;
  reductionPipeline: string;
  targetName: string | null;
}
export interface PointRow {
  wavelengthUm: number;
  depth: number;
  depthErr: number;
}
export interface BatchRow {
  batch_id: string;
  label: string;
  submitted_at: Date;
  jobs_total: string;
  jobs_succeeded: string;
  jobs_failed: string;
  jobs_open: string;
}
export interface JobForResultRow {
  job_status_id: number;
  model_version_id: string;
  owner_user_id: string;
  checksum_sha256: string;
  source: string;
  reduction_pipeline: string;
  target_name: string | null;
}

const ACTIVE_GRID_SQL = 'SELECT grid_id, code FROM retrieval.wavelength_grids ORDER BY grid_id LIMIT 1';

/** The statements that run inside one transaction (jobs + outbox + inbox must change together). */
export class RetrievalTx {
  constructor(private readonly tx: EntityManager) {}

  /** Inbox: true the first time this message is seen (a repeated delivery changes nothing). */
  firstDelivery(messageId: string, type: string): Promise<boolean> {
    return firstDelivery(this.tx, 'retrieval', messageId, type);
  }

  writeOutbox(type: MessageType, body: unknown): Promise<string> {
    return writeOutbox(this.tx, 'retrieval', type, body);
  }

  async insertSpectrum(
    owner: string,
    gridId: number,
    fileName: string,
    checksum: string,
    points: SpectrumPoint[],
    meta: { source: string; reductionPipeline: string; targetName?: string },
  ): Promise<{ spectrumId: string; uploadedAt: Date }> {
    const [s] = await this.tx.query(
      `INSERT INTO retrieval.spectra (owner_user_id, grid_id, original_filename, checksum_sha256, source,
         reduction_pipeline, target_name) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING spectrum_id, uploaded_at`,
      [owner, gridId, fileName, checksum, meta.source, meta.reductionPipeline, meta.targetName ?? null],
    );
    await this.tx.query(
      `INSERT INTO retrieval.spectrum_points (spectrum_id, grid_id, bin_index, transit_depth, depth_uncertainty)
       SELECT $1, $2, * FROM unnest($3::smallint[], $4::float8[], $5::float8[])`,
      [s.spectrum_id, gridId, points.map((p) => p.binIndex), points.map((p) => p.depth), points.map((p) => p.depthErr)],
    );
    return { spectrumId: s.spectrum_id, uploadedAt: s.uploaded_at };
  }

  /** Queues a failed job again; false if it is no longer failed (two Retry clicks at once send one command). */
  async requeueFailedJob(jobId: string, correlationId: string | null): Promise<boolean> {
    const rows = await this.tx.query(
      `UPDATE retrieval.jobs SET job_status_id = $2, submitted_at = now(), started_at = NULL, finished_at = NULL, error_message = NULL,
         correlation_id = $3 WHERE job_id = $1 AND job_status_id = $4 RETURNING job_id`,
      [jobId, JobStatus.queued, correlationId, JobStatus.failed],
    );
    return rows.length > 0;
  }

  async insertJob(spectrumId: string, modelVersionId: string, correlationId: string | null): Promise<string> {
    const [row] = await this.tx.query(
      `INSERT INTO retrieval.jobs (spectrum_id, model_version_id, job_status_id, correlation_id) VALUES ($1, $2, $3, $4) RETURNING job_id`,
      [spectrumId, modelVersionId, JobStatus.queued, correlationId],
    );
    return row.job_id;
  }

  async insertBatch(owner: string, label: string): Promise<string> {
    const [b] = await this.tx.query(
      'INSERT INTO retrieval.batches (owner_user_id, label) VALUES ($1, $2) RETURNING batch_id',
      [owner, label],
    );
    return b.batch_id;
  }

  /** One job per spectrum; a spectrum already run with this model keeps its job and result (not returned). */
  async insertBatchJobs(
    batchId: string,
    spectrumIds: string[],
    modelVersionId: string,
    correlationId: string | null,
  ): Promise<{ jobId: string; spectrumId: string }[]> {
    const rows: { job_id: string; spectrum_id: string }[] = await this.tx.query(
      `INSERT INTO retrieval.jobs (spectrum_id, batch_id, model_version_id, job_status_id, correlation_id)
       SELECT unnest($1::uuid[]), $2, $3, $4, $5
       ON CONFLICT (spectrum_id, model_version_id) DO NOTHING
       RETURNING job_id, spectrum_id`,
      [spectrumIds, batchId, modelVersionId, JobStatus.queued, correlationId],
    );
    return rows.map((r) => ({ jobId: r.job_id, spectrumId: r.spectrum_id }));
  }

  /** Points of several spectra, each in wavelength order (the order the model expects). */
  async pointsBySpectrum(
    spectrumIds: string[],
  ): Promise<Map<string, { wavelength_um: number; depth: number; depth_err: number }[]>> {
    const rows: { spectrum_id: string; wavelength_um: number; depth: number; depth_err: number }[] =
      await this.tx.query(
        `
      SELECT p.spectrum_id, b.wavelength_um::float8 AS wavelength_um, p.transit_depth AS depth, p.depth_uncertainty AS depth_err
      FROM retrieval.spectrum_points p JOIN retrieval.grid_bins b ON b.grid_id = p.grid_id AND b.bin_index = p.bin_index
      WHERE p.spectrum_id = ANY($1) ORDER BY p.spectrum_id, b.wavelength_um`,
        [spectrumIds],
      );
    const bySpectrum = new Map<string, { wavelength_um: number; depth: number; depth_err: number }[]>();
    for (const r of rows) {
      const list = bySpectrum.get(r.spectrum_id) ?? [];
      list.push({ wavelength_um: r.wavelength_um, depth: r.depth, depth_err: r.depth_err });
      bySpectrum.set(r.spectrum_id, list);
    }
    return bySpectrum;
  }

  /** queued → running (InferenceStarted). */
  async markStarted(jobId: string, startedAt: string): Promise<void> {
    await this.tx.query(
      `UPDATE retrieval.jobs SET job_status_id = $2, started_at = $3 WHERE job_id = $1 AND job_status_id = $4`,
      [jobId, JobStatus.running, startedAt, JobStatus.queued],
    );
  }

  /** queued or running → running, keeping an earlier start time (InferenceCompleted may arrive before InferenceStarted). */
  async markRunning(jobId: string, startedAt: string): Promise<void> {
    await this.tx.query(
      `UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, $3) WHERE job_id = $1 AND job_status_id IN ($4, $2)`,
      [jobId, JobStatus.running, startedAt, JobStatus.queued],
    );
  }

  /** Any status except succeeded → succeeded; true if the job changed. */
  async markSucceeded(jobId: string): Promise<boolean> {
    const rows = await this.tx.query(
      // started_at: a job queued again by Retry has none yet when a late ResultStored arrives (CHECK jobs_check1).
      `UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, now()), finished_at = now(), error_message = NULL
       WHERE job_id = $1 AND job_status_id <> $2 RETURNING job_id`,
      [jobId, JobStatus.succeeded],
    );
    return rows.length > 0;
  }

  /** queued or running → failed with the reason; true if the job changed. A job that fails before it started gets
   * started_at = finished_at: the table requires a start time for every finished job (CHECK, migration 0003). */
  async markFailed(jobId: string, reason: string): Promise<boolean> {
    const rows = await this.tx.query(
      `UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, now()), finished_at = now(), error_message = $3
       WHERE job_id = $1 AND job_status_id IN ($4, $5) RETURNING job_id`,
      [jobId, JobStatus.failed, reason.slice(0, 500), JobStatus.queued, JobStatus.running],
    );
    return rows.length > 0;
  }
}

@Injectable()
export class RetrievalRepository {
  constructor(
    private readonly db: DataSource,
    @InjectRepository(JobEntity) private readonly jobs: Repository<JobEntity>,
  ) {}

  transaction<T>(work: (tx: RetrievalTx) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work(new RetrievalTx(tx)));
  }

  async activeGrid(): Promise<GridRow | undefined> {
    const [grid] = await this.db.query(ACTIVE_GRID_SQL);
    return grid ? { gridId: grid.grid_id, code: grid.code } : undefined;
  }

  async gridBins(gridId: number, order: 'bin' | 'wavelength'): Promise<GridBin[]> {
    const rows: { bin_index: number; w: number }[] = await this.db.query(
      `SELECT bin_index, wavelength_um::float8 AS w FROM retrieval.grid_bins WHERE grid_id = $1 ORDER BY ${order === 'bin' ? 'bin_index' : 'wavelength_um'}`,
      [gridId],
    );
    return rows.map((b) => ({ binIndex: b.bin_index, wavelengthUm: b.w }));
  }

  /** The spectrum this user already stored from the same file (UNIQUE owner + checksum), if any. */
  async spectrumIdByChecksum(owner: string, checksum: string): Promise<string | undefined> {
    const [dup] = await this.db.query(
      'SELECT spectrum_id FROM retrieval.spectra WHERE owner_user_id = $1 AND checksum_sha256 = $2',
      [owner, checksum],
    );
    return dup?.spectrum_id;
  }

  async spectrumOfJob(jobId: string): Promise<SpectrumOfJobRow | undefined> {
    const [row] = await this.db.query(
      `
      SELECT s.spectrum_id, s.owner_user_id, s.original_filename, s.checksum_sha256, s.uploaded_at, g.code,
        s.source, s.reduction_pipeline, s.target_name
      FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id
      JOIN retrieval.wavelength_grids g ON g.grid_id = s.grid_id WHERE j.job_id = $1`,
      [jobId],
    );
    return (
      row && {
        spectrumId: row.spectrum_id,
        ownerUserId: row.owner_user_id,
        fileName: row.original_filename,
        checksumSha256: row.checksum_sha256,
        uploadedAt: row.uploaded_at,
        grid: row.code,
        source: row.source,
        reductionPipeline: row.reduction_pipeline,
        targetName: row.target_name,
      }
    );
  }

  async spectrumPoints(spectrumId: string): Promise<PointRow[]> {
    const rows: { w: number; d: number; e: number }[] = await this.db.query(
      `
      SELECT b.wavelength_um::float8 AS w, p.transit_depth AS d, p.depth_uncertainty AS e
      FROM retrieval.spectrum_points p JOIN retrieval.grid_bins b ON b.grid_id = p.grid_id AND b.bin_index = p.bin_index
      WHERE p.spectrum_id = $1 ORDER BY b.wavelength_um`,
      [spectrumId],
    );
    return rows.map((p) => ({ wavelengthUm: p.w, depth: p.d, depthErr: p.e }));
  }

  batchesOf(owner: string): Promise<BatchRow[]> {
    return this.db.query(
      'SELECT * FROM retrieval.batch_progress WHERE owner_user_id = $1 ORDER BY submitted_at DESC LIMIT 100',
      [owner],
    );
  }

  async batchOf(batchId: string, owner: string): Promise<BatchRow | undefined> {
    const [b] = await this.db.query(
      'SELECT * FROM retrieval.batch_progress WHERE batch_id = $1 AND owner_user_id = $2',
      [batchId, owner],
    );
    return b;
  }

  async spectraOf(owner: string): Promise<SpectrumRow[]> {
    const rows: {
      spectrum_id: string;
      original_filename: string;
      checksum_sha256: string;
      code: string;
      bin_count: number;
      uploaded_at: Date;
      source: string;
      reduction_pipeline: string;
      target_name: string | null;
    }[] = await this.db.query(
      `
      SELECT s.spectrum_id, s.original_filename, s.checksum_sha256, g.code, g.bin_count, s.uploaded_at,
        s.source, s.reduction_pipeline, s.target_name
      FROM retrieval.spectra s JOIN retrieval.wavelength_grids g ON g.grid_id = s.grid_id
      WHERE s.owner_user_id = $1 ORDER BY s.uploaded_at DESC LIMIT 200`,
      [owner],
    );
    return rows.map((r) => ({
      id: r.spectrum_id,
      fileName: r.original_filename,
      checksumSha256: r.checksum_sha256,
      grid: r.code,
      bins: r.bin_count,
      uploadedAt: r.uploaded_at,
      source: r.source,
      reductionPipeline: r.reduction_pipeline,
      targetName: r.target_name ?? undefined,
    }));
  }

  /** How many of these spectra belong to the user. */
  async countOwnedSpectra(spectrumIds: string[], owner: string): Promise<number> {
    const rows = await this.db.query(
      'SELECT spectrum_id FROM retrieval.spectra WHERE spectrum_id = ANY($1) AND owner_user_id = $2',
      [spectrumIds, owner],
    );
    return rows.length;
  }

  findJob(spectrumId: string, modelVersionId: string): Promise<JobEntity | null> {
    return this.jobs.findOne({ where: { spectrumId, modelVersionId } });
  }

  jobById(id: string): Promise<JobEntity> {
    return this.jobs.findOneByOrFail({ id });
  }

  async isJobOwnedBy(jobId: string, owner: string): Promise<boolean> {
    const rows = await this.db.query(
      'SELECT j.job_id FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id WHERE j.job_id = $1 AND s.owner_user_id = $2',
      [jobId, owner],
    );
    return rows.length > 0;
  }

  async jobForResult(jobId: string): Promise<JobForResultRow | undefined> {
    const [job] = await this.db.query(
      `
      SELECT j.job_status_id, j.model_version_id, s.owner_user_id, s.checksum_sha256, s.source, s.reduction_pipeline,
        s.target_name
      FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id WHERE j.job_id = $1`,
      [jobId],
    );
    return job;
  }

  /** running jobs without an answer for `minutes` → failed; returns their IDs. */
  async failStaleRunningJobs(minutes: number, reason: string): Promise<string[]> {
    const rows: { job_id: string }[] = await this.db.query(
      `UPDATE retrieval.jobs SET job_status_id = $1, finished_at = now(), error_message = $2
       WHERE job_status_id = $3 AND started_at < now() - make_interval(mins => $4) RETURNING job_id`,
      [JobStatus.failed, reason, JobStatus.running, minutes],
    );
    return rows.map((r) => r.job_id);
  }
}
