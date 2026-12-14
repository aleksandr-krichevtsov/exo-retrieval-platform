/**
 * Token bucket per client: `capacity` requests at once, refilled at `perMinute` requests per minute.
 * Short bursts are allowed, a steady flood is cut off with 429 before it reaches the services.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updated: number }>();

  constructor(
    private readonly perMinute: number,
    private readonly capacity: number,
    private readonly now = () => Date.now(),
  ) {}

  /** Returns 0 when the request may pass, otherwise the number of seconds to wait. */
  take(client: string): number {
    const t = this.now();
    const b = this.buckets.get(client) ?? { tokens: this.capacity, updated: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.updated) / 60_000) * this.perMinute);
    b.updated = t;
    this.buckets.set(client, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - b.tokens) / this.perMinute) * 60);
  }

  /** Drops buckets that are full again, so memory does not grow with the number of clients. */
  sweep(): void {
    const t = this.now();
    for (const [k, b] of this.buckets) {
      if (b.tokens + ((t - b.updated) / 60_000) * this.perMinute >= this.capacity) this.buckets.delete(k);
    }
  }

  get size(): number {
    return this.buckets.size;
  }
}
