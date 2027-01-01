import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  AuthUser,
  Cache,
  Envelope,
  JsonLogger,
  MODEL_STAGE,
  MODEL_STATUS_ACTIVE,
  OutboxRelay,
  STAFF_ROLES,
  VISIBILITY,
  businessCounter,
  cacheTtl,
  currentCorrelationId,
} from '@exo/common';
import { Dependencies, ModelVersion } from './clients';
import { RETRIEVAL_RELAY } from './messaging.tokens';
import { InferenceCompleted, inferenceRequested, jobQueued, resultProduced } from './messages';
import {
  BatchDto,
  CreateBatchDto,
  CreateJobDto,
  GridDto,
  JobDto,
  SpectrumDetailDto,
  SpectrumDto,
  UploadSpectrumDto,
} from './dto';
import { JOB_STATUS_NAME, JobEntity, JobStatus } from './entities';
import { BatchRow, RetrievalRepository, RetrievalTx } from './retrieval.repository';
import { MAX_FILE_BYTES, SpectrumFormatError, SpectrumPoint, parseSpectrumCsv } from './spectrum-csv';

const NO_GRID = 'No wavelength grid is configured yet.';
const NO_JOB = 'No such job';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A running job without an answer for this long fails (failStaleJobs). Inference of one spectrum takes milliseconds. */
export const JOB_TIMEOUT_MINUTES = 15;

const jobsFinished = businessCounter(
  'exo_retrieval_jobs_finished_total',
  'Retrieval jobs that ended, by status (succeeded, failed)',
  ['status'],
);
const jobsQueued = businessCounter(
  'exo_retrieval_jobs_queued_total',
  'Retrieval jobs queued for inference (single jobs and jobs of batches)',
);

function toJobDto(j: JobEntity): JobDto {
  return {
    id: j.id,
    spectrumId: j.spectrumId,
    batchId: j.batchId ?? undefined,
    modelVersionId: j.modelVersionId,
    status: JOB_STATUS_NAME[j.statusId],
    submittedAt: j.submittedAt,
    startedAt: j.startedAt ?? undefined,
    finishedAt: j.finishedAt ?? undefined,
    error: j.errorMessage ?? undefined,
  };
}

function toBatchDto(b: BatchRow): BatchDto {
  return {
    id: b.batch_id,
    label: b.label,
    submittedAt: b.submitted_at,
    jobsTotal: Number(b.jobs_total),
    jobsSucceeded: Number(b.jobs_succeeded),
    jobsFailed: Number(b.jobs_failed),
    jobsOpen: Number(b.jobs_open),
  };
}

@Injectable()
export class RetrievalService {
  private readonly logger = new JsonLogger('retrieval');

  constructor(
    private readonly repo: RetrievalRepository,
    private readonly deps: Dependencies,
    private readonly cache: Cache,
    @Inject(RETRIEVAL_RELAY) private readonly relay: Pick<OutboxRelay, 'wake'>,
  ) {}

  /** UC-1 steps 1–2: validate the file against the grid, then store the spectrum and its points in one transaction. */
  async upload(user: AuthUser, file: Express.Multer.File | undefined, meta: UploadSpectrumDto): Promise<SpectrumDto> {
    if (!file) throw new BadRequestException('Choose a CSV file to upload.');
    if (file.size > MAX_FILE_BYTES) throw new UnprocessableEntityException('Choose a CSV file of up to 100 MB.');
    if (!/\.csv$/i.test(file.originalname))
      throw new UnprocessableEntityException('Choose a CSV file of up to 100 MB.');
    const grid = await this.repo.activeGrid();
    if (!grid) throw new UnprocessableEntityException(NO_GRID);
    const bins = await this.repo.gridBins(grid.gridId, 'bin');

    let points: SpectrumPoint[];
    try {
      points = parseSpectrumCsv(file.buffer.toString('utf8'), bins, grid.code);
    } catch (e) {
      if (e instanceof SpectrumFormatError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
    const checksum = createHash('sha256').update(file.buffer).digest('hex');

    // The same file (same SHA-256) is stored once per user (UNIQUE owner + checksum); say so in words.
    const dup = await this.repo.spectrumIdByChecksum(user.userId, checksum);
    if (dup)
      throw new ConflictException(
        `You have already uploaded this file (spectrum ${dup}). Use that spectrum, or change the file.`,
      );
    const row = await this.repo.transaction((tx) =>
      tx.insertSpectrum(user.userId, grid.gridId, file.originalname, checksum, points, meta),
    );
    return {
      id: row.spectrumId,
      fileName: file.originalname,
      checksumSha256: checksum,
      grid: grid.code,
      bins: points.length,
      uploadedAt: row.uploadedAt,
      source: meta.source,
      reductionPipeline: meta.reductionPipeline,
      targetName: meta.targetName,
    };
  }

  /** The wavelength grid files must match; the interface checks a file against it before upload (UX spec S1 step 2). */
  async grid(): Promise<GridDto> {
    // The grid changes only by a migration; the web app asks for it before every upload (cached, TTL 300 s).
    const grid = await this.cache.getOrLoad('grid', 'active', cacheTtl('grid', 300), async () => {
      const g = await this.repo.activeGrid();
      return (
        g && { code: g.code, bins: await this.repo.gridBins(g.gridId, 'wavelength'), maxFileBytes: MAX_FILE_BYTES }
      );
    });
    if (!grid) throw new UnprocessableEntityException(NO_GRID);
    return { ...grid, maxFileBytes: MAX_FILE_BYTES };
  }

  /**
   * Input spectrum of a result (UX spec Figure 7). The owner always sees it; curators and admins only when the
   * registry says the result is shared or public (BA US-5.4: private uploads stay private).
   */
  async spectrumOfJob(user: AuthUser, jobId: string): Promise<SpectrumDetailDto> {
    const row = await this.repo.spectrumOfJob(jobId);
    if (!row) throw new NotFoundException(NO_JOB);
    if (row.ownerUserId !== user.userId) {
      const staff = user.roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));
      if (!staff) throw new NotFoundException(NO_JOB);
      let visibility: string;
      try {
        visibility = (await this.deps.resultVisibility(jobId)).visibility;
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() === 404) throw new NotFoundException(NO_JOB);
        throw new ServiceUnavailableException(
          'The registry cannot be reached, so access cannot be checked. Try again in a minute.',
        );
      }
      if (visibility === VISIBILITY.private) throw new NotFoundException(NO_JOB);
    }
    const points = await this.repo.spectrumPoints(row.spectrumId);
    return {
      id: row.spectrumId,
      fileName: row.fileName,
      checksumSha256: row.checksumSha256,
      grid: row.grid,
      bins: points.length,
      uploadedAt: row.uploadedAt,
      source: row.source,
      reductionPipeline: row.reductionPipeline,
      targetName: row.targetName ?? undefined,
      points,
    };
  }

  async myBatches(user: AuthUser): Promise<BatchDto[]> {
    return (await this.repo.batchesOf(user.userId)).map(toBatchDto);
  }

  mySpectra(user: AuthUser): Promise<SpectrumDto[]> {
    return this.repo.spectraOf(user.userId);
  }

  /** Only the owner may run a retrieval on a spectrum; only calibrated, active model versions may be used. */
  private async checkInputs(user: AuthUser, spectrumIds: string[], modelVersionId: string): Promise<ModelVersion> {
    const owned = await this.repo.countOwnedSpectra(spectrumIds, user.userId);
    if (owned !== new Set(spectrumIds).size)
      throw new NotFoundException('One or more spectra do not exist or are not yours');
    const mv = await this.deps.modelVersion(modelVersionId);
    if (mv.stage !== MODEL_STAGE.retrieval) {
      throw new UnprocessableEntityException(
        'This model version is not an atmospheric retrieval model and cannot be used here.',
      );
    }
    if (mv.status !== MODEL_STATUS_ACTIVE || !mv.calibrationPassed) {
      throw new UnprocessableEntityException(
        'This model version has not passed its calibration report and cannot be used.',
      );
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
    const existing = await this.repo.findJob(dto.spectrumId, dto.modelVersionId);
    if (existing && existing.statusId !== JobStatus.failed) return toJobDto(existing);
    const cid = currentCorrelationId() ?? null;
    const jobId = await this.repo.transaction(async (tx) => {
      let id: string;
      if (existing) {
        // Only a job that is still failed is queued again: two Retry clicks at once send one command, not two.
        if (!(await tx.requeueFailedJob(existing.id, cid))) return existing.id;
        id = existing.id;
      } else {
        id = await tx.insertJob(dto.spectrumId, dto.modelVersionId, cid);
      }
      await this.requestInference(tx, [{ jobId: id, spectrumId: dto.spectrumId }], mv, user.userId);
      return id;
    });
    this.relay.wake();
    return toJobDto(await this.repo.jobById(jobId));
  }

  async createBatch(user: AuthUser, dto: CreateBatchDto): Promise<BatchDto> {
    const mv = await this.checkInputs(user, dto.spectrumIds, dto.modelVersionId);
    const batchId = await this.repo.transaction(async (tx) => {
      const id = await tx.insertBatch(user.userId, dto.label);
      const created = await tx.insertBatchJobs(
        id,
        [...new Set(dto.spectrumIds)],
        dto.modelVersionId,
        currentCorrelationId() ?? null,
      );
      await this.requestInference(tx, created, mv, user.userId, id);
      return id;
    });
    this.relay.wake();
    return this.batch(user, batchId);
  }

  /** Writes InferenceRequested + JobQueued into the outbox (same transaction as the jobs). */
  private async requestInference(
    tx: RetrievalTx,
    jobs: { jobId: string; spectrumId: string }[],
    mv: ModelVersion,
    ownerUserId: string,
    batchId?: string,
  ): Promise<void> {
    if (!jobs.length) return;
    const bySpectrum = await tx.pointsBySpectrum(jobs.map((j) => j.spectrumId));
    const queuedAt = new Date().toISOString();
    for (const j of jobs) {
      const points = bySpectrum.get(j.spectrumId) ?? [];
      // Emit JobQueued before InferenceRequested so analytics sees the queued transition before fast workers start.
      await tx.writeOutbox(
        'JobQueued',
        jobQueued(j.jobId, mv.id, ownerUserId, Math.max(points.length, 1), queuedAt, batchId),
      );
      await tx.writeOutbox('InferenceRequested', inferenceRequested(j.jobId, mv, points));
    }
    jobsQueued.inc(jobs.length);
  }

  async job(user: AuthUser, id: string): Promise<JobDto> {
    if (!(await this.repo.isJobOwnedBy(id, user.userId))) throw new NotFoundException(NO_JOB);
    return toJobDto(await this.repo.jobById(id));
  }

  async batch(user: AuthUser, id: string): Promise<BatchDto> {
    const b = await this.repo.batchOf(id, user.userId);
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
    const jobs = await this.repo.failStaleRunningJobs(
      JOB_TIMEOUT_MINUTES,
      'The retrieval took too long and was stopped. Try again.',
    );
    if (jobs.length) {
      jobsFinished.inc({ status: 'failed' }, jobs.length);
      this.logger.write('warn', 'running jobs failed after the timeout', { jobs, minutes: JOB_TIMEOUT_MINUTES });
    }
    return jobs.length;
  }

  /** InferenceStarted: the worker took the job. */
  async onInferenceStarted(body: { jobId: string; startedAt: string }, env: Envelope): Promise<void> {
    await this.repo.transaction(async (tx) => {
      if (!(await tx.firstDelivery(env.messageId, env.type))) return;
      await tx.markStarted(body.jobId, body.startedAt);
    });
  }

  /**
   * InferenceCompleted: build the result with its provenance and announce it (ResultProduced) for the registry. The job
   * stays running until the registry confirms that the result is stored (ResultStored), so a client that sees
   * "succeeded" always finds the result.
   */
  async onInferenceCompleted(body: InferenceCompleted, env: Envelope): Promise<void> {
    const job = await this.repo.jobForResult(body.jobId);
    if (!job) throw new Error(`job ${body.jobId} does not exist`);
    if (job.job_status_id === JobStatus.succeeded || job.job_status_id === JobStatus.failed) return; // already decided
    const mv = await this.deps.modelVersion(job.model_version_id, true); // catalog (cached): parameter IDs, model file, training data
    await this.repo.transaction(async (tx) => {
      if (!(await tx.firstDelivery(env.messageId, env.type))) return;
      await tx.writeOutbox('ResultProduced', resultProduced(body, job, mv));
      await tx.markRunning(body.jobId, body.startedAt);
    });
    this.relay.wake();
  }

  /** InferenceFailed: the run cannot be done; the user sees the reason and may Retry. */
  async onInferenceFailed(body: { jobId: string; reason: string; finishedAt: string }, env: Envelope): Promise<void> {
    await this.fail(body.jobId, body.reason, env);
  }

  /** ResultStored: the registry holds the result; the job has succeeded. */
  async onResultStored(body: { jobId: string; resultId: string }, env: Envelope): Promise<void> {
    const changed = await this.repo.transaction(async (tx) => {
      if (!(await tx.firstDelivery(env.messageId, env.type))) return false;
      return tx.markSucceeded(body.jobId);
    });
    if (changed) jobsFinished.inc({ status: 'succeeded' });
  }

  /** ResultRejected: the registry could not store the result (compensation: the job fails with the reason). */
  async onResultRejected(body: { jobId: string; reason: string }, env: Envelope): Promise<void> {
    await this.fail(body.jobId, `The result could not be stored: ${body.reason}`, env);
  }

  /** A message about a job could not be handled after all retries: the job fails instead of staying open. */
  async onExhausted(body: { jobId?: string }, env: Envelope, error: Error): Promise<void> {
    if (body?.jobId)
      await this.fail(body.jobId, 'The result could not be processed. Try again in a minute.', env, error.message);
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
    const changed = await this.repo.transaction(async (tx) => {
      if (env && !(await tx.firstDelivery(env.messageId, env.type))) return false;
      return tx.markFailed(jobId, reason);
    });
    if (changed) {
      jobsFinished.inc({ status: 'failed' });
      this.logger.write('warn', 'retrieval job failed', { jobId, reason, detail });
    }
  }
}
