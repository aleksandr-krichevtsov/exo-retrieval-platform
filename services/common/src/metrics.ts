import { createServer, Server } from 'node:http';
import { NextFunction, Request, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';

/**
 * Prometheus metrics of a service. They are served on a separate port (METRICS_PORT, 9464 in Docker Compose) that is
 * not published and not routed by the gateway, so only Prometheus inside the network reads them.
 */
export const metrics = new Registry();
collectDefaultMetrics({ register: metrics });

export const httpRequestDuration = new Histogram({
  name: 'exo_http_request_duration_seconds',
  help: 'Duration of HTTP requests answered by the service',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metrics],
});

export const messagesPublished = new Counter({
  name: 'exo_messages_published_total',
  help: 'Messages published to RabbitMQ and confirmed by the broker',
  labelNames: ['type'] as const,
  registers: [metrics],
});

export const messagesConsumed = new Counter({
  name: 'exo_messages_consumed_total',
  help: 'Messages taken from RabbitMQ, by outcome: handled (a repeated delivery is handled without a change), retried, dead_lettered',
  labelNames: ['type', 'outcome'] as const,
  registers: [metrics],
});

export const outboxPending = new Gauge({
  name: 'exo_outbox_pending_messages',
  help: 'Messages written to the outbox and not yet confirmed by the broker',
  registers: [metrics],
});

export const dependencyCalls = new Counter({
  name: 'exo_dependency_calls_total',
  help: 'HTTP calls to other services, by dependency and outcome: ok, client_error, failed, rejected (circuit open or bulkhead full)',
  labelNames: ['dependency', 'outcome'] as const,
  registers: [metrics],
});

/** Business metric helper for the services (for example jobs finished by status). */
export function businessCounter(name: string, help: string, labelNames: string[] = []): Counter<string> {
  return new Counter({ name, help, labelNames, registers: [metrics] });
}

export function businessGauge(name: string, help: string, labelNames: string[] = []): Gauge<string> {
  return new Gauge({ name, help, labelNames, registers: [metrics] });
}

export function businessHistogram(
  name: string,
  help: string,
  buckets: number[],
  labelNames: string[] = [],
): Histogram<string> {
  return new Histogram({ name, help, buckets, labelNames, registers: [metrics] });
}

/** Express middleware: request duration by route template (not by raw path, so IDs do not create new series). */
export function httpMetrics() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.path.startsWith('/health')) return next();
    const end = httpRequestDuration.startTimer();
    res.on('finish', () => {
      const route = (req.route?.path as string | undefined) ?? (res.statusCode === 404 ? 'unmatched' : 'other');
      end({ method: req.method, route: `${req.baseUrl ?? ''}${route}`, status: String(res.statusCode) });
    });
    next();
  };
}

/** Serves GET /metrics on its own port when METRICS_PORT is set. */
export function startMetricsServer(port = Number(process.env.METRICS_PORT ?? 0)): Server | undefined {
  if (!port) return undefined;
  const server = createServer(async (req, res) => {
    if (req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': metrics.contentType });
    res.end(await metrics.metrics());
  });
  server.listen(port);
  return server;
}
