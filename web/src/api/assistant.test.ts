import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from './client';
import { MAX_IMAGE_BYTES, parseEvents, readImageFile, streamChat, type StreamEvent } from './assistant';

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

  it('includes an attached image payload in the stream request body when provided', async () => {
    fetchMock.mockResolvedValue(streamOf([sse({ type: 'token', text: 'Plot ok [I1]' })]));
    await streamChat('inspect this', 's1', () => undefined, undefined, {
      mediaType: 'image/png',
      data: 'iVBORw0KGgo=',
      filename: 'plot.png',
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({
      message: 'inspect this',
      sessionId: 's1',
      image: { mediaType: 'image/png', data: 'iVBORw0KGgo=', filename: 'plot.png' },
    });
  });
});

describe('readImageFile', () => {
  it('reads PNG and JPEG files into raw base64 and a data: preview URL', async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'spectrum.png', { type: 'image/png' });
    const parsed = await readImageFile(png);
    expect(parsed.mediaType).toBe('image/png');
    expect(parsed.filename).toBe('spectrum.png');
    expect(parsed.bytes).toBe(4);
    expect(parsed.data).toBe('iVBORw==');
    expect(parsed.previewUrl).toBe('data:image/png;base64,iVBORw==');

    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'result.jpg', { type: 'image/jpeg' });
    const parsedJpg = await readImageFile(jpg);
    expect(parsedJpg.mediaType).toBe('image/jpeg');

    const longName = `spectrum_${'a'.repeat(150)}.png`;
    const parsedLong = await readImageFile(
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], longName, { type: 'image/png' }),
    );
    expect(parsedLong.filename).toHaveLength(120);
  });

  it('rejects unsupported image types, empty files and files over 2 MB', async () => {
    const svg = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' });
    await expect(readImageFile(svg)).rejects.toThrow(/PNG or JPEG/);
    const gif = new File(['GIF89a'], 'bad.gif', { type: 'image/gif' });
    await expect(readImageFile(gif)).rejects.toThrow(/PNG or JPEG/);
    const empty = new File([], 'empty.png', { type: 'image/png' });
    await expect(readImageFile(empty)).rejects.toThrow(/empty/);
    const big = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'huge.png', { type: 'image/png' });
    await expect(readImageFile(big)).rejects.toThrow(/larger than 2 MB/);
  });
});
