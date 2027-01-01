import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { Batch, Grid, Job, ModelVersion, Result } from '@/api/types';
import { useToasts } from '@/stores/toast';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { BatchDetailPage } from './batch-detail';
import { NewBatchPage } from './batch-new';
import { BatchesPage } from './batches';
import { RetrievePage } from './retrieve';

const GRID: Grid = {
  code: 'test-2',
  maxFileBytes: 100 * 1024 * 1024,
  bins: [
    { binIndex: 0, wavelengthUm: 1.1 },
    { binIndex: 1, wavelengthUm: 2.2 },
  ],
};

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
  parameters: [],
};

const VALID_CSV = 'wavelength_um,depth,depth_err\n1.1,0.015,0.0002\n2.2,0.016,0.0002\n';
const INVALID_CSV = 'wavelength_um,depth,depth_err\n1.1,0.015,0.0002\n';

function makeCsv(name: string, content: string): File {
  const f = new File([content], name, { type: 'text/csv' });
  const bytes = new TextEncoder().encode(content);
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.buffer.slice(0) });
  Object.defineProperty(f, 'text', { value: async () => content });
  return f;
}

const RUNNING_BATCH: Batch = {
  id: '66666666-6666-4666-8666-666666666666',
  label: 'Survey Alpha',
  submittedAt: '2026-12-15T10:00:00Z',
  jobsTotal: 10,
  jobsSucceeded: 6,
  jobsFailed: 1,
  jobsOpen: 3,
};

const DONE_BATCH: Batch = {
  id: '77777777-7777-4777-8777-777777777777',
  label: 'Survey Beta',
  submittedAt: '2026-12-15T11:00:00Z',
  jobsTotal: 5,
  jobsSucceeded: 4,
  jobsFailed: 1,
  jobsOpen: 0,
};

async function fillDetails() {
  await userEvent.type(screen.getByLabelText('Source'), 'Simulation');
  await userEvent.type(screen.getByLabelText('Reduction pipeline'), 'none');
}

describe('Retrieve, Batches, BatchDetail and NewBatch pages', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Worker', undefined);
    configureClient(
      () => 'tok-1',
      () => undefined,
    );
    useToasts.setState({ toasts: [] });
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    vi.restoreAllMocks();
  });

  it('validates CSVs, downloads a sample, runs UC-1 retrieval, and navigates to the result on RetrievePage', async () => {
    const job: Job = {
      id: 'job-1',
      spectrumId: 'spec-1',
      modelVersionId: MODEL.id,
      status: 'succeeded',
      submittedAt: '2026-12-15T10:00:00Z',
    };
    const resObj: Result = {
      id: '44444444-4444-4444-8444-444444444444',
      jobId: 'job-1',
      modelVersionId: MODEL.id,
      isInDistribution: true,
      oodScore: 5.0,
      visibility: 'private',
      createdAt: '2026-12-15T10:00:01Z',
      parameters: [],
      provenance: {
        spectrumSha256: 'b'.repeat(64),
        spectrumSource: 'Simulation',
        reductionPipeline: 'none',
        modelArtifactSha256: 'a'.repeat(64),
        datasetVersionId: MODEL.trainedOnDatasetVersionId,
        softwareVersion: 'surrogate-0.1.0',
        activityStartedAt: '2026-12-15T10:00:00Z',
        activityEndedAt: '2026-12-15T10:00:01Z',
        agentService: 'inference',
      },
    };

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/model-versions?usable=true')) return jsonResponse([MODEL]);
      if (url.includes('/retrieval/grid')) return jsonResponse(GRID);
      if (url.includes('/retrieval/spectra') && init?.method === 'POST')
        return jsonResponse({ id: 'spec-1', source: 'Simulation', reductionPipeline: 'none' }, 201);
      if (url.includes('/retrieval/jobs') && init?.method === 'POST') return jsonResponse(job, 201);
      if (url.includes('/retrieval/jobs/job-1')) return jsonResponse(job);
      if (url.includes('/registry/results')) return jsonResponse({ total: 1, items: [resObj] });
      return jsonResponse({});
    });

    renderWithProviders(
      <Routes>
        <Route path="/retrieve" element={<RetrievePage />} />
        <Route path="/results/:id" element={<p>Opened result detail</p>} />
      </Routes>,
      { route: '/retrieve' },
    );

    expect(await screen.findByText(/2 values on the test-2 grid/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /Download a sample file/ })[0]);
    expect(useToasts.getState().toasts.some((t) => t.title === 'Sample file downloaded')).toBe(true);

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, makeCsv('short.csv', INVALID_CSV));
    expect(await screen.findByText(/Nothing was stored/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run retrieval' })).toBeDisabled();

    await userEvent.upload(input, makeCsv('good.csv', VALID_CSV));
    expect(await screen.findByText(/The file is ready/)).toBeInTheDocument();
    // US-5.1: without the source and the pipeline nothing is sent
    expect(screen.getByRole('button', { name: 'Run retrieval' })).toBeDisabled();
    expect(screen.getByText('Enter the source and the reduction pipeline to continue.')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Source'));
    await userEvent.tab();
    expect(screen.getByText('Enter the source, for example JWST NIRSpec PRISM.')).toBeInTheDocument();
    await fillDetails();
    await userEvent.type(screen.getByLabelText('Target (optional)'), 'WASP-39 b');
    await userEvent.click(screen.getByRole('button', { name: 'Run retrieval' }));
    expect(await screen.findByText('Opened result detail')).toBeInTheDocument();
    // the service knew the file without a target: the page says that the first details stay
    expect(useToasts.getState().toasts.some((t) => t.title === 'The details of the first upload were kept')).toBe(true);
  });

  it('shows empty models and grid-load failure alerts on RetrievePage', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/model-versions')) return jsonResponse([]);
      if (url.includes('/retrieval/grid')) return jsonResponse({ statusCode: 503, message: 'Grid down' }, 503);
      return jsonResponse({});
    });

    renderWithProviders(<RetrievePage />);
    expect(await screen.findByText('The file rules could not be loaded')).toBeInTheDocument();
    expect(await screen.findByText('No model version can be used right now')).toBeInTheDocument();
  });

  it('renders BatchesPage (error retry, empty state, and populated list)', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 500, message: 'Batches down' }, 500))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([RUNNING_BATCH, DONE_BATCH]));

    const r1 = renderWithProviders(<BatchesPage />);
    expect(await screen.findByText('Your batches could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('No batches yet')).toBeInTheDocument();
    r1.unmount();

    renderWithProviders(<BatchesPage />);
    expect((await screen.findAllByText('Survey Alpha')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Survey Beta').length).toBeGreaterThan(0);
  });

  it('renders BatchDetailPage across invalid UUID, 503 retry, running and finished-with-failures states', async () => {
    const bad = renderWithProviders(
      <Routes>
        <Route path="/batches/:id" element={<BatchDetailPage />} />
      </Routes>,
      { route: '/batches/not-a-uuid' },
    );
    expect(screen.getByText('Batch not found')).toBeInTheDocument();
    bad.unmount();

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Service down' }, 503))
      .mockResolvedValueOnce(jsonResponse(RUNNING_BATCH));

    const runView = renderWithProviders(
      <Routes>
        <Route path="/batches/:id" element={<BatchDetailPage />} />
      </Routes>,
      { route: `/batches/${RUNNING_BATCH.id}` },
    );
    expect(await screen.findByText('The batch could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('Batch is running')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Spectra finished' })).toHaveAttribute('aria-valuenow', '7');
    runView.unmount();

    fetchMock.mockResolvedValueOnce(jsonResponse(DONE_BATCH));
    renderWithProviders(
      <Routes>
        <Route path="/batches/:id" element={<BatchDetailPage />} />
      </Routes>,
      { route: `/batches/${DONE_BATCH.id}` },
    );
    expect(await screen.findByText('Batch finished with failures')).toBeInTheDocument();
  });

  it('checks mixed valid/invalid files, removes files, validates batch name, and submits NewBatchPage', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/model-versions?usable=true')) return jsonResponse([MODEL]);
      if (url.includes('/retrieval/grid')) return jsonResponse(GRID);
      if (url.includes('/retrieval/spectra') && init?.method === 'POST')
        return jsonResponse({ id: 'spec-1', source: 'Simulation', reductionPipeline: 'none' }, 201);
      if (url.includes('/retrieval/batches') && init?.method === 'POST') return jsonResponse(RUNNING_BATCH, 201);
      return jsonResponse({});
    });

    renderWithProviders(
      <Routes>
        <Route path="/batches/new" element={<NewBatchPage />} />
        <Route path="/batches/:id" element={<p>Batch detail opened</p>} />
      </Routes>,
      { route: '/batches/new' },
    );

    expect(await screen.findByText(/2 values on the test-2 grid/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Download a sample file/ }));

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, [makeCsv('good.csv', VALID_CSV), makeCsv('bad.csv', INVALID_CSV)]);

    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run batch of 1' })).toBeDisabled();
    await fillDetails();
    expect(screen.getByRole('button', { name: 'Run batch of 1' })).toBeEnabled();

    // Remove the invalid file and verify batch name validation
    await userEvent.click(screen.getByRole('button', { name: 'Remove bad.csv' }));
    expect(screen.queryByText('bad.csv')).not.toBeInTheDocument();

    const nameInput = screen.getByLabelText('Batch name');
    await userEvent.clear(nameInput);
    await userEvent.tab();
    expect(screen.getByText(/Give the batch a name/)).toBeInTheDocument();
    await userEvent.type(nameInput, 'Survey Alpha');

    await userEvent.click(screen.getByRole('button', { name: 'Run batch of 1' }));
    await waitFor(() => expect(screen.getByText('Batch detail opened')).toBeInTheDocument());
  });

  it('tells the user when every spectrum of a batch was already processed instead of showing 0 of 0', async () => {
    const alreadyDone: Batch = {
      id: '88888888-8888-4888-8888-888888888888',
      label: 'Repeat Survey',
      submittedAt: '2026-12-29T10:00:00Z',
      jobsTotal: 0,
      jobsSucceeded: 0,
      jobsFailed: 0,
      jobsOpen: 0,
    };

    // BatchDetailPage: explains already-processed batch and links to existing results (no "0 of 0")
    fetchMock.mockResolvedValueOnce(jsonResponse(alreadyDone));
    const detail = renderWithProviders(
      <Routes>
        <Route path="/batches/:id" element={<BatchDetailPage />} />
      </Routes>,
      { route: `/batches/${alreadyDone.id}` },
    );
    expect(await screen.findByText('All spectra were already processed')).toBeInTheDocument();
    expect(screen.queryByText(/0 of 0/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open existing results' })[0]).toHaveAttribute('href', '/results');
    detail.unmount();

    // BatchesPage: shows "Already processed" instead of "0 of 0"
    fetchMock.mockResolvedValueOnce(jsonResponse([alreadyDone]));
    const list = renderWithProviders(<BatchesPage />);
    expect((await screen.findAllByText(/Already processed/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/0 of 0/)).not.toBeInTheDocument();
    list.unmount();

    // NewBatchPage: info toast when createBatch returns jobsTotal === 0
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/model-versions?usable=true')) return jsonResponse([MODEL]);
      if (url.includes('/retrieval/grid')) return jsonResponse(GRID);
      if (url.includes('/retrieval/spectra') && init?.method === 'POST')
        return jsonResponse({ id: 'spec-1', source: 'Simulation', reductionPipeline: 'none' }, 201);
      if (url.includes('/retrieval/batches') && init?.method === 'POST') return jsonResponse(alreadyDone, 201);
      return jsonResponse({});
    });
    renderWithProviders(
      <Routes>
        <Route path="/batches/new" element={<NewBatchPage />} />
        <Route path="/batches/:id" element={<p>Opened repeat batch</p>} />
      </Routes>,
      { route: '/batches/new' },
    );
    expect(await screen.findByText(/2 values on the test-2 grid/)).toBeInTheDocument();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, [makeCsv('good.csv', VALID_CSV)]);
    await fillDetails();
    await userEvent.type(screen.getByLabelText('Target (optional)'), 'X b');
    await userEvent.click(screen.getByRole('button', { name: 'Run batch of 1' }));
    await waitFor(() => expect(screen.getByText('Opened repeat batch')).toBeInTheDocument());
    expect(useToasts.getState().toasts.some((t) => t.title === 'All spectra already processed')).toBe(true);
    expect(useToasts.getState().toasts.some((t) => t.title === 'Some details of earlier uploads were kept')).toBe(true);
  });
});
