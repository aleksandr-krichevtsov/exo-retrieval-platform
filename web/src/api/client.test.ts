import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/render';
import { ApiError, configureClient, request } from './client';

describe('API client', () => {
  const fetchMock = vi.fn();
  const unauthorized = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(() => 'tok-123', unauthorized);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    unauthorized.mockReset();
  });

  it('sends the token and the JSON body to the gateway path', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await expect(request('/catalog/parameters', { method: 'POST', body: '{}' })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/catalog/parameters');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok-123');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
  });

  it('turns the common error format into an ApiError with the server message and correlation ID', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { statusCode: 422, error: 'Unprocessable Entity', message: 'Row 3: depth must be between 0 and 1.' },
        422,
        {
          'x-correlation-id': 'c-1',
        },
      ),
    );
    const err = await request('/retrieval/spectra').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, message: 'Row 3: depth must be between 0 and 1.', correlationId: 'c-1' });
  });

  it('uses a friendly message when the server sends none', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));
    await expect(request('/registry/results')).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('temporarily unavailable'),
    });
  });

  it('reports a network failure as status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(request('/registry/results')).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining('cannot be reached'),
    });
  });

  it('signs out on 401, except for the sign-in call itself', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ statusCode: 401, message: 'Invalid token' }, 401));
    await expect(request('/registry/results')).rejects.toBeInstanceOf(ApiError);
    expect(unauthorized).toHaveBeenCalledTimes(1);
    await expect(request('/identity/auth/login', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(ApiError);
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});
