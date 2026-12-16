import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { AnalyticsFilter, AnalyticsSnapshot, AnalyticsStreamFrame, NormalizedAnalyticsEvent } from './types';

export interface SseSubscription {
  id: string;
  res: Pick<Response, 'write' | 'end' | 'writableEnded' | 'destroyed'> & Partial<Pick<Response, 'on'>>;
  filter: AnalyticsFilter;
  isStaff: boolean;
  backpressureStrikes: number;
}

export interface StreamHubOptions {
  maxClients?: number;
  heartbeatMs?: number;
  maxBackpressureStrikes?: number;
}

/**
 * Formats one Server-Sent Events frame (`event: <name>\ndata: <json>\n\n`).
 */
export function formatSseFrame(eventName: string, payload: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/**
 * Layer 3 SSE fan-out hub: manages authenticated long-lived client streams with
 * bounded concurrency, periodic keep-alive heartbeats and slow-client backpressure protection.
 */
export class AnalyticsStreamHub {
  private readonly clients = new Map<string, SseSubscription>();
  private readonly maxClients: number;
  private readonly heartbeatMs: number;
  private readonly maxBackpressureStrikes: number;
  private heartbeatTimer?: NodeJS.Timeout;
  private droppedSlowClientsCount = 0;
  private onClientsChanged?: (activeCount: number) => void;

  constructor(opts: StreamHubOptions = {}) {
    this.maxClients = opts.maxClients ?? 200;
    this.heartbeatMs = opts.heartbeatMs ?? 15_000;
    this.maxBackpressureStrikes = opts.maxBackpressureStrikes ?? 25;
  }

  setOnClientsChanged(cb: (activeCount: number) => void): void {
    this.onClientsChanged = cb;
  }

  get activeClients(): number {
    return this.clients.size;
  }

  get capacity(): number {
    return this.maxClients;
  }

  get droppedSlowClients(): number {
    return this.droppedSlowClientsCount;
  }

  startHeartbeats(): void {
    if (this.heartbeatTimer || this.heartbeatMs <= 0) return;
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(), this.heartbeatMs);
    this.heartbeatTimer.unref();
  }

  stopHeartbeats(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  /**
   * Registers a new SSE client and immediately writes its initial `snapshot` frame.
   * Returns null if the hub is at capacity (caller answers 503 with Retry-After).
   */
  subscribe(
    res: Pick<Response, 'write' | 'end' | 'writableEnded' | 'destroyed'> & Partial<Pick<Response, 'on'>>,
    filter: AnalyticsFilter,
    isStaff: boolean,
    initialSnapshot: AnalyticsSnapshot,
  ): string | null {
    if (this.clients.size >= this.maxClients) return null;
    const id = randomUUID();
    const sub: SseSubscription = { id, res, filter, isStaff, backpressureStrikes: 0 };
    res.on?.('drain', () => {
      sub.backpressureStrikes = 0;
    });
    this.clients.set(id, sub);
    const frame: AnalyticsStreamFrame = { type: 'snapshot', snapshot: initialSnapshot };
    this.safeWrite(sub, formatSseFrame('snapshot', frame));
    return id;
  }

  unsubscribe(id: string): void {
    this.clients.delete(id);
  }

  /**
   * Fans out one processed anonymized event to every connected client with that client's
   * filtered sliding-window snapshot.
   */
  broadcast(
    event: NormalizedAnalyticsEvent,
    buildSnapshot: (filter: AnalyticsFilter, isStaff: boolean) => AnalyticsSnapshot,
  ): number {
    if (this.clients.size === 0) return 0;
    // Cache snapshots per unique (filter, isStaff) signature so 50 clients sharing the same view compute once.
    const cache = new Map<string, string>();
    let delivered = 0;
    for (const sub of [...this.clients.values()]) {
      const key = `${sub.filter.window}|${sub.filter.modelVersionId ?? ''}|${sub.filter.eventType ?? ''}|${sub.filter.reliability ?? 'all'}|${sub.isStaff ? '1' : '0'}`;
      let serialized = cache.get(key);
      if (!serialized) {
        const frame: AnalyticsStreamFrame = {
          type: 'update',
          event,
          snapshot: buildSnapshot(sub.filter, sub.isStaff),
        };
        serialized = formatSseFrame('update', frame);
        cache.set(key, serialized);
      }
      if (this.safeWrite(sub, serialized)) delivered += 1;
    }
    return delivered;
  }

  sendHeartbeat(nowIso = new Date().toISOString()): number {
    const comment = `: heartbeat ${nowIso}\n\n`;
    const before = this.clients.size;
    let sent = 0;
    for (const sub of [...this.clients.values()]) {
      if (this.safeWrite(sub, comment)) sent += 1;
    }
    if (this.clients.size !== before) this.onClientsChanged?.(this.clients.size);
    return sent;
  }

  closeAll(): void {
    this.stopHeartbeats();
    for (const sub of [...this.clients.values()]) {
      try {
        if (!sub.res.writableEnded && !sub.res.destroyed) sub.res.end();
      } catch {
        // Ignore already closed client sockets on shutdown.
      }
      this.clients.delete(sub.id);
    }
  }

  private safeWrite(sub: SseSubscription, chunk: string): boolean {
    if (sub.res.writableEnded || sub.res.destroyed) {
      this.clients.delete(sub.id);
      return false;
    }
    try {
      const flushed = sub.res.write(chunk);
      if (!flushed) {
        sub.backpressureStrikes += 1;
        if (sub.backpressureStrikes >= this.maxBackpressureStrikes) {
          this.droppedSlowClientsCount += 1;
          this.clients.delete(sub.id);
          try {
            sub.res.end();
          } catch {
            // Socket already gone.
          }
          return false;
        }
      } else {
        sub.backpressureStrikes = 0;
      }
      return true;
    } catch {
      this.clients.delete(sub.id);
      return false;
    }
  }
}
