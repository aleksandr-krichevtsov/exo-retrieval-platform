import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result } from '@/api/types';
import { ErrorBoundary } from '@/components/layout/error-boundary';
import { navFor } from '@/components/layout/nav';
import { RegistryRow } from '@/features/registry/registry-row';
import { useTheme } from '@/stores/theme';
import { renderWithProviders } from '@/test/render';
import { DisplaySettings } from './display-settings';

const SAMPLE_RESULT: Result = {
  id: '44444444-4444-4444-8444-444444444444',
  jobId: '55555555-5555-4555-8555-555555555555',
  modelVersionId: '11111111-1111-4111-8111-111111111111',
  isInDistribution: false,
  oodScore: 15.2,
  visibility: 'shared',
  publicIdentifier: 'exo.test.result-0001',
  createdAt: '2026-12-15T10:00:00Z',
  sharedAt: '2026-12-15T11:00:00Z',
  parameters: [],
  provenance: {
    spectrumSha256: 'b'.repeat(64),
    spectrumSource: 'Simulation',
    reductionPipeline: 'none',
    modelArtifactSha256: 'a'.repeat(64),
    datasetVersionId: '33333333-3333-4333-8333-333333333333',
    softwareVersion: 'surrogate-0.1.0',
    activityStartedAt: '2026-12-15T10:00:00Z',
    activityEndedAt: '2026-12-15T10:00:01Z',
    agentService: 'inference',
  },
};

function BrokenChild(): never {
  throw new Error('Synthetic render crash');
}

describe('DisplaySettings, RegistryRow, ErrorBoundary and role navigation', () => {
  beforeEach(() => {
    useTheme.setState({ theme: 'dark', scheme: 'dark', textSize: 'standard' });
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates theme scheme, text scale and handles mobile account sign-out in DisplaySettings', async () => {
    const onOpenChange = vi.fn();
    const onSignOut = vi.fn();
    const onDelete = vi.fn();
    renderWithProviders(
      <DisplaySettings
        open
        onOpenChange={onOpenChange}
        account={{ name: 'Tom Novak', role: 'Researcher', onSignOut, onDelete }}
      />,
    );

    expect(screen.getByText('Account and display')).toBeInTheDocument();
    expect(screen.getByText('Tom Novak')).toBeInTheDocument();
    expect(screen.getByText('This screen')).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText(/Science \(light\)/));
    expect(useTheme.getState().theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    await userEvent.click(screen.getByLabelText(/Large \(112\.5 %\)/));
    expect(useTheme.getState().textSize).toBe('large');
    expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1.125');

    await userEvent.click(screen.getByRole('button', { name: 'Sign out Tom Novak' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Delete account…' }));
    expect(onDelete).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders RegistryRow with selection toggle and missing-field fallbacks', async () => {
    const onToggle = vi.fn();
    renderWithProviders(
      <table>
        <tbody>
          <RegistryRow result={SAMPLE_RESULT} selected median={1240} model="Surrogate 0.1.0" onToggle={onToggle} />
          <RegistryRow
            result={{
              ...SAMPLE_RESULT,
              id: '99999999-aaaa-4bbb-8ccc-dddddddddddd',
              publicIdentifier: undefined,
              sharedAt: undefined,
            }}
            selected={false}
            model="Surrogate 0.1.0"
            onToggle={onToggle}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByRole('link', { name: 'exo.test.result-0001' })).toHaveAttribute(
      'href',
      `/results/${SAMPLE_RESULT.id}`,
    );
    expect(screen.getByRole('link', { name: '99999999' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select result exo.test.result-0001' }));
    expect(onToggle).toHaveBeenCalledWith(SAMPLE_RESULT);
  });

  it('catches render errors in ErrorBoundary and filters nav items by role', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWithProviders(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>,
    );
    expect(screen.getByText('This page could not be shown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeInTheDocument();
    expect(errSpy).toHaveBeenCalled();

    expect(navFor(['researcher']).map((n) => n.to)).toEqual([
      '/retrieve',
      '/results',
      '/batches',
      '/reports',
      '/analytics',
      '/assistant',
    ]);
    expect(navFor(['curator']).map((n) => n.to)).toEqual(['/registry', '/reports', '/analytics', '/assistant']);
    expect(navFor(['admin']).map((n) => n.to)).toContain('/admin/models');
  });
});
