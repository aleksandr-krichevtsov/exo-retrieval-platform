import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { Batch, Grid, Job, Result, Spectrum } from '@/api/types';
import { jsonResponse } from '@/test/render';
import { batchStatus, uploadBatch } from './batch-upload';
import { checkFiles } from './check-files';
import { detailsErrors, EMPTY_DETAILS, keptEarlierDetails } from './details';
import { sha256Hex } from './spectrum-csv';
import { uploadOrReuse } from './upload';
import { stepsOf, useRetrieval } from './use-retrieval';

const GRID: Grid = {
  code: 'test-2',
  maxFileBytes: 100 * 1024 * 1024,
  bins: [
    { binIndex: 0, wavelengthUm: 1.1 },
    { binIndex: 1, wavelengthUm: 2.2 },
  ],
};

const DETAILS = { source: ' Simulation ', reductionPipeline: 'none', targetName: ' ' };
const STORED = { source: 'Simulation', reductionPipeline: 'none' };
const VALID_CSV = 'wavelength_um,depth,depth_err\n1.1,0.015,0.0002\n2.2,0.016,0.0002\n';

function makeFile(name: string, content: string): File {
  const f = new File([content], name, { type: 'text/csv' });
  const bytes = new TextEncoder().encode(content);
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.buffer.slice(0) });
  Object.defineProperty(f, 'text', { value: async () => content });
  return f;
}

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('Retrieval upload, batching and file-check utilities', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok-1',
      () => undefined,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    vi.restoreAllMocks();
  });

  it('reuses a stored spectrum by SHA-256 when POST /retrieval/spectra returns 409', async () => {
    const file = makeFile('dup.csv', VALID_CSV);
    const hash = await sha256Hex(file);
    const stored: Spectrum = {
      id: 'spec-1',
      fileName: 'dup.csv',
      checksumSha256: hash,
      grid: 'test-2',
      bins: 2,
      uploadedAt: '2026-12-15T10:00:00Z',
      source: 'not recorded',
      reductionPipeline: 'not recorded',
    };

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 409, message: 'Duplicate' }, 409))
      .mockResolvedValueOnce(jsonResponse([stored]));

    await expect(uploadOrReuse(file, DETAILS)).resolves.toEqual(stored);

    // 409 when stored list has no matching hash rethrows the original ApiError
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 409, message: 'Duplicate' }, 409))
      .mockResolvedValueOnce(jsonResponse([]));
    await expect(uploadOrReuse(file, DETAILS)).rejects.toMatchObject({ status: 409 });

    // Non-409 error is rethrown immediately
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 422, message: 'Bad CSV' }, 422));
    await expect(uploadOrReuse(file, DETAILS)).rejects.toMatchObject({ status: 422 });
  });

  it('uploads a batch with 429 Retry-After waiting, deduplicated IDs, 422 filename prefix, and abort handling', async () => {
    const f1 = makeFile('a.csv', VALID_CSV);
    const f2 = makeFile('b.csv', VALID_CSV);
    const batch: Batch = {
      id: 'batch-1',
      label: 'Run 1',
      submittedAt: '2026-12-15T10:00:00Z',
      jobsTotal: 1,
      jobsSucceeded: 0,
      jobsFailed: 0,
      jobsOpen: 1,
    };

    // Mock setTimeout to resolve immediately for 429 Retry-After
    const origSetTimeout = window.setTimeout;
    vi.spyOn(window, 'setTimeout').mockImplementation(((cb: TimerHandler) => {
      if (typeof cb === 'function') cb();
      return 0;
    }) as typeof window.setTimeout);

    const progress: [number, boolean][] = [];
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 429, message: 'Slow down' }, 429, { 'retry-after': '1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'spec-1', ...STORED }))
      .mockResolvedValueOnce(jsonResponse({ id: 'spec-1', ...STORED, source: 'Earlier source' }))
      .mockResolvedValueOnce(jsonResponse(batch));

    try {
      const created = await uploadBatch([f1, f2], DETAILS, 'Run 1', 'mv-1', (done, wait) =>
        progress.push([done, wait]),
      );
      expect(created).toEqual({ ...batch, keptDetails: 1 });
      const sent = fetchMock.mock.calls[1][1].body as FormData;
      expect([...sent.keys()]).toEqual(['source', 'reductionPipeline', 'file']); // an empty target is not sent
      expect(sent.get('source')).toBe('Simulation');
      expect(progress).toEqual([
        [0, true],
        [1, false],
        [2, false],
      ]);
      const body = JSON.parse(fetchMock.mock.calls[3][1].body as string);
      expect(body.spectrumIds).toEqual(['spec-1']);
    } finally {
      window.setTimeout = origSetTimeout;
    }

    // 422 error includes the offending filename
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 422, message: 'Wrong bins' }, 422));
    await expect(uploadBatch([f1], DETAILS, 'Run 2', 'mv-1', () => undefined)).rejects.toThrow('a.csv: Wrong bins');

    // Aborted signal rejects with AbortError
    const ac = new AbortController();
    ac.abort();
    await expect(uploadBatch([f1], DETAILS, 'Run 3', 'mv-1', () => undefined, ac.signal)).rejects.toThrow(
      'Upload cancelled',
    );
  });

  it('checks the details of a spectrum with the rules of the service and notices details that were kept', () => {
    expect(Object.keys(detailsErrors(EMPTY_DETAILS))).toEqual(['source', 'reductionPipeline']);
    expect(detailsErrors(DETAILS)).toEqual({});
    const long = 'x'.repeat(201);
    expect(Object.keys(detailsErrors({ source: long, reductionPipeline: long, targetName: long }))).toHaveLength(3);
    const stored = { ...STORED } as Spectrum;
    expect(keptEarlierDetails(stored, DETAILS)).toBe(false);
    expect(keptEarlierDetails(stored, { ...DETAILS, targetName: 'WASP-39 b' })).toBe(true);
  });

  it('classifies batchStatus accurately across running, all-failed, partial and succeeded states', () => {
    const base: Batch = {
      id: 'b',
      label: 'L',
      submittedAt: '2026-12-15T00:00:00Z',
      jobsTotal: 3,
      jobsSucceeded: 0,
      jobsFailed: 0,
      jobsOpen: 1,
    };
    expect(batchStatus(base)).toBe('running');
    expect(batchStatus({ ...base, jobsOpen: 0, jobsFailed: 3 })).toBe('failed');
    expect(batchStatus({ ...base, jobsOpen: 0, jobsFailed: 1, jobsSucceeded: 2 })).toBe('succeeded');
    expect(batchStatus({ ...base, jobsTotal: 0, jobsOpen: 0, jobsFailed: 0 })).toBe('succeeded');
  });

  it('validates files on the main thread when Worker is absent and delegates to Worker when available', async () => {
    const good = makeFile('good.csv', VALID_CSV);
    const badExt = makeFile('notes.txt', 'hello');
    const badCsv = makeFile('bad.csv', 'wavelength_um,depth,depth_err\n1.1,2.0,0.001\n2.2,0.01,0.001\n');

    vi.stubGlobal('Worker', undefined);
    const errs = await checkFiles([good, badExt, badCsv], GRID);
    expect(errs[0]).toBeNull();
    expect(errs[1]).toContain('Choose a CSV file');
    expect(errs[2]).toContain('depth');

    // Worker path: success + terminate, then failure payload
    const terminate = vi.fn();
    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      terminate = terminate;
      postMessage() {
        this.onmessage?.({ data: { errors: [null] } } as MessageEvent);
      }
    }
    vi.stubGlobal('Worker', FakeWorker);
    await expect(checkFiles([good], GRID)).resolves.toEqual([null]);
    expect(terminate).toHaveBeenCalledTimes(1);

    class FailingWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      terminate = vi.fn();
      postMessage() {
        this.onmessage?.({ data: { failure: 'Worker crashed' } } as MessageEvent);
      }
    }
    vi.stubGlobal('Worker', FailingWorker);
    await expect(checkFiles([good], GRID)).rejects.toThrow('Worker crashed');
  });
});

describe('stepsOf and useRetrieval state machine', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok-1',
      () => undefined,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('maps every retrieval phase to the four UC-1 stepper states', () => {
    expect(stepsOf({ fileChosen: false, fileValid: null, phase: 'idle' }).map((s) => s.state)).toEqual([
      'current',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: false, phase: 'idle' }).map((s) => s.state)).toEqual([
      'done',
      'failed',
      'upcoming',
      'upcoming',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: null, phase: 'idle' }).map((s) => s.state)).toEqual([
      'done',
      'current',
      'upcoming',
      'upcoming',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: true, phase: 'running' }).map((s) => s.state)).toEqual([
      'done',
      'done',
      'current',
      'upcoming',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: true, phase: 'failed' }).map((s) => s.state)).toEqual([
      'done',
      'done',
      'failed',
      'upcoming',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: true, phase: 'done' }).map((s) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'done',
    ]);
    expect(stepsOf({ fileChosen: true, fileValid: true, phase: 'ready' }).map((s) => s.state)).toEqual([
      'done',
      'done',
      'upcoming',
      'upcoming',
    ]);
  });

  it('runs upload -> job -> succeeded -> result discovery and supports retry/reset on 503 and 422', async () => {
    const file = makeFile('planet.csv', VALID_CSV);
    const job: Job = {
      id: 'job-1',
      spectrumId: 'spec-1',
      modelVersionId: 'mv-1',
      status: 'succeeded',
      submittedAt: '2026-12-15T10:00:00Z',
    };
    const resObj: Result = {
      id: 'res-1',
      jobId: 'job-1',
      modelVersionId: 'mv-1',
      isInDistribution: true,
      oodScore: 5.1,
      visibility: 'private',
      createdAt: '2026-12-15T10:00:01Z',
      parameters: [],
      provenance: {
        spectrumSha256: 'b'.repeat(64),
        spectrumSource: 'Simulation',
        reductionPipeline: 'none',
        modelArtifactSha256: 'a'.repeat(64),
        datasetVersionId: 'dv-1',
        softwareVersion: 'surrogate-0.1.0',
        activityStartedAt: '2026-12-15T10:00:00Z',
        activityEndedAt: '2026-12-15T10:00:01Z',
        agentService: 'inference',
      },
    };

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'spec-1', ...STORED }))
      .mockResolvedValueOnce(jsonResponse(job))
      .mockResolvedValueOnce(jsonResponse(job))
      .mockResolvedValueOnce(jsonResponse({ total: 1, items: [resObj] }));

    const { result } = renderHook(() => useRetrieval(), { wrapper: wrapper() });
    act(() => result.current.start({ file, details: DETAILS, modelVersionId: 'mv-1' }));

    await waitFor(() => expect(result.current.phase).toBe('done'));
    expect(result.current.result?.id).toBe('res-1');
    expect(result.current.reused).toBe(true);

    // Reset + 503 server error -> retryable failure message, then retry reuses spectrum without re-uploading
    act(() => result.current.reset());
    expect(result.current.phase).toBe('idle');

    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Down' }, 503));
    act(() => result.current.start({ file, details: DETAILS, modelVersionId: 'mv-1' }));
    await waitFor(() => expect(result.current.phase).toBe('failed'));
    expect(result.current.failure?.title).toBe('The retrieval could not start');

    // Retry reuses spectrum.current and goes directly to POST /retrieval/jobs
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...job, status: 'failed', error: 'Numerical solver diverged' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...job, status: 'failed', error: 'Numerical solver diverged' }));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.failure?.title).toBe('The retrieval did not finish'));
    expect(result.current.failure?.text).toBe('Numerical solver diverged');

    // Server-side 422 on a new file sets phase === 'invalid'
    const badFile = makeFile('bad.csv', VALID_CSV);
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 422, message: 'Bad grid' }, 422));
    act(() => result.current.start({ file: badFile, details: DETAILS, modelVersionId: 'mv-1' }));
    await waitFor(() => expect(result.current.phase).toBe('invalid'));
    expect(result.current.serverInvalid).toBe('Bad grid');
  });

  it('treats retry() before start as a no-op and reset() restores idle state after failure', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useRetrieval(), { wrapper });
    act(() => result.current.retry());
    expect(result.current.phase).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 422, message: 'Bad grid' }, 422));
    act(() => result.current.start({ file: makeFile('bad.csv', VALID_CSV), details: DETAILS, modelVersionId: 'mv-1' }));
    await waitFor(() => expect(result.current.phase).toBe('invalid'));
    expect(result.current.serverInvalid).toBe('Bad grid');

    act(() => result.current.reset());
    expect(result.current.phase).toBe('idle');
    expect(result.current.serverInvalid).toBeNull();
    expect(result.current.failure).toBeNull();
  });
});
