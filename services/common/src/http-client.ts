import { ServiceUnavailableException, HttpException } from '@nestjs/common';
import { CORRELATION_HEADER, requestContext } from './context';
import { JsonLogger } from './logger';

export interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** Timeout of one attempt, ms. */
  timeoutMs?: number;
  /** Extra attempts after the first; only for idempotent calls. */
  retries?: number;
  headers?: Record<string, string>;
}

/**
 * Circuit breaker: after `threshold` failures in a row the dependency is treated as down
 * for `openMs`, and calls fail at once instead of waiting for a timeout every time.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(private readonly threshold = 5, private readonly openMs = 15_000, private readonly now = () => Date.now()) {}

  canCall(): boolean {
    if (this.failures < this.threshold) return true;
    if (this.now() - this.openedAt >= this.openMs) return true; // half-open: let one call through
    return false;
  }

  success(): void { this.failures = 0; }

  failure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }

  get state(): 'closed' | 'open' | 'half-open' {
    if (this.failures < this.threshold) return 'closed';
    return this.now() - this.openedAt >= this.openMs ? 'half-open' : 'open';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * HTTP client for calls to other services: timeout per attempt, retries with exponential
 * backoff, circuit breaker, and the correlation ID and the caller's token passed on.
 */
export class ServiceClient {
  private readonly breaker = new CircuitBreaker();

  constructor(private readonly name: string, private readonly baseUrl: string, private readonly logger: JsonLogger) {}

  async call<T>(path: string, options: CallOptions = {}): Promise<T> {
    const { method = 'GET', body, timeoutMs = 3000, retries = method === 'GET' ? 2 : 0, headers = {} } = options;
    if (!this.breaker.canCall()) {
      throw new ServiceUnavailableException(`The ${this.name} service is temporarily unavailable`);
    }
    const ctx = requestContext.getStore();
    const allHeaders: Record<string, string> = { 'content-type': 'application/json', ...headers };
    if (ctx?.correlationId) allHeaders[CORRELATION_HEADER] = ctx.correlationId;
    if (ctx?.authorization && !allHeaders.authorization) allHeaders.authorization = ctx.authorization;

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(100 * 2 ** (attempt - 1)); // 100, 200, 400 ms
      try {
        const res = await fetch(this.baseUrl + path, {
          method, headers: allHeaders, body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : undefined;
        if (res.status >= 500) throw new Error(`${this.name} answered ${res.status}`);
        this.breaker.success();
        if (!res.ok) throw new HttpException(data ?? { message: res.statusText }, res.status); // 4xx: not retried
        return data as T;
      } catch (err) {
        if (err instanceof HttpException) throw err;
        lastError = err;
        this.logger.write('warn', `call to ${this.name} failed`, { path, attempt, reason: (err as Error).message });
      }
    }
    this.breaker.failure();
    throw new ServiceUnavailableException(`The ${this.name} service did not answer: ${(lastError as Error)?.message}`);
  }
}
