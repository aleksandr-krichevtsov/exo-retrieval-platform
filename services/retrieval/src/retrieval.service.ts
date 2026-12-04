import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuthUser, Envelope, JsonLogger, OutboxRelay, businessCounter, currentCorrelationId, firstDelivery, writeOutbox } from '@exo/common';
import { Dependencies, ModelVersion } from './clients';
import { RETRIEVAL_RELAY } from './messaging.tokens';
import { InferenceCompleted, inferenceRequested, resultProduced } from './messages';
import { BatchDto, CreateBatchDto, CreateJobDto, GridDto, JobDto, SpectrumDetailDto, SpectrumDto } from './dto';
import { JOB_STATUS_NAME, JobEntity, JobStatus } from './entities';
import { GridBin, MAX_FILE_BYTES, SpectrumFormatError, SpectrumPoint, parseSpectrumCsv } from './spectrum-csv';

const ACTIVE_GRID_SQL = 'SELECT grid_id, code FROM retrieval.wavelength_grids ORDER BY grid_id LIMIT 1';

const POINTS_SQL = `
  SELECT p.spectrum_id, b.wavelength_um::float8 AS wavelength_um, p.transit_depth AS depth, p.depth_uncertainty AS depth_err
  FROM retrieval.spectrum_points p JOIN retrieval.grid_bins b ON b.grid_id = p.grid_id AND b.bin_index = p.bin_index
  WHERE p.spectrum_id = ANY($1) ORDER BY p.spectrum_id, b.wavelength_um`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A running job without an answer for this long fails (failStaleJobs). Inference of one spectrum takes milliseconds. */
export const JOB_TIMEOUT_MINUTES = 15;

const jobsFinished = businessCounter('exo_retrieval_jobs_finished_total', 'Retrieval jobs that ended, by status (succeeded, failed)', ['status']);
const jobsQueued = businessCounter('exo_retrieval_jobs_queued_total', 'Retrieval jobs queued for inference (single jobs and jobs of batches)');

function toJobDto(j: JobEntity): JobDto {
  return {
    id: j.id, spectrumId: j.spectrumId, batchId: j.batchId ?? undefined, modelVersionId: j.modelVersionId,
    status: JOB_STATUS_NAME[j.statusId], submittedAt: j.submittedAt, startedAt: j.startedAt ?? undefined,
    finishedAt: j.finishedAt ?? undefined, error: j.errorMessage ?? undefined,
  };
}

function toBatchDto(b: any): BatchDto {
  return { id: b.batch_id, label: b.label, submittedAt: b.submitted_at, jobsTotal: Number(b.jobs_total),
    jobsSucceeded: Number(b.jobs_succeeded), jobsFailed: Number(b.jobs_failed), jobsOpen: Number(b.jobs_open) };
}

@Injectable()
export class RetrievalService {
  private readonly logger = new JsonLogger('retrieval');

  constructor(
    private readonly db: DataSource,
    @InjectRepository(JobEntity) private readonly jobs: Repository<JobEntity>,
    private readonly deps: Dependencies,
    @Inject(RETRIEVAL_RELAY) private readonly relay: Pick<OutboxRelay, 'wake'>,
  ) {}

  /** UC-1 steps 1–2: validate the file against the grid, then store the spectrum and its points in one transaction. */
  async upload(user: AuthUser, file: Express.Multer.File | undefined): Promise<SpectrumDto> {
    if (!file) throw new BadRequestException('Choose a CSV file to upload.');
    if (file.size > MAX_FILE_BYTES) throw new UnprocessableEntityException('Choose a CSV file of up to 1 MB.');
    if (!/\.csv$/i.test(file.originalname)) throw new UnprocessableEntityException('Choose a CSV file of up to 1 MB.');
    const [grid] = await this.db.query(ACTIVE_GRID_SQL);
    if (!grid) throw new UnprocessableEntityException('No wavelength grid is configured yet.');
    const bins: GridBin[] = (await this.db.query(
      'SELECT bin_index, wavelength_um::float8 AS w FROM retrieval.grid_bins WHERE grid_id = $1 ORDER BY bin_index', [grid.grid_id]))
      .map((b: { bin_index: number; w: number }) => ({ binIndex: b.bin_index, wavelengthUm: b.w }));

    let points: SpectrumPoint[];
    try {
      points = parseSpectrumCsv(file.buffer.toString('utf8'), bins, grid.code);
    } catch (e) {
      if (e instanceof SpectrumFormatError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
    const checksum = createHash('sha256').update(file.buffer).digest('hex');

    // The same file (same SHA-256) is stored once per user (UNIQUE owner + checksum); say so in words.
    const [dup] = await this.db.query(
      'SELECT spectrum_id FROM retrieval.spectra WHERE owner_user_id = $1 AND checksum_sha256 = $2', [user.userId, checksum]);
    if (dup) throw new ConflictException(`You have already uploaded this file (spectrum ${dup.spectrum_id}). Use that spectrum, or change the file.`);
    const row = await this.db.transaction(async (tx) => {
      const [s] = await tx.query(
        `INSERT INTO retrieval.spectra (owner_user_id, grid_id, original_filename, checksum_sha256)
         VALUES ($1, $2, $3, $4) RETURNING spectrum_id, uploaded_at`, [user.userId, grid.grid_id, file.originalname, checksum]);
      await tx.query(
        `INSERT INTO retrieval.spectrum_points (spectrum_id, grid_id, bin_index, transit_depth, depth_uncertainty)
         SELECT $1, $2, * FROM unnest($3::smallint[], $4::float8[], $5::float8[])`,
        [s.spectrum_id, grid.grid_id, points.map((p) => p.binIndex), points.map((p) => p.depth), points.map((p) => p.depthErr)]);
      return s;
    });
    return { id: row.spectrum_id, fileName: file.originalname, checksumSha256: checksum, grid: grid.code, bins: points.length, uploadedAt: row.uploaded_at };
  }

  /** The wavelength grid files must match; the interface checks a file against it before upload (UX spec S1 step 2). */
  async grid(): Promise<GridDto> {
    const [grid] = await this.db.query(ACTIVE_GRID_SQL);
    if (!grid) throw new UnprocessableEntityException('No wavelength grid is configured yet.');
    const bins = await this.db.query(
      'SELECT bin_index, wavelength_um::float8 AS w FROM retrieval.grid_bins WHERE grid_id = $1 ORDER BY wavelength_um', [grid.grid_id]);
    return { code: grid.code, bins: bins.map((b: { bin_index: number; w: number }) => ({ binIndex: b.bin_index, wavelengthUm: b.w })), maxFileBytes: MAX_FILE_BYTES };
  }

  /**
   * Input spectrum of a result (UX spec Figure 7). The owner always sees it; curators and admins only when the
   * registry says the result is shared or public (BA US-5.4: private uploads stay private).
   */
  async spectrumOfJob(user: AuthUser, jobId: string): Promise<SpectrumDetailDto> {
    const [row] = await this.db.query(`
      SELECT s.spectrum_id, s.owner_user_id, s.original_filename, s.checksum_sha256, s.uploaded_at, g.code
      FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id
      JOIN retrieval.wavelength_grids g ON g.grid_id = s.grid_id WHERE j.job_id = $1`, [jobId]);
    if (!row) throw new NotFoundException('No such job');
    if (row.owner_user_id !== user.userId) {
      const staff = user.roles.includes('curator') || user.roles.includes('admin');
      if (!staff) throw new NotFoundException('No such job');
      let visibility: string;
      try {
        visibility = (await this.deps.resultVisibility(jobId)).visibility;
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() === 404) throw new NotFoundException('No such job');
        throw new ServiceUnavailableException('The registry cannot be reached, so access cannot be checked. Try again in a minute.');
      }
      if (visibility === 'private') throw new NotFoundException('No such job');
    }
    const points = await this.db.query(`
      SELECT b.wavelength_um::float8 AS w, p.transit_depth AS d, p.depth_uncertainty AS e
      FROM retrieval.spectrum_points p JOIN retrieval.grid_bins b ON b.grid_id = p.grid_id AND b.bin_index = p.bin_index
      WHERE p.spectrum_id = $1 ORDER BY b.wavelength_um`, [row.spectrum_id]);
    return {
      id: row.spectrum_id, fileName: row.original_filename, checksumSha256: row.checksum_sha256, grid: row.code, bins: points.length,
      uploadedAt: row.uploaded_at, points: points.map((p: { w: number; d: number; e: number }) => ({ wavelengthUm: p.w, depth: p.d, depthErr: p.e })),
    };
  }

  async myBatches(user: AuthUser): Promise<BatchDto[]> {
    const rows = await this.db.query(
      'SELECT * FROM retrieval.batch_progress WHERE owner_user_id = $1 ORDER BY submitted_at DESC LIMIT 100', [user.userId]);
    return rows.map(toBatchDto);
  }

  async mySpectra(user: AuthUser): Promise<SpectrumDto[]> {
    const rows = await this.db.query(`
      SELECT s.spectrum_id, s.original_filename, s.checksum_sha256, g.code, g.bin_count, s.uploaded_at
      FROM retrieval.spectra s JOIN retrieval.wavelength_grids g ON g.grid_id = s.grid_id
      WHERE s.owner_user_id = $1 ORDER BY s.uploaded_at DESC LIMIT 200`, [user.userId]);
    return rows.map((r: any) => ({ id: r.spectrum_id, fileName: r.original_filename, checksumSha256: r.checksum_sha256, grid: r.code, bins: r.bin_count, uploadedAt: r.uploaded_at }));
  }

  /** Only the owner may run a retrieval on a spectrum; only calibrated, active model versions may be used. */
  private async checkInputs(user: AuthUser, spectrumIds: string[], modelVersionId: string): Promise<ModelVersion> {
    const owned = await this.db.query('SELECT spectrum_id FROM retrieval.spectra WHERE spectrum_id = ANY($1) AND owner_user_id = $2', [spectrumIds, user.userId]);
    if (owned.length !== new Set(spectrumIds).size) throw new NotFoundException('One or more spectra do not exist or are not yours');
    const mv = await this.deps.modelVersion(modelVersionId);
    if (mv.stage !== 2) {
      throw new UnprocessableEntityException('This model version is not an atmospheric retrieval model and cannot be used here.');
    }
    if (mv.status !== 'active' || !mv.calibrationPassed) {
      throw new UnprocessableEntityException('This model version has not passed its calibration report and cannot be used.');
    }
    return mv;
  }

  /**
   * Queues a job: the job row and the command for the inference worker (InferenceRequested) are written in one
   * transaction (outbox), then the relay publishes the command to RabbitMQ. The answer comes at once; the job stays
   * queued even if the broker or the worker is down, and runs when they are back.
   */
  async createJob(user: AuthUser, dto: CreateJobDto): Promise<JobDto> {
    const mv = await this.checkInputs(user, [dto.spectrumId], dto.modelVersionId);
    // One job per spectrum and model version (UNIQUE in retrieval.jobs). Asking again returns the same job, so the
    // client can poll it and open its result; a failed job is queued again (UX spec S1-E1, Retry).
    const existing = await this.jobs.findOne({ where: { spectrumId: dto.spectrumId, modelVersionId: dto.modelVersionId } });
    if (existing && existing.statusId !== JobStatus.failed) return toJobDto(existing);
    const jobId = await this.db.transaction(async (tx) => {
      let id: string;
      if (existing) {
        // Only a job that is still failed is queued again: two Retry clicks at once send one command, not two.
        const requeued = await tx.query(
          `UPDATE retrieval.jobs SET job_status_id = $2, submitted_at = now(), started_at = NULL, finished_at = NULL, error_message = NULL,
             correlation_id = $3 WHERE job_id = $1 AND job_status_id = $4 RETURNING job_id`,
          [existing.id, JobStatus.queued, currentCorrelationId() ?? null, JobStatus.failed]);
        if (!requeued.length) return existing.id;
        id = existing.id;
      } else {
        const [row] = await tx.query(
          `INSERT INTO retrieval.jobs (spectrum_id, model_version_id, job_status_id, correlation_id) VALUES ($1, $2, $3, $4) RETURNING job_id`,
          [dto.spectrumId, dto.modelVersionId, JobStatus.queued, currentCorrelationId() ?? null]);
        id = row.job_id;
      }
      await this.requestInference(tx, [{ jobId: id, spectrumId: dto.spectrumId }], mv);
      return id;
    });
    this.relay.wake();
    return toJobDto(await this.jobs.findOneByOrFail({ id: jobId }));
  }

  async createBatch(user: AuthUser, dto: CreateBatchDto): Promise<BatchDto> {
    const mv = await this.checkInputs(user, dto.spectrumIds, dto.modelVersionId);
    const batchId = await this.db.transaction(async (tx) => {
      const [b] = await tx.query('INSERT INTO retrieval.batches (owner_user_id, label) VALUES ($1, $2) RETURNING batch_id', [user.userId, dto.label]);
      const created: { job_id: string; spectrum_id: string }[] = await tx.query(
        `INSERT INTO retrieval.jobs (spectrum_id, batch_id, model_version_id, job_status_id, correlation_id)
         SELECT unnest($1::uuid[]), $2, $3, $4, $5
         ON CONFLICT (spectrum_id, model_version_id) DO NOTHING
         RETURNING job_id, spectrum_id`, // a spectrum already run with this model keeps its job and result
        [[...new Set(dto.spectrumIds)], b.batch_id, dto.modelVersionId, JobStatus.queued, currentCorrelationId() ?? null]);
      await this.requestInference(tx, created.map((c) => ({ jobId: c.job_id, spectrumId: c.spectrum_id })), mv);
      return b.batch_id as string;
    });
    this.relay.wake();
    return this.batch(user, batchId);
  }

  /** Writes one InferenceRequested command per job into the outbox (same transaction as the jobs). */
  private async requestInference(tx: EntityManager, jobs: { jobId: string; spectrumId: string }[], mv: ModelVersion): Promise<void> {
    if (!jobs.length) return;
    const rows: { spectrum_id: string; wavelength_um: number; depth: number; depth_err: number }[] =
      await tx.query(POINTS_SQL, [jobs.map((j) => j.spectrumId)]);
    const bySpectrum = new Map<string, { wavelength_um: number; depth: number; depth_err: number }[]>();
    for (const r of rows) {
      const list = bySpectrum.get(r.spectrum_id) ?? [];
      list.push({ wavelength_um: r.wavelength_um, depth: r.depth, depth_err: r.depth_err });
      bySpectrum.set(r.spectrum_id, list);
    }
    for (const j of jobs) {
      await writeOutbox(tx, 'retrieval', 'InferenceRequested', inferenceRequested(j.jobId, mv, bySpectrum.get(j.spectrumId) ?? []));
    }
    jobsQueued.inc(jobs.length);
  }

  async job(user: AuthUser, id: string): Promise<JobDto> {
    const rows = await this.db.query(
      'SELECT j.job_id FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id WHERE j.job_id = $1 AND s.owner_user_id = $2', [id, user.userId]);
    if (!rows.length) throw new NotFoundException('No such job');
    return toJobDto(await this.jobs.findOneByOrFail({ id }));
  }

  async batch(user: AuthUser, id: string): Promise<BatchDto> {
    const [b] = await this.db.query('SELECT * FROM retrieval.batch_progress WHERE batch_id = $1 AND owner_user_id = $2', [id, user.userId]);
    if (!b) throw new NotFoundException('No such batch');
    return toBatchDto(b);
  }

  /* ---------- Message handlers (queues retrieval.inference-events and retrieval.registry-events) ----------
   * Each handler records the message in the inbox in the same transaction as its change, so a repeated delivery
   * changes nothing. A job moves queued → running → succeeded or failed. One exception: ResultStored makes a failed
   * job succeeded, because the registry holds its result (e.g. a job failed by the timeout below while the registry
   * was down, whose result was stored after the registry came back). Retry of a failed job queues it again.
   */

  /**
   * A running job that has had no answer for JOB_TIMEOUT_MINUTES fails, so a lost or dead-lettered message cannot
   * leave it running for ever (the user may Retry). A queued job is not touched: it waits for the worker, however long.
   */
  async failStaleJobs(): Promise<number> {
    const rows: { job_id: string }[] = await this.db.query(
      `UPDATE retrieval.jobs SET job_status_id = $1, finished_at = now(), error_message = $2
       WHERE job_status_id = $3 AND started_at < now() - make_interval(mins => $4) RETURNING job_id`,
      [JobStatus.failed, 'The retrieval took too long and was stopped. Try again.', JobStatus.running, JOB_TIMEOUT_MINUTES]);
    if (rows.length) {
      jobsFinished.inc({ status: 'failed' }, rows.length);
      this.logger.write('warn', 'running jobs failed after the timeout', { jobs: rows.map((r) => r.job_id), minutes: JOB_TIMEOUT_MINUTES });
    }
    return rows.length;
  }

  /** InferenceStarted: the worker took the job. */
  async onInferenceStarted(body: { jobId: string; startedAt: string }, env: Envelope): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (!(await firstDelivery(tx, 'retrieval', env.messageId, env.type))) return;
      await tx.query(`UPDATE retrieval.jobs SET job_status_id = $2, started_at = $3 WHERE job_id = $1 AND job_status_id = $4`,
        [body.jobId, JobStatus.running, body.startedAt, JobStatus.queued]);
    });
  }

  /**
   * InferenceCompleted: build the result with its provenance and announce it (ResultProduced) for the registry. The job
   * stays running until the registry confirms that the result is stored (ResultStored), so a client that sees
   * "succeeded" always finds the result.
   */
  async onInferenceCompleted(body: InferenceCompleted, env: Envelope): Promise<void> {
    const [job] = await this.db.query(`
      SELECT j.job_status_id, j.model_version_id, s.owner_user_id, s.checksum_sha256
      FROM retrieval.jobs j JOIN retrieval.spectra s ON s.spectrum_id = j.spectrum_id WHERE j.job_id = $1`, [body.jobId]);
    if (!job) throw new Error(`job ${body.jobId} does not exist`);
    if (job.job_status_id === JobStatus.succeeded || job.job_status_id === JobStatus.failed) return; // already decided
    const mv = await this.deps.modelVersion(job.model_version_id, 60_000); // catalog: parameter IDs, model file, training data
    await this.db.transaction(async (tx) => {
      if (!(await firstDelivery(tx, 'retrieval', env.messageId, env.type))) return;
      await writeOutbox(tx, 'retrieval', 'ResultProduced', resultProduced(body, job, mv));
      await tx.query(`UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, $3) WHERE job_id = $1 AND job_status_id IN ($4, $2)`,
        [body.jobId, JobStatus.running, body.startedAt, JobStatus.queued]);
    });
    this.relay.wake();
  }

  /** InferenceFailed: the run cannot be done; the user sees the reason and may Retry. */
  async onInferenceFailed(body: { jobId: string; reason: string; finishedAt: string }, env: Envelope): Promise<void> {
    await this.fail(body.jobId, body.reason, env);
  }

  /** ResultStored: the registry holds the result; the job has succeeded. */
  async onResultStored(body: { jobId: string; resultId: string }, env: Envelope): Promise<void> {
    const changed = await this.db.transaction(async (tx) => {
      if (!(await firstDelivery(tx, 'retrieval', env.messageId, env.type))) return 0;
      const rows = await tx.query(
        // started_at: a job queued again by Retry has none yet when a late ResultStored arrives (CHECK jobs_check1).
        `UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, now()), finished_at = now(), error_message = NULL
         WHERE job_id = $1 AND job_status_id <> $2 RETURNING job_id`,
        [body.jobId, JobStatus.succeeded]);
      return rows.length;
    });
    if (changed) jobsFinished.inc({ status: 'succeeded' });
  }

  /** ResultRejected: the registry could not store the result (compensation: the job fails with the reason). */
  async onResultRejected(body: { jobId: string; reason: string }, env: Envelope): Promise<void> {
    await this.fail(body.jobId, `The result could not be stored: ${body.reason}`, env);
  }

  /** A message about a job could not be handled after all retries: the job fails instead of staying open. */
  async onExhausted(body: { jobId?: string }, env: Envelope, error: Error): Promise<void> {
    if (body?.jobId) await this.fail(body.jobId, 'The result could not be processed. Try again in a minute.', env, error.message);
  }

  /**
   * A message about a job breaks its contract (it goes to the dead-letter queue): the job fails instead of waiting.
   * Not recorded in the inbox: the message may have no valid ID, and the update only changes an open job anyway.
   */
  async onInvalid(body: unknown, env: Envelope, problem: string): Promise<void> {
    const jobId = (body as { jobId?: unknown } | undefined)?.jobId;
    if (typeof jobId !== 'string' || !UUID_RE.test(jobId)) return;
    await this.fail(jobId, 'A service sent an invalid answer for this job. Try again in a minute.', undefined, problem);
  }

  private async fail(jobId: string, reason: string, env: Envelope | undefined, detail?: string): Promise<void> {
    const changed = await this.db.transaction(async (tx) => {
      if (env && !(await firstDelivery(tx, 'retrieval', env.messageId, env.type))) return 0;
      // A job that fails before it started (invalid command, worker gave up) gets started_at = finished_at: the table
      // requires a start time for every finished job (CHECK on retrieval.jobs, migration 0003).
      const rows = await tx.query(
        `UPDATE retrieval.jobs SET job_status_id = $2, started_at = COALESCE(started_at, now()), finished_at = now(), error_message = $3
         WHERE job_id = $1 AND job_status_id IN ($4, $5) RETURNING job_id`,
        [jobId, JobStatus.failed, reason.slice(0, 500), JobStatus.queued, JobStatus.running]);
      return rows.length;
    });
    if (changed) {
      jobsFinished.inc({ status: 'failed' });
      this.logger.write('warn', 'retrieval job failed', { jobId, reason, detail });
    }
  }
}
