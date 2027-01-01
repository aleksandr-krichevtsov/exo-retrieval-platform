import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  MODEL_VERSION,
  RunningService,
  SKIP,
  USERS,
  call,
  startInProcess,
  tokenFor,
  useServiceEnv,
} from '@exo/common/dist/testing/integration';

/**
 * Integration: the retrieval service with its real database role, with the catalog and the registry it calls
 * started in the same process, RabbitMQ (the outbox relay publishes the commands) and, when set, Redis.
 * The inference worker is not running here, so a new job stays queued; the whole run is covered by scripts/e2e.sh.
 */
describe('retrieval service (integration)', { skip: SKIP }, () => {
  const started: RunningService[] = [];
  let svc: RunningService;
  const tom = () => tokenFor(USERS.tom);
  const csv = (rows: [number, number, number][]) => {
    const text = 'wavelength_um,depth,depth_err\n' + rows.map((r) => r.join(',')).join('\n') + '\n';
    const form = new FormData();
    form.append('file', new Blob([text], { type: 'text/csv' }), `int-${randomUUID().slice(0, 8)}.csv`);
    form.append('source', 'Simulation, integration test');
    form.append('reductionPipeline', 'none: forward model');
    form.append('targetName', 'Int-Test 2 b');
    return { form, sha: createHash('sha256').update(text).digest('hex') };
  };
  const grid = [1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3];
  const good = () => csv(grid.map((w) => [w, 0.0145 + Math.random() / 1e4, 5e-5]));

  before(async () => {
    for (const name of ['catalog', 'registry'] as const) {
      useServiceEnv(name);
      const mod = await import(join(__dirname, '..', '..', name, 'dist', 'app.module'));
      const s = await startInProcess(mod.AppModule, name);
      started.push(s);
      process.env[`${name.toUpperCase()}_URL`] = s.url;
    }
    useServiceEnv('retrieval');
    const { AppModule } = await import('./app.module');
    svc = await startInProcess(AppModule, 'retrieval');
  });
  after(async () => {
    await svc?.close();
    for (const s of started.reverse()) await s.close();
  });

  test('the grid; upload of a valid file; the same file again is a conflict; wrong files get 422', async () => {
    const g = await call(`${svc.url}/grid`, { token: tom() });
    assert.equal(g.status, 200);
    assert.deepEqual(
      g.body.bins.map((b: { wavelengthUm: number }) => b.wavelengthUm),
      grid,
    );
    const file = good();
    const up = await call(`${svc.url}/spectra`, { token: tom(), body: file.form });
    assert.equal(up.status, 201);
    assert.equal(up.body.checksumSha256, file.sha);
    assert.equal(up.body.bins, 8);
    assert.equal(up.body.source, 'Simulation, integration test');
    assert.equal(up.body.targetName, 'Int-Test 2 b');
    const bare = good().form;
    bare.delete('source');
    const refused = await call(`${svc.url}/spectra`, { token: tom(), body: bare });
    assert.equal(refused.status, 400, 'US-5.1: no source, no spectrum');
    assert.match(String(refused.body.message), /source of the spectrum/);
    const again = await call(`${svc.url}/spectra`, { token: tom(), body: file.form });
    assert.equal(again.status, 409);
    assert.match(again.body.message, new RegExp(up.body.id));
    const short = await call(`${svc.url}/spectra`, { token: tom(), body: csv([[1.0, 0.01, 5e-5]]).form });
    assert.equal(short.status, 422);
    assert.equal((await call(`${svc.url}/spectra`, { token: tom(), body: new FormData() })).status, 400);
    const mine = await call(`${svc.url}/spectra`, { token: tom() });
    assert.equal(mine.body.find((s: { id: string }) => s.id === up.body.id).reductionPipeline, 'none: forward model');
  });

  test("a job is queued once per spectrum and model; a candidate model or another user's spectrum is refused", async () => {
    const { body: spectrum } = await call(`${svc.url}/spectra`, { token: tom(), body: good().form });
    const job = await call(`${svc.url}/jobs`, {
      token: tom(),
      body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.usable },
    });
    assert.equal(job.status, 201);
    assert.equal(job.body.status, 'queued');
    const same = await call(`${svc.url}/jobs`, {
      token: tom(),
      body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.usable },
    });
    assert.equal(same.body.id, job.body.id);
    assert.equal(
      (
        await call(`${svc.url}/jobs`, {
          token: tom(),
          body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.candidate },
        })
      ).status,
      422,
    );
    const lea = tokenFor(USERS.lea);
    assert.equal(
      (
        await call(`${svc.url}/jobs`, {
          token: lea,
          body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.usable },
        })
      ).status,
      404,
    );
    assert.equal((await call(`${svc.url}/jobs/${job.body.id}`, { token: tom() })).body.status, 'queued');
    assert.equal((await call(`${svc.url}/jobs/${job.body.id}`, { token: lea })).status, 404);
    assert.equal(
      (
        await call(`${svc.url}/jobs`, {
          token: tokenFor(USERS.anna),
          body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.usable },
        })
      ).status,
      403,
    );
  });

  test('the input spectrum of a job: the owner sees it; a curator only after the result is shared', async () => {
    const { body: spectrum } = await call(`${svc.url}/spectra`, { token: tom(), body: good().form });
    const { body: job } = await call(`${svc.url}/jobs`, {
      token: tom(),
      body: { spectrumId: spectrum.id, modelVersionId: MODEL_VERSION.usable },
    });
    const own = await call(`${svc.url}/jobs/${job.id}/spectrum`, { token: tom() });
    assert.equal(own.status, 200);
    assert.equal(own.body.points.length, 8);
    const anna = tokenFor(USERS.anna);
    assert.equal((await call(`${svc.url}/jobs/${job.id}/spectrum`, { token: anna })).status, 404, 'no result yet');
    const registry = started[1].url;
    const stored = await call(`${registry}/internal/results`, {
      headers: { 'x-internal-token': process.env.INTERNAL_TOKEN! },
      body: {
        jobId: job.id,
        ownerUserId: USERS.tom.id,
        modelVersionId: MODEL_VERSION.usable,
        isInDistribution: true,
        oodScore: 0.5,
        oodThreshold: 3,
        parameters: [{ parameterId: 1, median: 1, ci68Low: 0, ci68High: 2, ci95Low: -1, ci95High: 3 }],
        provenance: {
          spectrumSha256: spectrum.checksumSha256,
          spectrumSource: spectrum.source,
          reductionPipeline: spectrum.reductionPipeline,
          modelArtifactSha256: 'b'.repeat(64),
          datasetVersionId: '00000000-0000-4000-8000-000000000111',
          softwareVersion: 'stub-0.1.0',
          activityStartedAt: new Date().toISOString(),
          activityEndedAt: new Date().toISOString(),
          agentUserId: USERS.tom.id,
          agentService: 'retrieval',
        },
      },
    });
    assert.equal(stored.status, 201);
    assert.equal((await call(`${svc.url}/jobs/${job.id}/spectrum`, { token: anna })).status, 404, 'private result');
    await call(`${registry}/results/${stored.body.id}/share`, { method: 'POST', token: tom() });
    assert.equal((await call(`${svc.url}/jobs/${job.id}/spectrum`, { token: anna })).status, 200, 'shared result');
  });

  test('a batch queues one job per new spectrum and reports its progress', async () => {
    const ids = [];
    for (let i = 0; i < 3; i++)
      ids.push((await call(`${svc.url}/spectra`, { token: tom(), body: good().form })).body.id);
    const batch = await call(`${svc.url}/batches`, {
      token: tom(),
      body: { label: 'Integration batch', spectrumIds: [...ids, ids[0]], modelVersionId: MODEL_VERSION.usable },
    });
    assert.equal(batch.status, 201);
    assert.equal(batch.body.jobsTotal, 3);
    assert.equal(batch.body.jobsOpen, 3);
    assert.equal((await call(`${svc.url}/batches/${batch.body.id}`, { token: tom() })).body.label, 'Integration batch');
    assert.ok(
      (await call(`${svc.url}/batches`, { token: tom() })).body.some((b: { id: string }) => b.id === batch.body.id),
    );
    assert.equal((await call(`${svc.url}/batches/${batch.body.id}`, { token: tokenFor(USERS.lea) })).status, 404);
    assert.equal(
      (
        await call(`${svc.url}/batches`, {
          token: tom(),
          body: { label: ' ', spectrumIds: ids, modelVersionId: MODEL_VERSION.usable },
        })
      ).status,
      400,
    );
  });
});
