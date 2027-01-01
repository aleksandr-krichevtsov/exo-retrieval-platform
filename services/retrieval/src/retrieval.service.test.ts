import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Cache } from '@exo/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UploadSpectrumDto } from './dto';
import { JobStatus } from './entities';
import { RetrievalController } from './retrieval.controller';
import { RetrievalService } from './retrieval.service';

/*
 * Business rules of the retrieval service over an in-memory repository (the SQL itself runs in the integration test
 * and in scripts/e2e.sh): file checks, ownership, which model versions may be used, idempotent jobs, Retry,
 * who may see an input spectrum, batches, and the handling of the worker's answers.
 */
const TOM = { userId: 'u-tom', roles: ['researcher'] } as never;
const LEA = { userId: 'u-lea', roles: ['researcher'] } as never;
const ANNA = { userId: 'u-anna', roles: ['curator'] } as never;
const MV_OK = {
  id: 'mv-ok',
  stage: 2,
  status: 'active',
  calibrationPassed: true,
  artifactSha256: 'a'.repeat(64),
  trainedOnDatasetVersionId: 'dv-1',
  parameters: [{ id: 1, code: 'temperature' }],
};
const env = (type: string, messageId = 'm-1') => ({ messageId, type, queue: 'q', attempt: 1 }) as never;
const GRID = [1.0, 1.9, 2.8];
const META = { source: 'Simulation, test grid', reductionPipeline: 'none: forward model' };
const file = (text: string, name = 'spectrum.csv') =>
  ({ originalname: name, size: Buffer.byteLength(text), buffer: Buffer.from(text) }) as Express.Multer.File;
const goodCsv = (shift = 0) =>
  'wavelength_um,depth,depth_err\n' + GRID.map((w) => `${w},${0.0145 + shift},0.00005`).join('\n') + '\n';

function setup(
  opts: { grid?: boolean; visibility?: string | 'registry-down' | 'no-result'; mv?: Partial<typeof MV_OK> } = {},
) {
  const spectra = new Map<string, { owner: string; checksum: string; points: number; meta: typeof META }>();
  const jobs = new Map<
    string,
    { id: string; spectrumId: string; modelVersionId: string; statusId: number; batchId?: string; submittedAt: Date }
  >();
  const outbox: { type: string; body: any }[] = [];
  const inbox = new Set<string>();
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;
  const tx = {
    firstDelivery: async (mid: string) => (inbox.has(mid) ? false : (inbox.add(mid), true)),
    writeOutbox: async (type: string, body: unknown) => {
      outbox.push({ type, body });
      return id('msg');
    },
    insertSpectrum: async (
      owner: string,
      _g: number,
      _f: string,
      checksum: string,
      points: unknown[],
      meta: typeof META,
    ) => {
      const s = id('sp');
      spectra.set(s, { owner, checksum, points: points.length, meta });
      return { spectrumId: s, uploadedAt: new Date(0) };
    },
    requeueFailedJob: async (jobId: string) => {
      const j = jobs.get(jobId)!;
      if (j.statusId !== JobStatus.failed) return false;
      j.statusId = JobStatus.queued;
      return true;
    },
    insertJob: async (spectrumId: string, modelVersionId: string) => {
      const j = id('job');
      jobs.set(j, { id: j, spectrumId, modelVersionId, statusId: JobStatus.queued, submittedAt: new Date(0) });
      return j;
    },
    insertBatch: async () => id('batch'),
    insertBatchJobs: async (batchId: string, spectrumIds: string[], mv: string) =>
      spectrumIds
        .filter((s) => ![...jobs.values()].some((j) => j.spectrumId === s && j.modelVersionId === mv))
        .map((s) => {
          const j = id('job');
          jobs.set(j, {
            id: j,
            spectrumId: s,
            modelVersionId: mv,
            statusId: JobStatus.queued,
            batchId,
            submittedAt: new Date(0),
          });
          return { jobId: j, spectrumId: s };
        }),
    pointsBySpectrum: async (ids: string[]) =>
      new Map(ids.map((s) => [s, GRID.map((w) => ({ wavelength_um: w, depth: 0.01, depth_err: 5e-5 }))])),
    markStarted: async (j: string) => {
      const job = jobs.get(j);
      if (job?.statusId === JobStatus.queued) job.statusId = JobStatus.running;
    },
    markRunning: async (j: string) => {
      const job = jobs.get(j)!;
      if ([JobStatus.queued, JobStatus.running].includes(job.statusId as never)) job.statusId = JobStatus.running;
    },
    markSucceeded: async (j: string) => {
      const job = jobs.get(j)!;
      if (job.statusId === JobStatus.succeeded) return false;
      job.statusId = JobStatus.succeeded;
      return true;
    },
    markFailed: async (j: string) => {
      const job = jobs.get(j);
      if (!job || ![JobStatus.queued, JobStatus.running].includes(job.statusId as never)) return false;
      job.statusId = JobStatus.failed;
      return true;
    },
  };
  const repo = {
    transaction: (work: (t: typeof tx) => Promise<unknown>) => work(tx),
    activeGrid: async () => (opts.grid === false ? undefined : { gridId: 1, code: 'test-8' }),
    gridBins: async () => GRID.map((w, i) => ({ binIndex: i, wavelengthUm: w })),
    spectrumIdByChecksum: async (owner: string, checksum: string) =>
      [...spectra].find(([, s]) => s.owner === owner && s.checksum === checksum)?.[0],
    spectrumOfJob: async (jobId: string) => {
      const j = jobs.get(jobId);
      if (!j) return undefined;
      const s = spectra.get(j.spectrumId)!;
      return {
        spectrumId: j.spectrumId,
        ownerUserId: s.owner,
        fileName: 'f.csv',
        checksumSha256: s.checksum,
        uploadedAt: new Date(0),
        grid: 'test-8',
        source: s.meta.source,
        reductionPipeline: s.meta.reductionPipeline,
        targetName: null,
      };
    },
    spectrumPoints: async () => GRID.map((w) => ({ wavelengthUm: w, depth: 0.01, depthErr: 5e-5 })),
    batchesOf: async () => [
      {
        batch_id: 'b-1',
        label: 'L',
        submitted_at: new Date(0),
        jobs_total: '2',
        jobs_succeeded: '1',
        jobs_failed: '0',
        jobs_open: '1',
      },
    ],
    batchOf: async (b: string, owner: string) =>
      owner === 'u-tom' && b.startsWith('batch')
        ? {
            batch_id: b,
            label: 'L',
            submitted_at: new Date(0),
            jobs_total: '3',
            jobs_succeeded: '0',
            jobs_failed: '0',
            jobs_open: '3',
          }
        : undefined,
    spectraOf: async (owner: string) => [...spectra].filter(([, s]) => s.owner === owner).map(([k]) => ({ id: k })),
    countOwnedSpectra: async (ids: string[], owner: string) =>
      new Set(ids.filter((i) => spectra.get(i)?.owner === owner)).size,
    findJob: async (s: string, mv: string) =>
      [...jobs.values()].find((j) => j.spectrumId === s && j.modelVersionId === mv) ?? null,
    jobById: async (j: string) => jobs.get(j)!,
    isJobOwnedBy: async (j: string, owner: string) => spectra.get(jobs.get(j)?.spectrumId ?? '')?.owner === owner,
    jobForResult: async (j: string) => {
      const job = jobs.get(j);
      return (
        job && {
          job_status_id: job.statusId,
          model_version_id: job.modelVersionId,
          owner_user_id: 'u-tom',
          checksum_sha256: 'c'.repeat(64),
          source: META.source,
          reduction_pipeline: META.reductionPipeline,
          target_name: null,
        }
      );
    },
    failStaleRunningJobs: async () =>
      [...jobs.values()]
        .filter((j) => j.statusId === JobStatus.running)
        .map((j) => {
          j.statusId = JobStatus.failed;
          return j.id;
        }),
  };
  const deps = {
    modelVersion: async () => ({ ...MV_OK, ...opts.mv }),
    resultVisibility: async () => {
      if (opts.visibility === 'registry-down') throw new Error('timeout');
      if (opts.visibility === 'no-result' || !opts.visibility) throw new NotFoundException();
      return { visibility: opts.visibility };
    },
  };
  let wakes = 0;
  const service = new RetrievalService(repo as never, deps as never, new Cache('retrieval', null), {
    wake: () => {
      wakes++;
    },
  });
  return { service, controller: new RetrievalController(service), jobs, outbox, spectra, wakes: () => wakes };
}

test('upload: missing, too large, not CSV, wrong format, no grid; a valid file is stored once per user', async () => {
  const { controller } = setup();
  await assert.rejects(controller.upload(TOM, META, undefined), BadRequestException);
  await assert.rejects(controller.upload(TOM, META, { ...file(goodCsv()), size: 101 * 1024 * 1024 }), /up to 100 MB/);
  await assert.rejects(controller.upload(TOM, META, file(goodCsv(), 'spectrum.txt')), UnprocessableEntityException);
  await assert.rejects(
    controller.upload(TOM, META, file('wavelength_um,depth,depth_err\n1.0,0.01,0.00005\n')),
    /wavelength bins/,
  );
  const ok = await controller.upload(TOM, META, file(goodCsv()));
  assert.equal(ok.bins, 3);
  assert.match(ok.checksumSha256, /^[0-9a-f]{64}$/);
  await assert.rejects(
    controller.upload(TOM, META, file(goodCsv())),
    (e: unknown) => e instanceof ConflictException && e.message.includes(ok.id),
  );
  assert.equal((await controller.upload(LEA, META, file(goodCsv()))).bins, 3, 'another user may upload the same file');
  await assert.rejects(setup({ grid: false }).controller.upload(TOM, META, file(goodCsv())), /No wavelength grid/);
  assert.deepEqual(
    (await controller.spectra(TOM)).map((s) => s.id),
    [ok.id],
  );
});

test('upload: source, reduction pipeline and target are kept with the spectrum (US-5.1, US-5.2)', async () => {
  const { controller, spectra } = setup();
  const meta = { source: 'JWST NIRSpec PRISM', reductionPipeline: 'Eureka!', targetName: 'WASP-39 b' };
  const dto = await controller.upload(TOM, meta, file(goodCsv()));
  assert.equal(dto.source, 'JWST NIRSpec PRISM');
  assert.equal(dto.reductionPipeline, 'Eureka!');
  assert.equal(dto.targetName, 'WASP-39 b');
  assert.deepEqual(spectra.get(dto.id)!.meta, meta);
});

test('upload fields: source and reduction pipeline are required and trimmed, the target is optional', async () => {
  const check = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(UploadSpectrumDto, body);
    return { dto, errors: (await validate(dto)).map((e) => e.property).sort() };
  };
  assert.deepEqual((await check({})).errors, ['reductionPipeline', 'source']);
  assert.deepEqual((await check({ source: '  ', reductionPipeline: 'x'.repeat(201) })).errors, [
    'reductionPipeline',
    'source',
  ]);
  assert.deepEqual((await check({ source: 'a\r=1+1', reductionPipeline: 'b\u0000', targetName: 'c\nd' })).errors, [
    'reductionPipeline',
    'source',
    'targetName',
  ]);
  const ok = await check({ source: ' Simulation ', reductionPipeline: 'none', targetName: '  ' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.dto.source, 'Simulation');
  assert.equal(ok.dto.targetName, undefined);
  assert.deepEqual((await check({ source: 'a', reductionPipeline: 'b', targetName: 'x'.repeat(101) })).errors, [
    'targetName',
  ]);
});

test('grid: bins in wavelength order with the file size limit; none configured is 422', async () => {
  const g = await setup().controller.grid();
  assert.deepEqual(
    g.bins.map((b) => b.wavelengthUm),
    GRID,
  );
  assert.equal(g.maxFileBytes, 100 * 1024 * 1024);
  await assert.rejects(setup({ grid: false }).service.grid(), UnprocessableEntityException);
});

test('jobs: only own spectra, only usable stage-2 models; one job per spectrum and model; Retry re-queues a failed job', async () => {
  const { controller, jobs, outbox, wakes } = setup();
  const sp = await controller.upload(TOM, META, file(goodCsv()));
  await assert.rejects(controller.createJob(LEA, { spectrumId: sp.id, modelVersionId: 'mv-ok' }), NotFoundException);
  await assert.rejects(
    setup({ mv: { stage: 1 } }).service.createJob(TOM, { spectrumId: 'x', modelVersionId: 'mv' }),
    NotFoundException,
  );
  const job = await controller.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
  assert.equal(job.status, 'queued');
  assert.equal(outbox.filter((o) => o.type === 'InferenceRequested').length, 1);
  assert.equal(outbox.filter((o) => o.type === 'JobQueued').length, 1);
  assert.equal(outbox[0].type, 'JobQueued');
  assert.deepEqual(outbox.find((o) => o.type === 'InferenceRequested')!.body.parameters, ['temperature']);
  assert.equal(wakes(), 1, 'the outbox relay is woken after the commit');
  assert.equal((await controller.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' })).id, job.id);
  assert.equal(
    outbox.filter((o) => o.type === 'InferenceRequested').length,
    1,
    'asking again does not send a second command',
  );
  jobs.get(job.id)!.statusId = JobStatus.failed;
  assert.equal((await controller.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' })).status, 'queued');
  assert.equal(outbox.filter((o) => o.type === 'InferenceRequested').length, 2, 'Retry sends the command again');
  assert.equal(outbox.filter((o) => o.type === 'JobQueued').length, 2, 'Retry emits JobQueued again');
  assert.equal((await controller.job(TOM, job.id)).id, job.id);
  await assert.rejects(controller.job(LEA, job.id), NotFoundException);
});

test('a model version that is not stage 2, not active or not calibrated cannot be used', async () => {
  for (const [mv, msg] of [
    [{ stage: 1 }, /not an atmospheric retrieval model/],
    [{ status: 'retired' }, /calibration/],
    [{ calibrationPassed: false }, /calibration/],
  ] as const) {
    const { service } = setup({ mv });
    const sp = await service.upload(TOM, file(goodCsv()), META);
    await assert.rejects(service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv' }), msg);
  }
});

test('input spectrum of a job: owner always; curator only when the result is not private; registry down is 503', async () => {
  const make = async (visibility?: string) => {
    const s = setup({ visibility });
    const sp = await s.service.upload(TOM, file(goodCsv()), META);
    const job = await s.service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
    return { ...s, job };
  };
  const a = await make('shared');
  assert.equal((await a.controller.spectrumOfJob(TOM, a.job.id)).points.length, 3);
  assert.equal((await a.controller.spectrumOfJob(ANNA, a.job.id)).bins, 3);
  await assert.rejects(
    a.controller.spectrumOfJob(LEA, a.job.id),
    NotFoundException,
    "a researcher never sees another user's spectrum",
  );
  await assert.rejects(a.controller.spectrumOfJob(TOM, 'job-none'), NotFoundException);
  const p = await make('private');
  await assert.rejects(p.controller.spectrumOfJob(ANNA, p.job.id), NotFoundException);
  const n = await make('no-result');
  await assert.rejects(n.controller.spectrumOfJob(ANNA, n.job.id), NotFoundException);
  const d = await make('registry-down');
  await assert.rejects(d.controller.spectrumOfJob(ANNA, d.job.id), ServiceUnavailableException);
});

test('batches: duplicates count once, already-run spectra keep their job; progress; another user gets 404', async () => {
  const { controller, outbox } = setup();
  const a = await controller.upload(TOM, META, file(goodCsv(0.001)));
  const b = await controller.upload(TOM, META, file(goodCsv(0.002)));
  await controller.createJob(TOM, { spectrumId: a.id, modelVersionId: 'mv-ok' });
  const batch = await controller.createBatch(TOM, {
    label: 'Survey',
    spectrumIds: [a.id, b.id, b.id],
    modelVersionId: 'mv-ok',
  });
  assert.equal(
    outbox.filter((o) => o.type === 'InferenceRequested').length,
    2,
    'one command for the job of a, one for the new job of b',
  );
  assert.equal(
    outbox.filter((o) => o.type === 'JobQueued').length,
    2,
    'one JobQueued analytics event per newly queued job',
  );
  assert.equal(batch.jobsTotal, 3);
  assert.equal((await controller.batches(TOM))[0].jobsOpen, 1);
  assert.equal((await controller.batch(TOM, batch.id)).id, batch.id);
  await assert.rejects(controller.batch(LEA, batch.id), NotFoundException);
});

test('answers of the worker: started → running; completed → ResultProduced once; unknown job throws; decided jobs are left alone', async () => {
  const { service, jobs, outbox } = setup();
  const sp = await service.upload(TOM, file(goodCsv()), META);
  const job = await service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
  await service.onInferenceStarted(
    { jobId: job.id, startedAt: '2026-12-05T00:00:00Z' },
    env('InferenceStarted', 'm-s'),
  );
  assert.equal(jobs.get(job.id)!.statusId, JobStatus.running);
  const completed = {
    jobId: job.id,
    startedAt: '2026-12-05T00:00:00Z',
    finishedAt: '2026-12-05T00:00:01Z',
    parameters: [{ code: 'temperature', median: 1, ci68: [0, 2], ci95: [-1, 3] }],
    oodScore: 0.5,
    oodThreshold: 3,
    softwareVersion: 'stub-0.1.0',
  } as never;
  await service.onInferenceCompleted(completed, env('InferenceCompleted', 'm-c'));
  await service.onInferenceCompleted(completed, env('InferenceCompleted', 'm-c'));
  assert.equal(outbox.filter((o) => o.type === 'ResultProduced').length, 1, 'a repeated delivery produces nothing');
  await assert.rejects(
    service.onInferenceCompleted(
      { ...(completed as object), jobId: 'job-none' } as never,
      env('InferenceCompleted', 'm-x'),
    ),
    /does not exist/,
  );
  await service.onResultStored({ jobId: job.id, resultId: 'r-1' }, env('ResultStored', 'm-r'));
  assert.equal(jobs.get(job.id)!.statusId, JobStatus.succeeded);
  await service.onInferenceCompleted(completed, env('InferenceCompleted', 'm-late'));
  assert.equal(outbox.filter((o) => o.type === 'ResultProduced').length, 1, 'a succeeded job is not produced again');

  // A failed job also ignores late InferenceCompleted (early status guard before outbox).
  const sp2 = await service.upload(TOM, file(goodCsv(0.004)), META);
  const job2 = await service.createJob(TOM, { spectrumId: sp2.id, modelVersionId: 'mv-ok' });
  jobs.get(job2.id)!.statusId = JobStatus.failed;
  await service.onInferenceCompleted(
    { ...(completed as object), jobId: job2.id } as never,
    env('InferenceCompleted', 'm-late-fail'),
  );
  assert.equal(outbox.filter((o) => o.type === 'ResultProduced').length, 1, 'a failed job is not produced again');

  // Asking createJob for a running or succeeded job returns it without emitting new outbox commands.
  const beforeQueued = outbox.filter((o) => o.type === 'InferenceRequested').length;
  assert.equal((await service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' })).status, 'succeeded');
  jobs.get(job2.id)!.statusId = JobStatus.running;
  assert.equal((await service.createJob(TOM, { spectrumId: sp2.id, modelVersionId: 'mv-ok' })).status, 'running');
  assert.equal(outbox.filter((o) => o.type === 'InferenceRequested').length, beforeQueued);
});

test('concurrent double Retry: if requeueFailedJob sees the job no longer failed, no second command is emitted', async () => {
  const { service, jobs, outbox } = setup();
  const sp = await service.upload(TOM, file(goodCsv(0.005)), META);
  const job = await service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
  jobs.get(job.id)!.statusId = JobStatus.failed;
  // Simulate a concurrent retry winning between findJob and requeueFailedJob:
  const origFind = (service as any).repo.findJob;
  (service as any).repo.findJob = async (s: string, mv: string) => {
    const found = await origFind(s, mv);
    const snapshot = found ? { ...found } : null;
    if (found) found.statusId = JobStatus.queued;
    return snapshot;
  };
  const before = outbox.filter((o) => o.type === 'InferenceRequested').length;
  const retried = await service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
  assert.equal(retried.status, 'queued');
  assert.equal(outbox.filter((o) => o.type === 'InferenceRequested').length, before);
});

test('failures: exhausted messages and invalid answers fail the open job; a message without a job is ignored; stale running jobs time out', async () => {
  const { service, jobs } = setup();
  const sp = await service.upload(TOM, file(goodCsv()), META);
  const job = await service.createJob(TOM, { spectrumId: sp.id, modelVersionId: 'mv-ok' });
  await service.onExhausted({}, env('InferenceCompleted', 'm-e0'), new Error('x'));
  await service.onInvalid({ jobId: 'not-a-uuid' }, env('X'), 'bad');
  await service.onInvalid(undefined, env('X'), 'bad');
  assert.equal(jobs.get(job.id)!.statusId, JobStatus.queued);
  await service.onExhausted({ jobId: job.id }, env('InferenceCompleted', 'm-e1'), new Error('registry down'));
  assert.equal(jobs.get(job.id)!.statusId, JobStatus.failed);
  const sp2 = await service.upload(TOM, file(goodCsv(0.003)), META);
  const job2 = await service.createJob(TOM, { spectrumId: sp2.id, modelVersionId: 'mv-ok' });
  jobs.get(job2.id)!.statusId = JobStatus.running;
  assert.equal(await service.failStaleJobs(), 1);
  assert.equal(jobs.get(job2.id)!.statusId, JobStatus.failed);
  assert.equal(await service.failStaleJobs(), 0);
});
