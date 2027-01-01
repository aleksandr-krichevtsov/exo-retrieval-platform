import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/render';
import { assistantApi } from './assistant';
import { configureClient } from './client';
import { catalogApi, findResultOfJob, identityApi, registryApi, retrievalApi } from './endpoints';

describe('API endpoints wrappers (identity, catalog, retrieval, registry, assistant)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok-test',
      () => undefined,
    );
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true, items: [] }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('calls identity and catalog endpoints with expected paths and methods', async () => {
    await identityApi.login('a@b.org', 'pw');
    await identityApi.register('A B', 'a@b.org', 'Password123');
    await identityApi.me();
    await identityApi.requestPasswordReset('a@b.org');
    await identityApi.confirmPasswordReset('tok', 'Password123');
    await catalogApi.usableModelVersions();
    await catalogApi.modelVersions();
    await catalogApi.datasets();
    await catalogApi.modelVersion('mv-1');
    await catalogApi.parameters();

    const urls = fetchMock.mock.calls.map(([u]) => u);
    expect(urls).toEqual([
      '/api/identity/auth/login',
      '/api/identity/auth/register',
      '/api/identity/users/me',
      '/api/identity/auth/password-reset',
      '/api/identity/auth/password-reset/confirm',
      '/api/catalog/model-versions?usable=true',
      '/api/catalog/model-versions',
      '/api/catalog/datasets',
      '/api/catalog/model-versions/mv-1',
      '/api/catalog/parameters',
    ]);
  });

  it('calls retrieval, registry and assistant endpoints with clean query encoding and finds job results', async () => {
    const csv = new File(['a,b\n1,2\n'], 's.csv', { type: 'text/csv' });
    await retrievalApi.grid();
    await retrievalApi.spectra();
    await retrievalApi.spectrumOfJob('j1');
    await retrievalApi.batches();
    await retrievalApi.batch('b1');
    await retrievalApi.createBatch('Batch 1', ['s1'], 'mv-1');
    await retrievalApi.upload(csv, { source: 'Simulation', reductionPipeline: 'none', targetName: 'WASP-39 b' });
    await retrievalApi.createJob('s1', 'mv-1');
    await retrievalApi.job('j1');

    await registryApi.mine({ order: 'newest', limit: 20, offset: 0, inDistribution: undefined });
    await registryApi.result('r1');
    await registryApi.share('r1');
    await registryApi.publicResult('exo/test 1');
    await registryApi.search({ q: '', target: 'wasp', inDistribution: true, limit: 10, offset: 0 });
    await registryApi.export(['r1'], 'json');

    await assistantApi.sessions();
    await assistantApi.session('s-1');
    await assistantApi.deleteSession('s-1');
    await assistantApi.profile();
    await assistantApi.updateProfile({ addNote: 'Use Kelvin' });
    await assistantApi.deleteMyData();
    await assistantApi.feedback(7, 1);
    await assistantApi.knowledge();
    await assistantApi.uploadDocument(new File(['pdf'], 'paper.pdf', { type: 'application/pdf' }), 'Title', 'CC BY');

    const calls = fetchMock.mock.calls.map(([u, init]) => ({
      url: u as string,
      method: (init as RequestInit | undefined)?.method ?? 'GET',
    }));
    expect(calls).toContainEqual({ url: '/api/registry/results?order=newest&limit=20&offset=0', method: 'GET' });
    expect(calls).toContainEqual({ url: '/api/registry/public/results/exo%2Ftest%201', method: 'GET' });
    expect(calls).toContainEqual({
      url: '/api/registry/registry/results?target=wasp&inDistribution=true&limit=10&offset=0',
      method: 'GET',
    });
    expect(calls).toContainEqual({ url: '/api/retrieval/batches', method: 'POST' });
    expect(calls).toContainEqual({ url: '/api/registry/results/r1/share', method: 'POST' });
    expect(calls).toContainEqual({ url: '/api/registry/exports', method: 'POST' });
    expect(calls).toContainEqual({ url: '/api/assistant/v1/sessions/s-1', method: 'DELETE' });
    expect(calls).toContainEqual({ url: '/api/assistant/v1/profile', method: 'PUT' });
    expect(calls).toContainEqual({ url: '/api/assistant/v1/profile', method: 'DELETE' });
    expect(calls).toContainEqual({ url: '/api/assistant/v1/feedback', method: 'POST' });
    expect(calls.some((c) => c.url.startsWith('/api/assistant/v1/knowledge/documents?') && c.method === 'POST')).toBe(
      true,
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({ total: 1, items: [{ id: 'res-9', jobId: 'j-9' }] }));
    await expect(findResultOfJob('j-9')).resolves.toEqual({ id: 'res-9', jobId: 'j-9' });
  });
});
