import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import { useAuth } from '@/stores/auth';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { AssistantPage } from './assistant';

const done = {
  sessionId: 's1',
  messageId: 7,
  answer: 'A surrogate is faster [S1].',
  language: 'en',
  intent: 'methods',
  outcome: 'ok',
  sources: [
    {
      label: 'S1',
      title: 'Surrogate paper',
      section: 'Results',
      page: 4,
      kind: 'paper',
      licence: 'CC BY 4.0',
      source: 'x',
    },
  ],
  tools: [],
  model: 'gemini-test',
  fallbackFrom: null,
  degraded: null,
  warnings: [],
  cached: false,
  latencyMs: 900,
};
const sse = (...events: object[]) =>
  new Response(events.map((e) => `event: e\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

describe('Assistant page', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok',
      () => undefined,
    );
    useAuth.setState({
      session: { token: 'tok', userId: 'u1', roles: ['researcher'], expiresAt: Date.now() + 3_600_000 },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/v1/sessions')) return jsonResponse({ sessions: [] });
      if (url.endsWith('/v1/chat/stream'))
        return sse(
          { type: 'status', stage: 'searching', sessionId: 's1' },
          { type: 'token', text: 'A surrogate' },
          { type: 'done', response: done },
        );
      return jsonResponse({}, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('sends a question, shows the answer with its source and licence, and starts a new conversation', async () => {
    renderWithProviders(<AssistantPage />);
    await userEvent.type(screen.getByLabelText('Your question'), 'Why use a surrogate?');
    await userEvent.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText(/A surrogate is faster/)).toBeInTheDocument();
    expect(screen.getByText('Why use a surrogate?')).toBeInTheDocument();
    expect(screen.getByText(/Surrogate paper/)).toBeInTheDocument();
    expect(screen.getByText(/licence: CC BY 4.0/)).toBeInTheDocument();
    expect(screen.getByText(/Model: gemini-test/)).toBeInTheDocument();
    const body = JSON.parse(fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/chat/stream'))![1].body);
    expect(body).toEqual({ message: 'Why use a surrogate?' });

    await userEvent.click(screen.getByRole('button', { name: /new conversation/i }));
    expect(screen.queryByText(/A surrogate is faster/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toHaveValue('');
  });

  it('continues the same conversation with the session id of the first answer', async () => {
    renderWithProviders(<AssistantPage />);
    const box = screen.getByLabelText('Your question');
    await userEvent.type(box, 'one{Enter}');
    await screen.findByText(/A surrogate is faster/);
    await userEvent.type(box, 'two{Enter}');
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/chat/stream'))).toHaveLength(2),
    );
    const second = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/chat/stream'))[1][1];
    expect(JSON.parse(second.body)).toEqual({ message: 'two', sessionId: 's1' });
  });

  it('shows the answer of the service when the limit is reached, with the wait time, and keeps the question box', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/v1/sessions')
        ? jsonResponse({ sessions: [] })
        : jsonResponse({ statusCode: 429, error: 'TOO_MANY_REQUESTS', message: 'Too many questions.' }, 429, {
            'retry-after': '9',
          }),
    );
    renderWithProviders(<AssistantPage />);
    await userEvent.type(screen.getByLabelText('Your question'), 'hello there{Enter}');
    expect(await screen.findByText(/Too many questions\./)).toBeInTheDocument();
    expect(screen.getByText(/Try again in 9 s/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Answer of the assistant')).not.toBeInTheDocument();
  });

  it('marks an answer that is only a list of passages, because no model answered', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/v1/sessions')
        ? jsonResponse({ sessions: [] })
        : sse({ type: 'done', response: { ...done, model: null, degraded: 'llm_unavailable', outcome: 'degraded' } }),
    );
    renderWithProviders(<AssistantPage />);
    await userEvent.type(screen.getByLabelText('Your question'), 'anything{Enter}');
    expect(await screen.findByText(/not answering now/)).toBeInTheDocument();
    expect(screen.getByText('No model used')).toBeInTheDocument();
  });

  it('offers adding a document only to curators and administrators', async () => {
    const { unmount } = renderWithProviders(<AssistantPage />);
    expect(screen.queryByRole('button', { name: /add document/i })).not.toBeInTheDocument();
    unmount();
    useAuth.setState({
      session: { token: 'tok', userId: 'u2', roles: ['curator'], expiresAt: Date.now() + 3_600_000 },
    });
    renderWithProviders(<AssistantPage />);
    expect(screen.getByRole('button', { name: /add document/i })).toBeInTheDocument();
  });

  it('aligns the Send button with the textarea rather than the character counter (DEF-038)', () => {
    renderWithProviders(<AssistantPage />);
    const textarea = screen.getByLabelText('Your question');
    const sendBtn = screen.getByRole('button', { name: /send/i });
    const counter = screen.getByText('0 / 4000');
    const row = sendBtn.parentElement!;
    expect(row.contains(textarea)).toBe(true);
    expect(row.contains(counter)).toBe(false);
  });

  it('uses a styled file picker and controlled licence selector in Add document dialog (DEF-039)', async () => {
    useAuth.setState({
      session: { token: 'tok', userId: 'u2', roles: ['curator'], expiresAt: Date.now() + 3_600_000 },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/v1/sessions')) return jsonResponse({ sessions: [] });
      if (url.endsWith('/v1/knowledge')) return jsonResponse({ stats: { documents: 5, pages: 40 }, documents: [] });
      if (url.includes('/v1/knowledge/documents')) return jsonResponse({ id: 'u-1', chunks: 3 }, 201);
      return jsonResponse({}, 404);
    });

    renderWithProviders(<AssistantPage />);
    await userEvent.click(screen.getByRole('button', { name: /add document/i }));
    const fileInput = screen.getByLabelText(/File \(PDF/);
    expect(fileInput.className).toContain('sr-only');
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeInTheDocument();

    const licenceSelect = screen.getByLabelText('Licence');
    expect(licenceSelect.tagName).toBe('SELECT');
    await userEvent.selectOptions(licenceSelect, 'CC BY 4.0');
    expect(licenceSelect).toHaveValue('CC BY 4.0');

    // Selecting "Other open licence…" reveals the custom licence input
    await userEvent.selectOptions(licenceSelect, '__other__');
    const custom = screen.getByLabelText('Specify licence');
    await userEvent.type(custom, 'CC BY-SA 4.0');

    const mdFile = new File(['# Notes\n\nContent about retrieval.'], 'notes.md', { type: 'text/markdown' });
    await userEvent.upload(fileInput, mdFile);
    expect(screen.getByText(/notes\.md/)).toBeInTheDocument();

    const submit = screen.getAllByRole('button', { name: 'Add document' }).at(-1)!;
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    expect(await screen.findByText('Document added')).toBeInTheDocument();
    const uploadCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v1/knowledge/documents'))!;
    expect(String(uploadCall[0])).toContain('licence=CC+BY-SA+4.0');
  });
});
