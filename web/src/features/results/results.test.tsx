import type { UseQueryResult } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { ModelVersion, Parameter, Result, SpectrumDetail, User } from '@/api/types';
import { useToasts } from '@/stores/toast';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { barDomain } from './bar-domain';
import { ParameterTable } from './parameter-table';
import { provenanceJson } from './provenance-json';
import { ProvenancePanel } from './provenance-panel';
import { isUuid, parameterLabel, parameterName } from './queries';
import { NESTED_SAMPLING_GUIDE, ReliabilityPanel } from './reliability-panel';
import { resultCsv } from './result-csv';
import { FlagWarning, ResultView, StubNotice } from './result-view';
import { ShareDialog } from './share-dialog';

const PARAMS: Parameter[] = [
  { id: 1, code: 'temperature', name: 'Temperature', unit: 'K' },
  { id: 2, code: 'h2o', name: 'H2O', unit: 'log10 VMR' },
  { id: 3, code: 'ratio', name: 'C/O ratio', unit: '' },
];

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
    sourceUrl: 'https://zenodo.org/records/6770103',
    licence: { code: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org', commercialUseAllowed: true },
    redistributionAllowed: true,
    derivedExportAllowed: true,
  },
  trainedOnDatasetVersionId: '33333333-3333-4333-8333-333333333333',
  trainedOnDatasetVersionLabel: 'abc-v1',
  parameters: PARAMS,
};

const RESULT: Result = {
  id: '44444444-4444-4444-8444-444444444444',
  jobId: '55555555-5555-4555-8555-555555555555',
  modelVersionId: MODEL.id,
  isInDistribution: true,
  oodScore: 8.68,
  oodThreshold: 11.7,
  visibility: 'public',
  publicIdentifier: 'exo.test.result-0001',
  createdAt: '2026-12-15T10:00:00Z',
  sharedAt: '2026-12-15T10:05:00Z',
  parameters: [
    { parameterId: 1, median: 1240, ci68Low: 1180, ci68High: 1300, ci95Low: 1120, ci95High: 1360 },
    { parameterId: 2, median: -4.2, ci68Low: -4.6, ci68High: -3.8, ci95Low: -5.0, ci95High: -3.4 },
  ],
  provenance: {
    spectrumSha256: 'b'.repeat(64),
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: 'a'.repeat(64),
    datasetVersionId: MODEL.trainedOnDatasetVersionId,
    softwareVersion: 'surrogate-0.1.0',
    activityStartedAt: '2026-12-15T10:00:00Z',
    activityEndedAt: '2026-12-15T10:00:01Z',
    agentUserId: '66666666-6666-4666-8666-666666666666',
    agentService: 'inference',
  },
};

const SPECTRUM: SpectrumDetail = {
  id: '77777777-7777-4777-8777-777777777777',
  fileName: 'planet, "alpha".csv',
  checksumSha256: 'b'.repeat(64),
  grid: 'abc-52',
  bins: 3,
  uploadedAt: '2026-12-15T09:59:00Z',
  source: 'Simulation',
  reductionPipeline: 'none',
  points: [
    { wavelengthUm: 1.1, depth: 0.015, depthErr: 0.0002 },
    { wavelengthUm: 2.3, depth: 0.0154, depthErr: 0.0003 },
    { wavelengthUm: 4.5, depth: 0.0148, depthErr: 0.00025 },
  ],
};

const OWNER: User = {
  id: '66666666-6666-4666-8666-666666666666',
  email: 'tom.novak@example.org',
  fullName: 'Tom Novak',
  roles: ['researcher'],
  createdAt: '2026-11-01T00:00:00Z',
};

describe('Results pure utilities (barDomain, provenanceJson, resultCsv, queries)', () => {
  it('computes 25 % padded bar domain and falls back to pad 1 when interval width is zero', () => {
    expect(barDomain(RESULT.parameters[0])).toEqual([1060, 1420]);
    expect(barDomain({ parameterId: 1, median: 5, ci68Low: 5, ci68High: 5, ci95Low: 5, ci95High: 5 })).toEqual([4, 6]);
  });

  it('builds W3C PROV JSON and omits agent when agentUserId is absent (public page privacy)', () => {
    const full = provenanceJson(RESULT, MODEL, SPECTRUM);
    expect(full.method).toBe('model-derived (neural surrogate)');
    expect(full.entity).toMatchObject({
      spectrumFile: 'planet, "alpha".csv',
      model: 'surrogate 0.1.0',
      calibrationReport: 'passed',
      licence: 'CC-BY-4.0',
    });
    expect(full.agent).toEqual({ user: RESULT.provenance.agentUserId });

    const pub: Result = { ...RESULT, provenance: { ...RESULT.provenance, agentUserId: undefined } };
    const uncalModel: ModelVersion = { ...MODEL, calibrationPassed: false };
    expect(provenanceJson(pub, uncalModel).entity.calibrationReport).toBe('not passed');
    expect(provenanceJson(pub).agent).toBeUndefined();
    expect(provenanceJson(pub).entity.model).toBe(RESULT.modelVersionId);
  });

  it('formats RFC 4180 CSV with escaped quotes/commas and fallback parameter names', () => {
    const csv = resultCsv(RESULT, PARAMS, MODEL, SPECTRUM);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('result_id,spectrum_file,parameter,unit,median');
    expect(lines[1]).toContain('"planet, ""alpha"".csv",Temperature,K,1240');
    expect(lines[1]).toContain('model-derived (neural surrogate),surrogate 0.1.0,passed,ABC database,CC-BY-4.0');

    const fallbackCsv = resultCsv(RESULT);
    expect(fallbackCsv).toContain('Parameter 1,,1240');
    expect(fallbackCsv).toContain(RESULT.modelVersionId);

    const stubResult: Result = {
      ...RESULT,
      provenance: { ...RESULT.provenance, softwareVersion: 'stub-0.1.0' },
    };
    const stubCsv = resultCsv(stubResult, PARAMS, MODEL, SPECTRUM);
    expect(stubCsv).toContain('demonstration values (inference stub; not a scientific result)');
    expect(stubCsv).not.toContain('model-derived (neural surrogate)');
    expect(provenanceJson(stubResult, MODEL, SPECTRUM).method).toBe(
      'demonstration values (inference stub; not a scientific result)',
    );
  });

  it('formats parameter names, labels and validates UUID strings', () => {
    expect(parameterName(PARAMS, 1)).toEqual({ name: 'Temperature', unit: 'K' });
    expect(parameterName(PARAMS, 99)).toEqual({ name: 'Parameter 99', unit: '' });
    expect(parameterLabel(PARAMS, 1)).toBe('Temperature, K');
    expect(parameterLabel(PARAMS, 3)).toBe('C/O ratio');
    expect(isUuid(RESULT.id)).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
  });
});

describe('Results components (ReliabilityPanel, ParameterTable, ProvenancePanel, ResultView, ShareDialog)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok-1',
      () => undefined,
    );
    useToasts.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    vi.restoreAllMocks();
  });

  it('renders ReliabilityPanel, StubNotice and FlagWarning for in-distribution vs flagged/stub results', () => {
    const { rerender } = renderWithProviders(
      <>
        <StubNotice result={RESULT} />
        <FlagWarning result={RESULT} />
        <ReliabilityPanel result={RESULT} />
      </>,
    );
    expect(screen.queryByText('Placeholder values')).not.toBeInTheDocument();
    expect(screen.queryByText('Treat this result with caution')).not.toBeInTheDocument();
    expect(screen.getByText(/The input is similar to the training data/)).toBeInTheDocument();
    expect(screen.getByText('11.7')).toBeInTheDocument();

    const flaggedStub: Result = {
      ...RESULT,
      isInDistribution: false,
      oodScore: 18.4,
      oodThreshold: undefined,
      provenance: { ...RESULT.provenance, softwareVersion: 'stub-0.1.0' },
    };
    rerender(
      <>
        <StubNotice result={flaggedStub} />
        <FlagWarning result={flaggedStub} />
        <ReliabilityPanel result={flaggedStub} />
      </>,
    );
    expect(screen.getByText('Placeholder values')).toBeInTheDocument();
    expect(screen.getByText('Treat this result with caution')).toBeInTheDocument();
    expect(screen.getByText(/the threshold of this run was not recorded/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /How to run nested sampling/ })).toHaveAttribute(
      'href',
      NESTED_SAMPLING_GUIDE,
    );
  });

  it('renders ParameterTable and ProvenancePanel with clipboard copy success and failure toasts', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    renderWithProviders(
      <>
        <ParameterTable values={RESULT.parameters} parameters={PARAMS} />
        <ProvenancePanel result={RESULT} model={MODEL} spectrum={SPECTRUM} owner={OWNER} />
      </>,
    );

    expect(screen.getAllByText('1240').length).toBeGreaterThan(0);
    expect(screen.getByText('Tom Novak')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Public page' })).toHaveAttribute('href', '/public/exo.test.result-0001');

    await userEvent.click(screen.getByRole('button', { name: 'Copy as JSON' }));
    await waitFor(() => expect(useToasts.getState().toasts[0]?.title).toBe('Provenance copied'));

    await userEvent.click(screen.getByRole('button', { name: 'Copy the spectrum checksum' }));
    await waitFor(() => expect(useToasts.getState().toasts[1]?.title).toBe('Could not copy'));
  });

  it('renders ResultView in tabbed mobile mode and wide two-column mode with spectrum states', async () => {
    const loadedSpectrum = {
      data: SPECTRUM,
      isPending: false,
      isError: false,
      error: null,
    } as unknown as UseQueryResult<SpectrumDetail>;

    // Default jsdom matchMedia returns false -> mobile tabs mode
    const { rerender } = renderWithProviders(
      <ResultView result={RESULT} parameters={PARAMS} model={MODEL} spectrum={loadedSpectrum} owner={OWNER} />,
    );
    expect(screen.getByRole('tablist', { name: 'Parts of the result' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Spectrum' }));
    expect(screen.getByRole('img', { name: /Input spectrum planet, "alpha"\.csv/ })).toBeInTheDocument();

    // Switch to wide desktop media query -> two-column grid showing all panels simultaneously
    const origMatchMedia = window.matchMedia;
    window.matchMedia = (q: string) =>
      ({
        matches: q.includes('min-width: 64em') || q.includes('min-width: 90em'),
        media: q,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;

    const failedSpectrum = {
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error('Spectrum missing'),
    } as unknown as UseQueryResult<SpectrumDetail>;

    try {
      rerender(<ResultView result={RESULT} parameters={PARAMS} model={MODEL} spectrum={failedSpectrum} />);
      expect(screen.getByText(/The input spectrum could not be loaded: Spectrum missing/)).toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('shares a result in ShareDialog and keeps dialog open with Retry on API failure', async () => {
    const onOpenChange = vi.fn();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Registry unavailable' }, 503))
      .mockResolvedValueOnce(jsonResponse({ ...RESULT, visibility: 'shared' }));

    renderWithProviders(<ShareDialog resultId={RESULT.id} open onOpenChange={onOpenChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Share with registry/ }));
    expect(await screen.findByText(/The result stays private/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(useToasts.getState().toasts.some((t) => t.title === 'Result shared with the registry')).toBe(true);
  });
});
