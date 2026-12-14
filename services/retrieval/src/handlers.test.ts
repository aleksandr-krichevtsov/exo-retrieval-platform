import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { Cache } from '@exo/common';
import { JobStatus } from './entities';
import { RetrievalRepository } from './retrieval.repository';
import { JOB_TIMEOUT_MINUTES, RetrievalService } from './retrieval.service';

/*
 * Message handlers of the retrieval service over a fake database that keeps job statuses and the inbox in memory and
 * applies the status rules of the SQL in retrieval.service.ts (which statuses each UPDATE may change).
 */
const JOB = '00000000-0000-4000-8000-000000000901';
const env = (type: string, messageId = '11111111-2222-4333-8444-555555555555') =>
  ({ messageId, type, queue: 'q', attempt: 1 }) as never;

type Status = (typeof JobStatus)[keyof typeof JobStatus];

function setup(status: Status) {
  const jobs = new Map<string, { status: Status; error: string | null }>([[JOB, { status, error: null }]]);
  const inbox = new Set<string>();
  const sql: string[] = [];
  const query = async (q: string, a: any[]) => {
    sql.push(q);
    if (q.includes('.inbox')) {
      if (inbox.has(a[0])) return [];
      inbox.add(a[0]);
      return [{ message_id: a[0] }];
    }
    const job = jobs.get(a[0]);
    if (q.includes('error_message = NULL') && q.includes('WHERE job_id = $1 AND job_status_id <> $2')) {
      // ResultStored
      assert.match(
        q,
        /started_at = COALESCE\(started_at, now\(\)\)/,
        'a finished job needs a start time (CHECK jobs_check1)',
      );
      if (!job || job.status === a[1]) return [];
      Object.assign(job, { status: a[1], error: null });
      return [{ job_id: a[0] }];
    }
    if (q.includes('error_message = $3') && q.includes('WHERE job_id = $1 AND job_status_id IN ($4, $5)')) {
      // fail()
      assert.match(
        q,
        /started_at = COALESCE\(started_at, now\(\)\)/,
        'a finished job needs a start time (CHECK jobs_check1)',
      );
      if (!job || ![a[3], a[4]].includes(job.status)) return [];
      Object.assign(job, { status: a[1], error: a[2] });
      return [{ job_id: a[0] }];
    }
    throw new Error(`unexpected SQL in the test: ${q}`);
  };
  const db = { query, transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ query }) };
  const service = new RetrievalService(
    new RetrievalRepository(db as never, {} as never),
    {} as never,
    new Cache('retrieval', null),
    { wake: () => undefined },
  );
  return { service, jobs, sql };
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

test('a stored result makes the job succeeded, also after the job failed or was queued again (the registry holds the result)', async () => {
  for (const status of [JobStatus.failed, JobStatus.queued]) {
    const { service, jobs } = setup(status);
    await service.onResultStored({ jobId: JOB, resultId: JOB }, env('ResultStored'));
    assert.equal(jobs.get(JOB)?.status, JobStatus.succeeded);
  }
});

test('an invalid message that names a job fails the job; one without a valid job ID changes nothing', async () => {
  const { service, jobs, sql } = setup(JobStatus.running);
  await service.onInvalid({ jobId: 'not-a-uuid' }, env('InferenceCompleted', ''), 'jobId must match format "uuid"');
  await service.onInvalid(undefined, env('InferenceCompleted', ''), 'body is not JSON');
  assert.equal(sql.length, 0);
  await service.onInvalid({ jobId: JOB }, env('InferenceCompleted', ''), "must have required property 'parameters'");
  assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
  assert.ok(!sql.some((q) => q.includes('.inbox')), 'no inbox row for a message that may have no valid ID');
});

test('a queued job that fails before it started (invalid command) is failed, not left queued', async () => {
  const { service, jobs } = setup(JobStatus.queued);
  await service.onInferenceFailed(
    { jobId: JOB, reason: 'The retrieval request is invalid.', finishedAt: '2026-11-30T10:00:00.000Z' },
    env('InferenceFailed'),
  );
  assert.equal(jobs.get(JOB)?.status, JobStatus.failed);
});

test('a finished job is not failed by a late failure message', async () => {
  const { service, jobs } = setup(JobStatus.succeeded);
  await service.onInferenceFailed(
    { jobId: JOB, reason: 'late', finishedAt: '2026-11-30T10:00:00.000Z' },
    env('InferenceFailed'),
  );
  assert.equal(jobs.get(JOB)?.status, JobStatus.succeeded);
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
