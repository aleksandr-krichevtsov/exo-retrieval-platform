import { logger } from '@/lib/logger';

/** Error of any API call, in the platform's common error format. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly correlationId?: string,
    /** Seconds to wait before trying again (Retry-After of a 429). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type TokenSource = () => string | null;
type UnauthorizedHandler = () => void;

let getToken: TokenSource = () => null;
let onUnauthorized: UnauthorizedHandler = () => undefined;

/** The auth store registers itself here, so the client does not depend on React. */
export function configureClient(tokenSource: TokenSource, unauthorized: UnauthorizedHandler): void {
  getToken = tokenSource;
  onUnauthorized = unauthorized;
}

/** The current token, for calls that cannot use `request` (a streamed answer). */
export const currentToken = (): string | null => getToken();
/** What to do when the server rejected the token. */
export const handleUnauthorized = (): void => onUnauthorized();

const MESSAGES: Record<number, string> = {
  0: 'The server cannot be reached. Check your connection and try again.',
  403: 'You do not have permission for this action.',
  404: 'This item does not exist or is not available to you.',
  429: 'Too many requests. Wait a moment and try again.',
  500: 'Something went wrong on the server. Try again in a minute.',
  503: 'A service is temporarily unavailable. Try again in a minute.',
};

export function messageOf(status: number, body: unknown): string {
  // A plain 500 carries no useful text for the user ("Internal server error"); other statuses carry specific messages.
  if (status === 500) return MESSAGES[500];
  const m = (body as { message?: string | string[] } | null)?.message;
  if (Array.isArray(m)) return m.join(' ');
  if (typeof m === 'string' && m) return m;
  return MESSAGES[status] ?? MESSAGES[500];
}

/**
 * Central fetch wrapper: base path, token, JSON, timeout, one error type for every failure.
 * A 401 signs the user out (the token is missing or expired).
 */
export async function request<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData)) headers.set('content-type', 'application/json');

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? 15000),
    });
  } catch (e) {
    logger.error('network error', { path, reason: (e as Error).message });
    throw new ApiError(0, MESSAGES[0]);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const correlationId = res.headers.get('x-correlation-id') ?? undefined;
    const retryAfter = Number(res.headers.get('retry-after')) || undefined;
    const error = new ApiError(res.status, messageOf(res.status, body), correlationId, retryAfter);
    logger.error('api error', { path, status: res.status, correlationId });
    if (res.status === 401 && !path.startsWith('/identity/auth/')) onUnauthorized();
    throw error;
  }
  return body as T;
}

export const json = (data: unknown) => JSON.stringify(data);
