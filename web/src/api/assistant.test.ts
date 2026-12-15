import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from './client';
import { parseEvents, streamChat, type StreamEvent } from './assistant';

const sse = (...events: object[]) => events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('');
const streamOf = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        chunks.forEach((c) => controller.enqueue(enc.encode(c)));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );

describe('answer stream', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok',
      () => undefined,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('parses complete events and keeps the unfinished rest', () => {
    const { events, rest } = parseEvents(`${sse({ type: 'token', text: 'a' })}data: {"type":"tok`);
    expect(events).toEqual([{ type: 'token', text: 'a' }]);
    expect(rest).toBe('data: {"type":"tok');
  });

  it('skips a damaged event and keeps the others', () => {
    const { events } = parseEvents(`data: {broken\n\n${sse({ type: 'token', text: 'b' })}`);
    expect(events).toEqual([{ type: 'token', text: 'b' }]);
  });

  it('delivers events that arrive split in the middle, with the token of the user', async () => {
    const full = sse(
      { type: 'status', stage: 'searching' },
      { type: 'token', text: 'Hel' },
      { type: 'token', text: 'lo' },
    );
    fetchMock.mockResolvedValue(streamOf([full.slice(0, 40), full.slice(40, 90), full.slice(90)]));
    const seen: StreamEvent[] = [];
    await streamChat('hi', undefined, (e) => seen.push(e));
    expect(seen.map((e) => e.type)).toEqual(['status', 'token', 'token']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/assistant/v1/chat/stream');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual({ message: 'hi' });
  });

  it('turns an error before the stream into an ApiError with the message of the service', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ statusCode: 429, error: 'TOO_MANY_REQUESTS', message: 'Too many questions.' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '12', 'x-correlation-id': 'c-1' },
      }),
    );
    await expect(streamChat('hi', 's1', () => undefined)).rejects.toMatchObject({
      status: 429,
      message: 'Too many questions.',
      retryAfter: 12,
      correlationId: 'c-1',
    });
  });

  it('reports an unreachable server in plain words', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(streamChat('hi', undefined, () => undefined)).rejects.toMatchObject({ status: 0 });
  });
});
