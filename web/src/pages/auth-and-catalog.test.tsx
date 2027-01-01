import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { Dataset, ModelVersion, Parameter, Result, User } from '@/api/types';
import { App } from '@/app';
import { AppShell } from '@/components/layout/app-shell';
import { Toaster } from '@/components/ui/toaster';
import { RequireAuth } from '@/features/auth/require-auth';
import { useAuth } from '@/stores/auth';
import { toast, useToasts } from '@/stores/toast';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { DesignSystemPage } from './design-system';
import { ModelsAndDataPage } from './models-and-data';
import { NotFoundPage } from './not-found';
import { PublicResultPage } from './public-result';
import { RegisterPage } from './register';
import { ReportsPage } from './reports';
import { ResetPasswordPage } from './reset-password';

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
const makeJwt = (sub: string, roles: string[]) =>
  `${b64({ alg: 'HS256' })}.${b64({ sub, roles, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

const PARAMS: Parameter[] = [
  { id: 1, code: 'temperature', name: 'Temperature', unit: 'K' },
  { id: 2, code: 'h2o', name: 'H2O', unit: '' },
];

const DATASETS: Dataset[] = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    code: 'abc',
    name: 'ABC database',
    sourceUrl: 'https://zenodo.org/records/6770103',
    licence: { code: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org', commercialUseAllowed: true },
    redistributionAllowed: true,
    derivedExportAllowed: true,
    termsNote: 'Attribution required.',
  },
  {
    id: '22222222-2222-4222-8222-222222222223',
    code: 'adc',
    name: 'ADC 2025',
    sourceUrl: 'https://www.kaggle.com',
    licence: {
      code: 'CC-BY-NC-4.0',
      name: 'CC BY-NC 4.0',
      url: 'https://creativecommons.org',
      commercialUseAllowed: false,
    },
    redistributionAllowed: false,
    derivedExportAllowed: false,
  },
];

const MODELS: ModelVersion[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    model: 'surrogate',
    stage: 2,
    version: '0.1.0',
    status: 'active',
    calibrationPassed: true,
    artifactSha256: 'a'.repeat(64),
    trainedOn: DATASETS[0],
    trainedOnDatasetVersionId: '33333333-3333-4333-8333-333333333333',
    trainedOnDatasetVersionLabel: 'abc-v1',
    parameters: PARAMS,
  },
  {
    id: '11111111-1111-4111-8111-111111111112',
    model: 'extractor',
    stage: 1,
    version: '0.1.0',
    status: 'candidate',
    calibrationPassed: false,
    artifactSha256: 'c'.repeat(64),
    trainedOn: DATASETS[1],
    trainedOnDatasetVersionId: '33333333-3333-4333-8333-333333333334',
    trainedOnDatasetVersionLabel: 'adc-v1',
    parameters: PARAMS,
  },
];

const PUBLIC_RESULT: Result = {
  id: '44444444-4444-4444-8444-444444444444',
  jobId: '55555555-5555-4555-8555-555555555555',
  modelVersionId: MODELS[0].id,
  isInDistribution: true,
  oodScore: 8.68,
  oodThreshold: 11.7,
  visibility: 'public',
  publicIdentifier: 'exo.test.result-0001',
  createdAt: '2026-12-15T10:00:00Z',
  sharedAt: '2026-12-15T10:05:00Z',
  parameters: [{ parameterId: 1, median: 1240, ci68Low: 1180, ci68High: 1300, ci95Low: 1120, ci95High: 1360 }],
  provenance: {
    spectrumSha256: 'b'.repeat(64),
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: 'a'.repeat(64),
    datasetVersionId: MODELS[0].trainedOnDatasetVersionId,
    softwareVersion: 'surrogate-0.1.0',
    activityStartedAt: '2026-12-15T10:00:00Z',
    activityEndedAt: '2026-12-15T10:00:01Z',
    agentService: 'inference',
  },
};

const ADMIN_USER: User = {
  id: 'u-admin',
  email: 'admin@example.org',
  fullName: 'Ada Admin',
  roles: ['admin'],
  createdAt: '2026-11-01T00:00:00Z',
};

describe('Auth, catalog, public result, shell and router pages', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => useAuth.getState().session?.token ?? null,
      () => useAuth.getState().expire(),
    );
    useAuth.setState({ session: null, expired: false, notice: null, signedOut: false });
    useToasts.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    sessionStorage.clear();
  });

  it('registers an account, maps 409 email conflicts inline, and shows server errors on RegisterPage', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 409, message: 'Exists' }, 409))
      .mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Unavailable' }, 503))
      .mockResolvedValueOnce(jsonResponse({ id: 'u-new' }, 201));

    renderWithProviders(
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/sign-in" element={<p>Sign-in destination</p>} />
      </Routes>,
      { route: '/register' },
    );

    // BA 2.8: informed about the processing at sign-up
    expect(screen.getByText('How your data are used')).toBeInTheDocument();
    expect(screen.getByText(/Article 6\(1\)\(b\)/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Full name'), 'Jane Doe');
    await userEvent.type(screen.getByLabelText('E-mail'), 'jane@example.org');
    await userEvent.type(screen.getByLabelText('Password'), 'Password123');
    await userEvent.type(screen.getByLabelText('Repeat the password'), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('An account with this e-mail already exists.')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('E-mail'));
    await userEvent.type(screen.getByLabelText('E-mail'), 'jane2@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('The account was not created')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Sign-in destination')).toBeInTheDocument();
    expect(useAuth.getState().notice).toContain('Your account was created');
  });

  it('handles both request and token-confirm stages on ResetPasswordPage', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Mail down' }, 503))
      .mockResolvedValueOnce(jsonResponse({ message: 'If an account exists, a link was sent.' }, 202));

    const r1 = renderWithProviders(
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Routes>,
      { route: '/reset-password' },
    );
    await userEvent.type(screen.getByLabelText('E-mail'), 'tom@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('The link was not sent')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Check your e-mail')).toBeInTheDocument();
    r1.unmount();

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 400, message: 'The link is expired' }, 400))
      .mockResolvedValueOnce(jsonResponse({ message: 'Password updated.' }));

    renderWithProviders(
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/sign-in" element={<p>Back to sign in</p>} />
      </Routes>,
      { route: '/reset-password?token=valid-reset-token-123456' },
    );
    await userEvent.type(screen.getByLabelText('New password'), 'NewPass1234');
    await userEvent.type(screen.getByLabelText('Repeat the new password'), 'NewPass1234');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByRole('link', { name: 'Ask for a new link' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('Back to sign in')).toBeInTheDocument();
  });

  it('renders ReportsPage and ModelsAndDataPage with tabs, licences, and retry on load errors', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 500, message: 'Catalog down' }, 500))
      .mockResolvedValueOnce(jsonResponse(MODELS));

    const rep = renderWithProviders(<ReportsPage />);
    expect(await screen.findByText('The model versions could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('Surrogate 0.1.0')).toBeInTheDocument();
    expect(screen.getByText('Passed')).toBeInTheDocument();
    expect(screen.getByText('Not passed')).toBeInTheDocument();
    expect(screen.getByText('Not allowed by the dataset terms')).toBeInTheDocument();
    rep.unmount();

    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/model-versions')) return jsonResponse(MODELS);
      if (url.includes('/datasets')) return jsonResponse(DATASETS);
      if (url.includes('/parameters')) return jsonResponse(PARAMS);
      return jsonResponse({});
    });
    renderWithProviders(<ModelsAndDataPage />);
    expect(await screen.findByText('Surrogate 0.1.0')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Datasets' }));
    expect(await screen.findByText('ABC database')).toBeInTheDocument();
    expect(screen.getByText('CC-BY-NC-4.0')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    expect(await screen.findByText('temperature')).toBeInTheDocument();
  });

  it('renders PublicResultPage (loaded, 404, 500 retry) and NotFoundPage', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/public/results/exo.test.result-0001')) return jsonResponse(PUBLIC_RESULT);
      if (url.includes('/public/results/missing')) return jsonResponse({ statusCode: 404, message: 'Not found' }, 404);
      if (url.includes('/public/results/err')) return jsonResponse({ statusCode: 503, message: 'Down' }, 503);
      if (url.includes('/model-versions/')) return jsonResponse(MODELS[0]);
      if (url.includes('/parameters')) return jsonResponse(PARAMS);
      return jsonResponse({});
    });

    const ok = renderWithProviders(
      <Routes>
        <Route path="/public/:publicId" element={<PublicResultPage />} />
      </Routes>,
      { route: '/public/exo.test.result-0001' },
    );
    expect(await screen.findByText('Result exo.test.result-0001')).toBeInTheDocument();
    ok.unmount();

    const nf = renderWithProviders(
      <Routes>
        <Route path="/public/:publicId" element={<PublicResultPage />} />
      </Routes>,
      { route: '/public/missing' },
    );
    expect(await screen.findByText('This result is not available')).toBeInTheDocument();
    nf.unmount();

    const err = renderWithProviders(
      <Routes>
        <Route path="/public/:publicId" element={<PublicResultPage />} />
      </Routes>,
      { route: '/public/err' },
    );
    expect(await screen.findByText('The result could not be loaded')).toBeInTheDocument();
    err.unmount();

    renderWithProviders(<NotFoundPage />);
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/');
  });

  it('renders AppShell with admin navigation, Display settings, Toaster dismiss, and App root redirect', async () => {
    useAuth.getState().signIn(makeJwt('u-admin', ['admin']));
    fetchMock.mockResolvedValue(jsonResponse(ADMIN_USER));

    const shell = renderWithProviders(
      <>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route path="/registry" element={<p>Registry body</p>} />
            </Route>
          </Route>
          <Route path="/sign-in" element={<p>Sign-in page</p>} />
        </Routes>
        <Toaster />
      </>,
      { route: '/registry' },
    );

    expect(await screen.findByText('Ada Admin')).toBeInTheDocument();
    expect(screen.getByText('Administration')).toBeInTheDocument();

    act(() => {
      toast.error('Upload failed', 'Check network');
    });
    expect(await screen.findByText('Upload failed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close message: Upload failed' }));
    expect(screen.queryByText('Upload failed')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Display settings/ }));
    expect(screen.getByText('This screen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    await userEvent.click(screen.getByRole('button', { name: 'Sign out Ada Admin' }));
    await waitFor(() => expect(useAuth.getState().session).toBeNull());
    expect(screen.getByText('Sign-in page')).toBeInTheDocument();
    shell.unmount();

    // Render DesignSystemPage verifying token pairs and breakpoint table
    const ds = renderWithProviders(<DesignSystemPage />);
    expect(screen.getByRole('heading', { name: 'Design system' })).toBeInTheDocument();
    expect(screen.getByText('Breakpoints and layouts')).toBeInTheDocument();
    ds.unmount();

    // Render root App redirecting unauthenticated visitor to /sign-in
    window.history.pushState({}, '', '/');
    const { unmount } = render(<App />);
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    unmount();
  });
});
