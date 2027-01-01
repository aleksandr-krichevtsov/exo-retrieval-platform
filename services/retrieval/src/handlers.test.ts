import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { Cache } from '@exo/common';
import { JobStatus } from './entities';
import { RetrievalRepository } from './retrieval.repository';
import { JOB_TIMEOUT_MINUTES, RetrievalService } from './retrieval.service';

/*
 * Message handlers of the retrieval service over a fake database that keeps job statuses and the inbox in memory and
 * applies the status rules of the SQL in retrieval.repository.ts (which statuses each UPDATE may change).
 */
const JOB = '00000000-0000-4000-8000-000000000901';
const env = (type: string, messageId = '11111111-2222-4333-8444-555555555555') =>
  ({ messageId, type, queue: 'q', attempt: 1 }) as never;

type Status = (typeof JobStatus)[keyof typeof JobStatus];

function setup(status: Status, startedAt: string | null = null) {
  const jobs = new Map<string, { status: Status; startedAt: string | null; error: string | null }>([
    [JOB, { status, startedAt, error: null }],
  ]);
  const inbox = new Set<string>();
  const outbox: { type: string; body: unknown }[] = [];
  const sql: string[] = [];
  const query = async (q: string, a: any[]) => {
    sql.push(q);
    if (q.includes('.inbox')) {
      if (inbox.has(a[0])) return [];
      inbox.add(a[0]);
      return [{ message_id: a[0] }];
    }
    if (q.includes('.outbox')) {
      outbox.push({ type: a[1], body: a[2] });
      return [{ message_id: a[0] }];
    }
    const job = jobs.get(a[0]);
    if (q.includes('FROM retrieval.jobs j JOIN retrieval.spectra s') && q.includes('WHERE j.job_id = $1')) {
      if (!job) return [];
      return [
        {
          job_status_id: job.status,
          model_version_id: '00000000-0000-4000-8000-000000000211',
          owner_user_id: '00000000-0000-4000-8000-000000000101',
          checksum_sha256: 'c'.repeat(64),
          source: 'Simulation',
          reduction_pipeline: 'none',
          target_name: null,
        },
      ];
    }
    if (q.includes('SET job_status_id = $2, started_at = $3 WHERE job_id = $1 AND job_status_id = $4')) {
      // markStarted: queued -> running
      if (!job || job.status !== a[3]) return [];
      Object.assign(job, { status: a[1], startedAt: a[2] });
      return [];
    }
    if (
      q.includes('SET job_status_id = $2, started_at = COALESCE(started_at, $3)') &&
      q.includes('WHERE job_id = $1 AND job_status_id IN ($4, $2)')
    ) {
      // markRunning: queued|running -> running (keeps earlier started_at)
      if (!job || ![a[3], a[1]].includes(job.status)) return [];
      Object.assign(job, { status: a[1], startedAt: job.startedAt ?? a[2] });
      return [];
    }
    if (q.includes('error_message = NULL') && q.includes('WHERE job_id = $1 AND job_status_id <> $2')) {
      // ResultStored: any status <> succeeded -> succeeded
      assert.match(
        q,
        /started_at = COALESCE\(started_at, now\(\)\)/,
        'a finished job needs a start time (CHECK jobs_check1)',
      );
      if (!job || job.status === a[1]) return [];
      Object.assign(job, { status: a[1], startedAt: job.startedAt ?? 'now', error: null });
      return [{ job_id: a[0] }];
    }
    if (q.includes('error_message = $3') && q.includes('WHERE job_id = $1 AND job_status_id IN ($4, $5)')) {
      // markFailed: queued|running -> failed
      assert.match(
        q,
        /started_at = COALESCE\(started_at, now\(\)\)/,
        'a finished job needs a start time (CHECK jobs_check1)',
      );
      if (!job || ![a[3], a[4]].includes(job.status)) return [];
      Object.assign(job, { status: a[1], startedAt: job.startedAt ?? 'now', error: a[2] });
      return [{ job_id: a[0] }];
    }
    throw new Error(`unexpected SQL in the test: ${q}`);
  };
  const db = { query, transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ query }) };
  const deps = {
    modelVersion: async () => ({
      id: '00000000-0000-4000-8000-000000000211',
      stage: 2,
      status: 'active',
      calibrationPassed: true,
      artifactSha256: 'a'.repeat(64),
      trainedOnDatasetVersionId: '00000000-0000-4000-8000-000000000301',
      parameters: [{ id: 1, code: 'temperature' }],
    }),
  };
  const service = new RetrievalService(
    new RetrievalRepository(db as never, {} as never),
    deps as never,
    new Cache('retrieval', null),
    { wake: () => undefined },
  );
  return { service, jobs, outbox, sql };
}

test('ResultRejected fails an open job once; a repeated delivery changes nothing', async () => {
  const { service, jobs } = setup(JobStatus.running);
  await service.onResultRejected({ jobId: JOB, reason: 'unknown parameter' }, env('ResultRejected'));
  assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
  assert.match(jobs.get(JOB)?.error ?? '', /could not be stored: unknown parameter/);
  jobs.get(JOB)!.error = 'kept';
  await service.onResultRejected({ jobId: JOB, reason: 'again' }, env('ResultRejected'));
  assert.equal(jobs.get(JOB)?.error, 'kept');
});

test('a stored result makes the job succeeded from running, failed, or queued (late ResultStored after Retry)', async () => {
  for (const status of [JobStatus.running, JobStatus.failed, JobStatus.queued]) {
    const { service, jobs } = setup(status);
    await service.onResultStored({ jobId: JOB, resultId: JOB }, env('ResultStored'));
    assert.equal(jobs.get(JOB)?.status, JobStatus.succeeded);
    assert.ok(jobs.get(JOB)?.startedAt, 'started_at is backfilled when absent');
  }
});

test('an invalid message that names a job fails a queued or running job; one without a valid job ID changes nothing', async () => {
  for (const initial of [JobStatus.queued, JobStatus.running]) {
    const { service, jobs, sql } = setup(initial);
    await service.onInvalid({ jobId: 'not-a-uuid' }, env('InferenceCompleted', ''), 'jobId must match format "uuid"');
    await service.onInvalid(undefined, env('InferenceCompleted', ''), 'body is not JSON');
    assert.equal(sql.length, 0);
    await service.onInvalid({ jobId: JOB }, env('InferenceCompleted', ''), "must have required property 'parameters'");
    assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
    assert.ok(!sql.some((q) => q.includes('.inbox')), 'no inbox row for a message that may have no valid ID');
  }
});

test('a queued job that fails before it started (invalid command) is failed, not left queued', async () => {
  const { service, jobs } = setup(JobStatus.queued);
  await service.onInferenceFailed(
    { jobId: JOB, reason: 'The retrieval request is invalid.', finishedAt: '2026-11-30T10:00:00.000Z' },
    env('InferenceFailed'),
  );
  assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
});

test('InferenceStarted moves queued -> running and is ignored by SQL guard in running, failed, and succeeded', async () => {
  const q = setup(JobStatus.queued);
  await q.service.onInferenceStarted({ jobId: JOB, startedAt: '2026-12-05T00:00:00Z' }, env('InferenceStarted', 'm-1'));
  assert.equal(q.jobs.get(JOB)?.status, JobStatus.running);
  assert.equal(q.jobs.get(JOB)?.startedAt, '2026-12-05T00:00:00Z');

  for (const status of [JobStatus.running, JobStatus.failed, JobStatus.succeeded]) {
    const s = setup(status, '2026-12-05T00:00:00Z');
    await s.service.onInferenceStarted(
      { jobId: JOB, startedAt: '2026-12-05T00:05:00Z' },
      env('InferenceStarted', `m-new-${status}`),
    );
    assert.equal(s.jobs.get(JOB)?.status, status);
    assert.equal(s.jobs.get(JOB)?.startedAt, '2026-12-05T00:00:00Z');
  }
});

test('out-of-order InferenceCompleted moves queued -> running and preserves earlier started_at when already running', async () => {
  const completed = {
    jobId: JOB,
    startedAt: '2026-12-05T00:01:00Z',
    finishedAt: '2026-12-05T00:01:01Z',
    parameters: [{ code: 'temperature', median: 1200, ci68: [1100, 1300], ci95: [1000, 1400] }],
    oodScore: 0.5,
    oodThreshold: 3,
    softwareVersion: 'stub-0.1.0',
  } as never;

  const q = setup(JobStatus.queued);
  await q.service.onInferenceCompleted(completed, env('InferenceCompleted', 'm-q'));
  assert.equal(q.jobs.get(JOB)?.status, JobStatus.running);
  assert.equal(q.jobs.get(JOB)?.startedAt, '2026-12-05T00:01:00Z');
  assert.equal(q.outbox.length, 1);

  const r = setup(JobStatus.running, '2026-12-05T00:00:00Z');
  await r.service.onInferenceCompleted(completed, env('InferenceCompleted', 'm-r'));
  assert.equal(r.jobs.get(JOB)?.status, JobStatus.running);
  assert.equal(r.jobs.get(JOB)?.startedAt, '2026-12-05T00:00:00Z');
});

test('succeeded is protected by SQL status conditions even for brand-new message IDs and inbox-free onInvalid', async () => {
  const { service, jobs } = setup(JobStatus.succeeded, '2026-12-05T00:00:00Z');
  await service.onInferenceFailed(
    { jobId: JOB, reason: 'late', finishedAt: '2026-12-05T00:02:00Z' },
    env('InferenceFailed', 'm-fail-1'),
  );
  await service.onResultRejected({ jobId: JOB, reason: 'late reject' }, env('ResultRejected', 'm-rej-1'));
  await service.onInvalid({ jobId: JOB }, env('InferenceCompleted', ''), 'bad schema');
  await service.onResultStored({ jobId: JOB, resultId: JOB }, env('ResultStored', 'm-stored-2'));
  assert.equal(jobs.get(JOB)?.status, JobStatus.succeeded);
  assert.equal(jobs.get(JOB)?.error, null);
});

test('failed ignores late failure/invalid events via SQL status guard (only queued/running may fail)', async () => {
  const { service, jobs } = setup(JobStatus.failed, '2026-12-05T00:00:00Z');
  jobs.get(JOB)!.error = 'original error';
  await service.onInferenceFailed(
    { jobId: JOB, reason: 'second error', finishedAt: '2026-12-05T00:02:00Z' },
    env('InferenceFailed', 'm-f2'),
  );
  await service.onInvalid({ jobId: JOB }, env('InferenceCompleted', ''), 'late invalid');
  assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
  assert.equal(jobs.get(JOB)?.error, 'original error');
});

test('stale running jobs fail after the timeout; queued jobs are not touched', async () => {
  const calls: any[][] = [];
  const db = {
    query: async (q: string, a: any[]) => {
      calls.push([q, a]);
      return [{ job_id: JOB }];
    },
  };
  const service = new RetrievalService(
    new RetrievalRepository(db as never, {} as never),
    {} as never,
    new Cache('retrieval', null),
    { wake: () => undefined },
  );
  assert.equal(await service.failStaleJobs(), 1);
  const [q, a] = calls[0];
  assert.match(q, /WHERE job_status_id = \$3 AND started_at < now\(\) - make_interval\(mins => \$4\)/);
  assert.deepEqual([a[0], a[2], a[3]], [JobStatus.failed, JobStatus.running, JOB_TIMEOUT_MINUTES]);
});
