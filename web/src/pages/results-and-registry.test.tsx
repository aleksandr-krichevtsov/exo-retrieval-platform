import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { ModelVersion, Parameter, Result, SpectrumDetail, User } from '@/api/types';
import { useAuth } from '@/stores/auth';
import { useToasts } from '@/stores/toast';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { RegistryPage } from './registry';
import { ResultDetailPage } from './result-detail';
import { ResultsPage } from './results';

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
const makeJwt = (sub: string, roles: string[]) =>
  `${b64({ alg: 'HS256' })}.${b64({ sub, roles, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

const PARAMS: Parameter[] = [{ id: 1, code: 'temperature', name: 'Temperature', unit: 'K' }];

const MODEL: ModelVersion = {
  id: '11111111-1111-4111-8111-111111111111',
  model: 'surrogate',
  stage: 2,
  version: '0.1.0',
  status: 'active',
  calibrationPassed: true,
  artifactSha256: 'a'.repeat(64),
  trainedOn: {
    id: '22222222-2222-4222-8222-222222222222',
    code: 'abc',
    name: 'ABC database',
    sourceUrl: 'https://zenodo.org',
    licence: { code: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org', commercialUseAllowed: true },
    redistributionAllowed: true,
    derivedExportAllowed: true,
  },
  trainedOnDatasetVersionId: '33333333-3333-4333-8333-333333333333',
  trainedOnDatasetVersionLabel: 'abc-v1',
  parameters: PARAMS,
};

const OWNER_ID = '66666666-6666-4666-8666-666666666666';

const PRIVATE_RESULT: Result = {
  id: '44444444-4444-4444-8444-444444444444',
  jobId: '55555555-5555-4555-8555-555555555555',
  modelVersionId: MODEL.id,
  isInDistribution: true,
  oodScore: 7.4,
  oodThreshold: 11.7,
  visibility: 'private',
  createdAt: '2026-12-15T10:00:00Z',
  parameters: [{ parameterId: 1, median: 1240, ci68Low: 1180, ci68High: 1300, ci95Low: 1120, ci95High: 1360 }],
  provenance: {
    spectrumSha256: 'b'.repeat(64),
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: 'a'.repeat(64),
    datasetVersionId: MODEL.trainedOnDatasetVersionId,
    softwareVersion: 'surrogate-0.1.0',
    activityStartedAt: '2026-12-15T10:00:00Z',
    activityEndedAt: '2026-12-15T10:00:01Z',
    agentUserId: OWNER_ID,
    agentService: 'inference',
  },
};

const SHARED_RESULT: Result = {
  ...PRIVATE_RESULT,
  id: '88888888-8888-4888-8888-888888888888',
  visibility: 'shared',
  publicIdentifier: 'exo.test.result-0001',
  sharedAt: '2026-12-15T11:00:00Z',
};

const SPECTRUM: SpectrumDetail = {
  id: '77777777-7777-4777-8777-777777777777',
  fileName: 'planet_a.csv',
  checksumSha256: 'b'.repeat(64),
  grid: 'test-2',
  bins: 2,
  uploadedAt: '2026-12-15T09:59:00Z',
  source: 'Simulation',
  reductionPipeline: 'none',
  points: [
    { wavelengthUm: 1.1, depth: 0.015, depthErr: 0.0002 },
    { wavelengthUm: 2.2, depth: 0.016, depthErr: 0.0002 },
  ],
};

const OWNER: User = {
  id: OWNER_ID,
  email: 'tom.novak@example.org',
  fullName: 'Tom Novak',
  roles: ['researcher'],
  createdAt: '2026-11-01T00:00:00Z',
};

describe('ResultsPage, ResultDetailPage and RegistryPage', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => useAuth.getState().session?.token ?? null,
      () => undefined,
    );
    useAuth.setState({ session: null, expired: false, notice: null, signedOut: false });
    useToasts.setState({ toasts: [] });
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('a first-time user sees the way to the upload and no filters while there is nothing to filter (UP-01)', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      jsonResponse(url.includes('/registry/results') ? { total: 0, items: [] } : PARAMS),
    );
    renderWithProviders(<ResultsPage />);
    expect(await screen.findByText('No results yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload your first spectrum' })).toHaveAttribute('href', '/retrieve');
    expect(screen.getByRole('link', { name: 'Upload a spectrum' })).toHaveAttribute('href', '/retrieve');
    expect(screen.queryByLabelText('Reliability')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sort by date/ })).not.toBeInTheDocument();
  });

  it('keeps the filters and the focus while all results load after an empty filter', async () => {
    let release = () => {};
    const slow = new Promise<void>((r) => (release = r));
    fetchMock.mockImplementation(async (url: string) => {
      if (!url.includes('/registry/results')) return jsonResponse(PARAMS);
      if (url.includes('inDistribution=false')) return jsonResponse({ total: 0, items: [] });
      if (url.includes('oldest')) await slow;
      return jsonResponse({ total: 1, items: [PRIVATE_RESULT] });
    });
    const user = userEvent.setup();
    renderWithProviders(<ResultsPage />);
    const filter = await screen.findByLabelText('Reliability');
    await user.selectOptions(filter, 'unusual');
    expect(await screen.findByText('No results match this filter')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Sort by date/ }));
    await user.selectOptions(filter, 'all');
    expect(screen.queryByText('No results yet')).not.toBeInTheDocument();
    expect(filter).toBeInTheDocument();
    expect(filter).toHaveFocus();
    release();
    expect((await screen.findAllByRole('link', { name: PRIVATE_RESULT.id.slice(0, 8) })).length).toBeGreaterThan(0);
  });

  it('filters, sorts, shows empty states and handles errors on ResultsPage', async () => {
    let failNext = true;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/catalog/parameters')) return jsonResponse(PARAMS);
      if (url.includes('/registry/results')) {
        if (failNext) {
          failNext = false;
          return jsonResponse({ statusCode: 500, message: 'Results down' }, 500);
        }
        if (url.includes('inDistribution=false')) return jsonResponse({ total: 0, items: [] });
        return jsonResponse({ total: 1, items: [PRIVATE_RESULT] });
      }
      return jsonResponse({});
    });

    renderWithProviders(<ResultsPage />);
    expect(await screen.findByText('Your results could not be loaded')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect((await screen.findAllByText('44444444')).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: /Sort by date/ }));
    expect(screen.getByText('Oldest first')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Reliability'), 'unusual');
    expect(await screen.findByText('No results match this filter')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all results' }));
    expect((await screen.findAllByText('44444444')).length).toBeGreaterThan(0);
  });

  it('renders ResultDetailPage for invalid UUID, 404, and owner private result with CSV download & Share', async () => {
    useAuth.getState().signIn(makeJwt(OWNER_ID, ['researcher']));

    const bad = renderWithProviders(
      <Routes>
        <Route path="/results/:id" element={<ResultDetailPage />} />
      </Routes>,
      { route: '/results/bad-id' },
    );
    expect(screen.getByText('Result not found')).toBeInTheDocument();
    bad.unmount();

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes(`/registry/results/${PRIVATE_RESULT.id}`)) return jsonResponse(PRIVATE_RESULT);
      if (url.includes('/catalog/parameters')) return jsonResponse(PARAMS);
      if (url.includes(`/catalog/model-versions/${MODEL.id}`)) return jsonResponse(MODEL);
      if (url.includes(`/retrieval/jobs/${PRIVATE_RESULT.jobId}/spectrum`)) return jsonResponse(SPECTRUM);
      if (url.includes('/identity/users/me')) return jsonResponse(OWNER);
      return jsonResponse({});
    });

    const ok = renderWithProviders(
      <Routes>
        <Route path="/results/:id" element={<ResultDetailPage />} />
      </Routes>,
      { route: `/results/${PRIVATE_RESULT.id}` },
    );
    expect(await screen.findByRole('heading', { name: 'planet_a.csv' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Download CSV/ }));
    expect(useToasts.getState().toasts.some((t) => t.title === 'CSV file downloaded')).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: /Share with registry/ }));
    expect(screen.getByText('Share this result with the registry?')).toBeInTheDocument();
    ok.unmount();

    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 404, message: 'Missing' }, 404));
    const nf = renderWithProviders(
      <Routes>
        <Route path="/results/:id" element={<ResultDetailPage />} />
      </Routes>,
      { route: `/results/${SHARED_RESULT.id}` },
    );
    expect(await screen.findByText('Result not found')).toBeInTheDocument();
    nf.unmount();
  });

  it('searches, selects, clears filters, handles empty/error states, and opens ExportDialog on RegistryPage', async () => {
    useAuth.getState().signIn(makeJwt('u-cur', ['curator']));
    let shouldFail = true;
    let registryCalls = 0;

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/catalog/parameters')) return jsonResponse(PARAMS);
      if (url.includes(`/catalog/model-versions/${MODEL.id}`)) return jsonResponse(MODEL);
      if (url.includes('/catalog/model-versions')) return jsonResponse([MODEL]);
      if (url.includes('/registry/registry/results')) {
        registryCalls += 1;
        if (shouldFail) return jsonResponse({ statusCode: 503, message: 'Search down' }, 503);
        if (url.includes('q=zzz-none')) return jsonResponse({ total: 0, items: [] });
        return jsonResponse({ total: 1, items: [SHARED_RESULT] });
      }
      return jsonResponse({});
    });

    renderWithProviders(<RegistryPage />);
    await waitFor(() => {
      expect(registryCalls).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('The registry could not be searched')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry/ })).toBeInTheDocument();
    });

    shouldFail = false;
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect((await screen.findAllByText('exo.test.result-0001')).length).toBeGreaterThan(0);

    // Select all on page & open Export dialog
    await userEvent.click(screen.getAllByRole('checkbox', { name: 'Select all results on this page' })[0]);
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Export selected/ }));
    expect(await screen.findByRole('heading', { name: 'Export 1 result' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Search with zero matches (debounced 300 ms) -> empty filtered state + Clear filters
    await userEvent.type(screen.getByLabelText('Search'), 'zzz-none');
    await waitFor(() => expect(screen.getByText('No shared results match these filters')).toBeInTheDocument(), {
      timeout: 2000,
    });
    await userEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    expect((await screen.findAllByText('exo.test.result-0001')).length).toBeGreaterThan(0);
  });

  it('sorts registry columns, renders custom inset Select chevron, and preserves filters via Back to registry (DEF-037)', async () => {
    useAuth.getState().signIn(makeJwt('u-cur', ['curator']));
    const secondShared: Result = {
      ...SHARED_RESULT,
      id: '99999999-9999-4999-8999-999999999999',
      publicIdentifier: 'exo.test.result-0002',
      sharedAt: '2026-12-16T11:00:00Z',
      parameters: [{ parameterId: 1, median: 900, ci68Low: 850, ci68High: 950, ci95Low: 800, ci95High: 1000 }],
    };

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/catalog/parameters')) return jsonResponse(PARAMS);
      if (url.includes(`/catalog/model-versions/${MODEL.id}`)) return jsonResponse(MODEL);
      if (url.includes('/catalog/model-versions')) return jsonResponse([MODEL]);
      if (url.includes(`/registry/results/${secondShared.id}`)) return jsonResponse(secondShared);
      if (url.includes(`/retrieval/jobs/${secondShared.jobId}/spectrum`)) return jsonResponse(SPECTRUM);
      if (url.includes('/registry/registry/results')) {
        return jsonResponse({ total: 2, items: [SHARED_RESULT, secondShared] });
      }
      return jsonResponse({});
    });

    renderWithProviders(
      <Routes>
        <Route path="/registry" element={<RegistryPage />} />
        <Route path="/results/:id" element={<ResultDetailPage />} />
      </Routes>,
      { route: '/registry?q=exo.test&reliability=in' },
    );

    expect((await screen.findAllByText('exo.test.result-0002')).length).toBeGreaterThan(0);
    // Filter values restored from URL and custom chevron applied on Select
    expect(screen.getByLabelText('Search')).toHaveValue('exo.test');
    const relSelect = screen.getByLabelText('Reliability');
    expect(relSelect).toHaveValue('in');
    expect(relSelect.className).toContain('appearance-none');
    expect(relSelect.className).toContain('pr-9');

    // Sort by Result ascending then descending
    const resultSortBtn = screen.getByRole('button', { name: 'Result' });
    await userEvent.click(resultSortBtn);
    const rowsAsc = screen.getAllByRole('row').slice(1);
    expect(rowsAsc[0].textContent).toContain('exo.test.result-0001');
    expect(rowsAsc[1].textContent).toContain('exo.test.result-0002');

    await userEvent.click(resultSortBtn);
    const rowsDesc = screen.getAllByRole('row').slice(1);
    expect(rowsDesc[0].textContent).toContain('exo.test.result-0002');

    // Open a result from the filtered registry and return via Back to registry preserving filters
    await userEvent.click(screen.getAllByRole('link', { name: 'exo.test.result-0002' })[1]);
    const backLink = await screen.findByRole('link', { name: /Back to registry/ });
    expect(backLink).toHaveAttribute('href', expect.stringContaining('q=exo.test'));
    expect(backLink).toHaveAttribute('href', expect.stringContaining('reliability=in'));
    await userEvent.click(backLink);
    expect(await screen.findByLabelText('Search')).toHaveValue('exo.test');
    expect(screen.getByLabelText('Reliability')).toHaveValue('in');
  });
});
