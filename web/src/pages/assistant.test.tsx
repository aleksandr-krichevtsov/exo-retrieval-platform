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

  it('lets a researcher attach a PNG image, previews and sends it, and clears it after send', async () => {
    const imageDone = {
      ...done,
      intent: 'image_analysis',
      answer: 'The spectrum shows a clear water feature [I1] matching the surrogate docs [S1].',
      image: { mediaType: 'image/png', bytes: 8, width: 16, height: 12, filename: 'spectrum.png' },
    };
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/v1/sessions')) return jsonResponse({ sessions: [] });
      if (url.endsWith('/v1/chat/stream'))
        return sse({ type: 'status', stage: 'generating', sessionId: 's1' }, { type: 'done', response: imageDone });
      return jsonResponse({}, 404);
    });

    renderWithProviders(<AssistantPage />);
    // Researcher does not see staff-only Add document, but can attach a chat image
    expect(screen.queryByRole('button', { name: /add document/i })).not.toBeInTheDocument();
    const imgInput = screen.getByLabelText(/Attach image \(PNG or JPEG/);
    expect(imgInput).toHaveAttribute('tabindex', '-1');

    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'spectrum.png', {
      type: 'image/png',
    });
    await userEvent.upload(imgInput, pngFile);
    expect(await screen.findByText('spectrum.png')).toBeInTheDocument();
    expect(screen.getByText(/sent with this message only, not stored/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Your question'), 'What does this spectrum plot show?');
    await userEvent.click(screen.getByRole('button', { name: /send/i }));

    expect(await screen.findByText(/clear water feature/)).toBeInTheDocument();
    expect(screen.getByText('I1')).toHaveAttribute('title', 'Attached image (this turn only)');
    expect(screen.getByText(/Attached image \[I1\]:/)).toBeInTheDocument();
    const chatCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/chat/stream'))!;
    expect(JSON.parse(chatCall[1].body)).toEqual({
      message: 'What does this spectrum plot show?',
      image: { mediaType: 'image/png', data: 'iVBORw0KGgo=', filename: 'spectrum.png' },
    });
    // Preview bar in composer is cleared after send
    expect(screen.queryByRole('button', { name: /remove attached image/i })).not.toBeInTheDocument();
  });

  it('allows removing an attached image and rejects unsupported or oversized images', async () => {
    renderWithProviders(<AssistantPage />);
    const imgInput = screen.getByLabelText(/Attach image \(PNG or JPEG/);

    // Invalid MIME rejected (use fireEvent/applyAccept:false since input has accept attribute)
    const gifFile = new File(['GIF89a'], 'anim.gif', { type: 'image/gif' });
    await userEvent.upload(imgInput, gifFile, { applyAccept: false });
    expect(await screen.findByText(/Choose a PNG or JPEG image\./)).toBeInTheDocument();

    // Oversized PNG rejected
    const huge = new File([new Uint8Array(2_000_001)], 'huge.png', { type: 'image/png' });
    await userEvent.upload(imgInput, huge);
    expect(await screen.findByText(/larger than 2 MB/)).toBeInTheDocument();

    // Attach valid JPEG then remove it before sending
    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'screen.jpg', { type: 'image/jpeg' });
    await userEvent.upload(imgInput, jpg);
    expect(await screen.findByText('screen.jpg')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /remove attached image/i }));
    expect(screen.queryByText('screen.jpg')).not.toBeInTheDocument();
  });

  it('shows metadata-only badge when reopening a session that had an attached image', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/v1/sessions'))
        return jsonResponse({ sessions: [{ id: 's-hist', title: 'Plot check', created_at: '2026-12-30T10:00:00Z' }] });
      if (url.endsWith('/v1/sessions/s-hist'))
        return jsonResponse({
          id: 's-hist',
          title: 'Plot check',
          messages: [
            {
              id: 1,
              role: 'user',
              content: 'Explain this plot',
              meta: {
                image: { mediaType: 'image/png', bytes: 142000, width: 1200, height: 600, filename: 'fig4.png' },
              },
              createdAt: '2026-12-30T10:00:00Z',
            },
            {
              id: 2,
              role: 'assistant',
              content: 'Posterior comparison [I1].',
              meta: {
                ...done,
                messageId: 2,
                image: { mediaType: 'image/png', bytes: 142000, width: 1200, height: 600, filename: 'fig4.png' },
              },
              createdAt: '2026-12-30T10:00:02Z',
            },
          ],
        });
      return jsonResponse({}, 404);
    });

    renderWithProviders(<AssistantPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Plot check' }));
    expect(await screen.findByText(/Attached image: fig4\.png \(1200×600, 139 kB — not stored\)/)).toBeInTheDocument();
    expect(screen.getByText('I1')).toHaveAttribute('title', 'Attached image (this turn only)');
  });
});
