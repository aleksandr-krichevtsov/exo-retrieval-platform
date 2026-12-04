/**
 * Distributed tracing with OpenTelemetry. Import this module FIRST in a service's main.ts: the instrumentations must
 * be in place before http, express and pg are loaded.
 *
 * Tracing is on only when OTEL_EXPORTER_OTLP_ENDPOINT is set (Docker Compose sets it to the Jaeger collector);
 * without it nothing is started, so tests and local runs need no collector. Spans go out over OTLP/HTTP.
 * Messages carry the trace context in their AMQP headers (W3C traceparent; see messaging.ts), so one trace follows a
 * retrieval from the gateway through RabbitMQ and the inference worker to the registry.
 */
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';

const QUIET_PATHS = ['/health/', '/metrics'];

export let tracingStarted = false;

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  // Only traces are exported over OTLP; metrics are scraped by Prometheus (metrics.ts) and logs go to Loki (logger.ts).
  process.env.OTEL_METRICS_EXPORTER ??= 'none';
  process.env.OTEL_LOGS_EXPORTER ??= 'none';
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME ?? process.env.SERVICE ?? 'exo-service',
    traceExporter: new OTLPTraceExporter(),
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => QUIET_PATHS.some((p) => (req.url ?? '').startsWith(p)),
      }),
      new ExpressInstrumentation(),
      new PgInstrumentation({ requireParentSpan: true }),
      new UndiciInstrumentation(),
    ],
  });
  sdk.start();
  tracingStarted = true;
  const stop = () => void sdk.shutdown().catch(() => undefined);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
