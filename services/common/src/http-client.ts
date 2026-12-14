import { ServiceUnavailableException, HttpException } from '@nestjs/common';
import { CORRELATION_HEADER, requestContext } from './context';
import { JsonLogger } from './logger';
import { dependencyCalls } from './metrics';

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

  constructor(
    private readonly threshold = 5,
    private readonly openMs = 15_000,
    private readonly now = () => Date.now(),
  ) {}

  canCall(): boolean {
    if (this.failures < this.threshold) return true;
    if (this.now() - this.openedAt >= this.openMs) return true; // half-open: let one call through
    return false;
  }

  success(): void {
    this.failures = 0;
  }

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
 * Bulkhead: at most `limit` calls to one dependency at the same time and at most `queueLimit` waiting. A slow
 * dependency then ties up a bounded part of the service instead of every request it handles.
 */
export class Bulkhead {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly limit = 10,
    private readonly queueLimit = 50,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      if (this.waiting.length >= this.queueLimit) throw new BulkheadFullError();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }

  get inUse(): number {
    return this.active;
  }
  get queued(): number {
    return this.waiting.length;
  }
}

export class BulkheadFullError extends Error {
  constructor() {
    super('too many calls in progress');
  }
}

/**
 * HTTP client for calls to other services: timeout per attempt, retries with exponential
 * backoff, circuit breaker, and the correlation ID and the caller's token passed on.
 */
export class ServiceClient {
  private readonly breaker = new CircuitBreaker();
  private readonly bulkhead: Bulkhead;

  constructor(
    private readonly name: string,
    private readonly baseUrl: string,
    private readonly logger: JsonLogger,
    maxConcurrent = 10,
  ) {
    this.bulkhead = new Bulkhead(maxConcurrent);
  }

  async call<T>(path: string, options: CallOptions = {}): Promise<T> {
    if (!this.breaker.canCall()) {
      dependencyCalls.inc({ dependency: this.name, outcome: 'rejected' });
      throw new ServiceUnavailableException(`The ${this.name} service is temporarily unavailable`);
    }
    try {
      return await this.bulkhead.run(() => this.attempts<T>(path, options));
    } catch (e) {
      if (e instanceof BulkheadFullError) {
        dependencyCalls.inc({ dependency: this.name, outcome: 'rejected' });
        throw new ServiceUnavailableException(
          `Too many requests to the ${this.name} service are in progress. Try again in a minute.`,
        );
      }
      throw e;
    }
  }

  private async attempts<T>(path: string, options: CallOptions): Promise<T> {
    const { method = 'GET', body, timeoutMs = 3000, retries = method === 'GET' ? 2 : 0, headers = {} } = options;
    const ctx = requestContext.getStore();
    const allHeaders: Record<string, string> = { 'content-type': 'application/json', ...headers };
    if (ctx?.correlationId) allHeaders[CORRELATION_HEADER] = ctx.correlationId;
    if (ctx?.authorization && !allHeaders.authorization) allHeaders.authorization = ctx.authorization;

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(100 * 2 ** (attempt - 1)); // 100, 200, 400 ms
      try {
        const res = await fetch(this.baseUrl + path, {
          method,
          headers: allHeaders,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : undefined;
        if (res.status >= 500) throw new Error(`${this.name} answered ${res.status}`);
        this.breaker.success();
        if (!res.ok) {
          dependencyCalls.inc({ dependency: this.name, outcome: 'client_error' });
          throw new HttpException(data ?? { message: res.statusText }, res.status); // 4xx: not retried
        }
        dependencyCalls.inc({ dependency: this.name, outcome: 'ok' });
        return data as T;
      } catch (err) {
        if (err instanceof HttpException) throw err;
        lastError = err;
        this.logger.write('warn', `call to ${this.name} failed`, { path, attempt, reason: (err as Error).message });
      }
    }
    this.breaker.failure();
    dependencyCalls.inc({ dependency: this.name, outcome: 'failed' });
    throw new ServiceUnavailableException(`The ${this.name} service did not answer: ${(lastError as Error)?.message}`);
  }
}
