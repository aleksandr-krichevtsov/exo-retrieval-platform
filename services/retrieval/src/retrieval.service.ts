import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, In, Repository } from 'typeorm';
import { AuthUser, JsonLogger, currentCorrelationId } from '@exo/common';
import { Dependencies, ModelVersion } from './clients';
import { BatchDto, CreateBatchDto, CreateJobDto, GridDto, JobDto, SpectrumDetailDto, SpectrumDto } from './dto';
import { JOB_STATUS_NAME, JobEntity, JobStatus } from './entities';
import { GridBin, MAX_FILE_BYTES, SpectrumFormatError, SpectrumPoint, parseSpectrumCsv } from './spectrum-csv';

const ACTIVE_GRID_SQL = 'SELECT grid_id, code FROM retrieval.wavelength_grids ORDER BY grid_id LIMIT 1';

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

  async createJob(user: AuthUser, dto: CreateJobDto): Promise<JobDto> {
    const mv = await this.checkInputs(user, [dto.spectrumId], dto.modelVersionId);
    // One job per spectrum and model version (UNIQUE in retrieval.jobs). Asking again returns the same job, so the
    // client can poll it and open its result; a failed job is queued again (UX spec S1-E1, Retry).
    const existing = await this.jobs.findOne({ where: { spectrumId: dto.spectrumId, modelVersionId: dto.modelVersionId } });
    if (existing) {
      if (existing.statusId !== JobStatus.failed) return toJobDto(existing);
      await this.jobs.update({ id: existing.id }, {
        statusId: JobStatus.queued, submittedAt: new Date(), startedAt: null, finishedAt: null, errorMessage: null,
        correlationId: currentCorrelationId() ?? null,
      });
      setImmediate(() => void this.process(existing.id, user, mv));
      return toJobDto(await this.jobs.findOneByOrFail({ id: existing.id }));
    }
    const job = await this.jobs.save(this.jobs.create({
      spectrumId: dto.spectrumId, modelVersionId: dto.modelVersionId, statusId: JobStatus.queued, correlationId: currentCorrelationId() ?? null,
    }));
    setImmediate(() => void this.process(job.id, user, mv));
    return toJobDto(job);
  }

  async createBatch(user: AuthUser, dto: CreateBatchDto): Promise<BatchDto> {
    const mv = await this.checkInputs(user, dto.spectrumIds, dto.modelVersionId);
    const batchId = await this.db.transaction(async (tx) => {
      const [b] = await tx.query('INSERT INTO retrieval.batches (owner_user_id, label) VALUES ($1, $2) RETURNING batch_id', [user.userId, dto.label]);
      await tx.query(`INSERT INTO retrieval.jobs (spectrum_id, batch_id, model_version_id, job_status_id, correlation_id)
                      SELECT unnest($1::uuid[]), $2, $3, $4, $5
                      ON CONFLICT (spectrum_id, model_version_id) DO NOTHING`, // already run with this model: result exists
        [[...new Set(dto.spectrumIds)], b.batch_id, dto.modelVersionId, JobStatus.queued, currentCorrelationId() ?? null]);
      return b.batch_id as string;
    });
    setImmediate(() => void this.processBatch(batchId, user, mv));
    return this.batch(user, batchId);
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

  private async processBatch(batchId: string, user: AuthUser, mv: ModelVersion): Promise<void> {
    const queued = await this.jobs.find({ where: { batchId, statusId: In([JobStatus.queued]) }, order: { submittedAt: 'ASC' } });
    for (const job of queued) await this.process(job.id, user, mv); // one at a time: inference runs on one CPU core (K1)
  }

  /**
   * Runs one job: queued → running → inference → result stored in the registry → succeeded.
   * Any failure ends the job as failed with a message the user can act on; the rest of a batch continues.
   */
  async process(jobId: string, user: AuthUser, mv: ModelVersion): Promise<void> {
    const started = new Date();
    await this.jobs.update({ id: jobId }, { statusId: JobStatus.running, startedAt: started });
    try {
      const job = await this.jobs.findOneByOrFail({ id: jobId });
      const [spectrum] = await this.db.query('SELECT checksum_sha256 FROM retrieval.spectra WHERE spectrum_id = $1', [job.spectrumId]);
      const points = await this.db.query(`
        SELECT b.wavelength_um::float8 AS wavelength_um, p.transit_depth AS depth, p.depth_uncertainty AS depth_err
        FROM retrieval.spectrum_points p JOIN retrieval.grid_bins b ON b.grid_id = p.grid_id AND b.bin_index = p.bin_index
        WHERE p.spectrum_id = $1 ORDER BY b.wavelength_um`, [job.spectrumId]);

      const out = await this.deps.infer({ modelVersionId: mv.id, parameters: mv.parameters.map((p) => p.code), spectrum: points });
      const ended = new Date();
      const inDistribution = out.oodScore <= out.oodThreshold;
      const byCode = new Map(mv.parameters.map((p) => [p.code, p.id]));
      await this.deps.storeResult({
        jobId, ownerUserId: user.userId, modelVersionId: mv.id,
        isInDistribution: inDistribution, oodScore: out.oodScore, oodThreshold: out.oodThreshold,
        oodReason: inDistribution ? undefined : `Distance score ${out.oodScore.toFixed(1)} is above the threshold ${out.oodThreshold}`,
        parameters: out.parameters.filter((p) => byCode.has(p.code)).map((p) => ({
          parameterId: byCode.get(p.code), median: p.median, ci68Low: p.ci68[0], ci68High: p.ci68[1], ci95Low: p.ci95[0], ci95High: p.ci95[1],
        })),
        provenance: {
          spectrumSha256: spectrum.checksum_sha256, modelArtifactSha256: mv.artifactSha256, datasetVersionId: mv.trainedOnDatasetVersionId,
          softwareVersion: out.softwareVersion, activityStartedAt: started.toISOString(), activityEndedAt: ended.toISOString(),
          agentUserId: user.userId, agentService: 'retrieval-service',
        },
      });
      await this.jobs.update({ id: jobId }, { statusId: JobStatus.succeeded, finishedAt: new Date() });
    } catch (e) {
      const reason = (e as Error).message ?? 'unknown error';
      this.logger.write('error', 'retrieval job failed', { jobId, reason });
      await this.jobs.update({ id: jobId }, { statusId: JobStatus.failed, finishedAt: new Date(), errorMessage: reason.slice(0, 500) });
    }
  }

}
