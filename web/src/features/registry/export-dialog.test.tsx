import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import type { Result } from '@/api/types';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { ExportDialog } from './export-dialog';

const MV_OK = '00000000-0000-4000-8000-000000000211';
const MV_NC = '00000000-0000-4000-8000-000000000212';
const result = (id: string, modelVersionId: string) => ({ id, modelVersionId }) as Result;
const A = result('11111111-1111-4111-8111-111111111111', MV_OK);
const B = result('22222222-2222-4222-8222-222222222222', MV_NC);
const model = (id: string, name: string, licence: string, allowed: boolean) => ({
  id,
  model: id === MV_OK ? 'surrogate' : 'pipeline',
  version: '0.1.0',
  trainedOn: { name, licence: { code: licence }, derivedExportAllowed: allowed },
});

describe('ExportDialog (UC-2, UX spec Figure 12)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined); // jsdom cannot download
    configureClient(
      () => 'tok',
      () => undefined,
    );
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith(MV_OK)) return jsonResponse(model(MV_OK, 'ABC database', 'CC-BY-4.0', true));
      if (url.endsWith(MV_NC)) return jsonResponse(model(MV_NC, 'ADC 2025', 'CC-BY-NC-4.0', false));
      if (url.endsWith('/registry/exports')) {
        const { format } = JSON.parse(String(init?.body));
        return jsonResponse({
          id: `e0e0e0e0-${format}`,
          included: [A.id],
          refused: [{ resultId: B.id, reason: 'terms' }],
          mediaType: 'text/plain',
          content: 'x',
        });
      }
      return jsonResponse({ statusCode: 404, message: 'no' }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('lists every result with its training data before the export and names the blocked one', async () => {
    renderWithProviders(<ExportDialog results={[A, B]} open onOpenChange={() => undefined} onDone={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'Export 2 results' })).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('1 of 2 results cannot be exported');
    expect(alert).toHaveTextContent(
      '22222222 was produced by Pipeline 0.1.0, which is trained on ADC 2025 (CC-BY-NC-4.0)',
    );
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('Included')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Not allowed')).toBeInTheDocument();
    // The button says how many results will be exported.
    expect(screen.getByRole('button', { name: /Export 1 result$/ })).toBeInTheDocument();
  });

  it('exports CSV and JSON and closes with a confirmation', async () => {
    const onOpenChange = vi.fn();
    const onDone = vi.fn();
    renderWithProviders(<ExportDialog results={[A, B]} open onOpenChange={onOpenChange} onDone={onDone} />);
    await userEvent.click(await screen.findByRole('button', { name: /Export 1 result$/ }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    const exports = fetchMock.mock.calls
      .filter(([u]) => String(u).endsWith('/registry/exports'))
      .map(([, i]) => JSON.parse(i.body));
    expect(exports).toEqual([
      { resultIds: [A.id, B.id], format: 'csv' },
      { resultIds: [A.id, B.id], format: 'json' },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('offers only Cancel when no selected result may be exported (S2-A3)', async () => {
    renderWithProviders(<ExportDialog results={[B]} open onOpenChange={() => undefined} onDone={() => undefined} />);
    expect(await screen.findByText('None of the selected results can be exported')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Export/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('keeps the dialog open with Retry when the download fails (S2-E1)', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith(MV_OK)
        ? jsonResponse(model(MV_OK, 'ABC database', 'CC-BY-4.0', true))
        : jsonResponse({ statusCode: 503, message: 'down' }, 503),
    );
    renderWithProviders(<ExportDialog results={[A]} open onOpenChange={() => undefined} onDone={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: /Export 1 result$/ }));
    expect(await screen.findByText('The download failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/ })).toBeInTheDocument();
  });

  it('says before the export that the results become public, but not for results that already are', async () => {
    const view = renderWithProviders(
      <ExportDialog results={[A, B]} open onOpenChange={() => undefined} onDone={() => undefined} />,
    );
    expect(await screen.findByText('1 result becomes public')).toBeInTheDocument();
    expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument();
    view.unmount();
    renderWithProviders(
      <ExportDialog
        results={[{ ...A, visibility: 'public' }]}
        open
        onOpenChange={() => undefined}
        onDone={() => undefined}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Export 1 result' })).toBeInTheDocument();
    expect(screen.queryByText(/becomes? public/)).not.toBeInTheDocument();
  });
});
