import { LoggerService } from '@nestjs/common';
import { context, trace } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { currentCorrelationId } from './context';

type Level = 'debug' | 'info' | 'warn' | 'error';

/**
 * Ships log lines to Grafana Loki (push API) when LOKI_URL is set, in batches once a second. Logging never waits for
 * Loki and never fails because of it: when Loki cannot be reached, the batch is dropped and counted, and the lines
 * are still on stdout/stderr for `docker compose logs`.
 */
class LokiShipper {
  private buffer: { labels: string; level: Level; service: string; ts: string; line: string }[] = [];
  dropped = 0;

  constructor(
    private readonly url: string,
    private readonly maxBatch = 500,
  ) {
    setInterval(() => void this.flush(), 1000).unref();
  }

  add(service: string, level: Level, line: string): void {
    if (this.buffer.length >= 10 * this.maxBatch) {
      this.dropped += 1;
      return;
    }
    const ts = `${Date.now()}000000`; // nanoseconds, as the Loki push API expects
    this.buffer.push({ labels: `${service}|${level}`, level, service, ts, line });
    if (this.buffer.length >= this.maxBatch) void this.flush();
  }

  async flush(): Promise<void> {
    if (!this.buffer.length) return;
    const batch = this.buffer;
    this.buffer = [];
    const streams = new Map<string, { stream: Record<string, string>; values: [string, string][] }>();
    for (const e of batch) {
      const s = streams.get(e.labels) ?? {
        stream: { app: 'exo-retrieval', service: e.service, level: e.level },
        values: [],
      };
      s.values.push([e.ts, e.line]);
      streams.set(e.labels, s);
    }
    // The push itself must not create trace spans or log lines.
    await context.with(suppressTracing(context.active()), async () => {
      try {
        const res = await fetch(`${this.url}/loki/api/v1/push`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ streams: [...streams.values()] }),
          signal: AbortSignal.timeout(2000),
        });
        if (!res.ok) this.dropped += batch.length;
      } catch {
        this.dropped += batch.length;
      }
    });
  }
}

const loki = process.env.LOKI_URL ? new LokiShipper(process.env.LOKI_URL.replace(/\/$/, '')) : undefined;
const MIN_LEVEL: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = MIN_LEVEL[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? MIN_LEVEL.info;

/**
 * Structured JSON logger: one line per event with time, level, service, correlation ID and, when tracing is on, the
 * trace and span IDs, so that the logs of all services can be filtered by one request in Loki and opened as a trace
 * in Jaeger.
 */
export class JsonLogger implements LoggerService {
  constructor(private readonly service: string) {}

  write(level: Level, message: unknown, fields: Record<string, unknown> = {}): void {
    if (MIN_LEVEL[level] < threshold) return;
    const span = trace.getSpan(context.active())?.spanContext();
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      service: this.service,
      correlationId: currentCorrelationId(),
      ...(span && span.traceFlags ? { traceId: span.traceId, spanId: span.spanId } : {}),
      message: typeof message === 'string' ? message : JSON.stringify(message),
      ...fields,
    });
    const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    out.write(line + '\n');
    loki?.add(this.service, level, line);
  }

  log(message: unknown, context?: string): void {
    this.write('info', message, context ? { context } : {});
  }
  error(message: unknown, trace?: string, context?: string): void {
    this.write('error', message, { trace, context });
  }
  warn(message: unknown, context?: string): void {
    this.write('warn', message, context ? { context } : {});
  }
  debug(message: unknown, context?: string): void {
    this.write('debug', message, context ? { context } : {});
  }
  verbose(message: unknown, context?: string): void {
    this.write('debug', message, context ? { context } : {});
  }
}
