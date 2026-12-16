import '@exo/common/dist/load-secrets'; // first: NAME_FILE secrets become NAME before anything reads its configuration
import '@exo/common/dist/tracing'; // then: instruments http and express before they are loaded
import { JsonLogger, required, startMetricsServer } from '@exo/common';
import { createGateway } from './app';

/** Entry point: configuration from the environment (nothing hard-coded), then listen. The app itself is in app.ts. */
const logger = new JsonLogger('gateway');
// The AI assistant and real-time analytics are optional: without ASSISTANT_URL / ANALYTICS_URL there is no route and
// the platform runs as before. With them, streaming routes get longer timeouts and their absence does not make the gateway unready.
const assistantUrl = process.env.ASSISTANT_URL || undefined;
const analyticsUrl = process.env.ANALYTICS_URL || undefined;
const routeTimeoutsMs: Record<string, number> = {
  ...(assistantUrl ? { assistant: Number(process.env.ASSISTANT_TIMEOUT_MS ?? 60_000) } : {}),
  ...(analyticsUrl ? { analytics: Number(process.env.ANALYTICS_TIMEOUT_MS ?? 3_600_000) } : {}),
};
const optionalRoutes = [...(assistantUrl ? ['assistant'] : []), ...(analyticsUrl ? ['analytics'] : [])];
const { app, limiter } = createGateway({
  routes: {
    identity: required('IDENTITY_URL'),
    catalog: required('CATALOG_URL'),
    retrieval: required('RETRIEVAL_URL'),
    registry: required('REGISTRY_URL'),
    ...(assistantUrl ? { assistant: assistantUrl } : {}),
    ...(analyticsUrl ? { analytics: analyticsUrl } : {}),
  },
  routeTimeoutsMs: Object.keys(routeTimeoutsMs).length ? routeTimeoutsMs : undefined,
  optionalRoutes: optionalRoutes.length ? optionalRoutes : undefined,
  jwtSecret: required('JWT_SECRET'),
  ratePerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 120),
  burst: Number(process.env.RATE_LIMIT_BURST ?? 30),
  trustProxy: process.env.TRUST_PROXY || undefined,
});
setInterval(() => limiter.sweep(), 60_000).unref();

const port = Number(process.env.PORT ?? 8080);
const server = app.listen(port, () => logger.log(`gateway listening on port ${port}`));
startMetricsServer(); // METRICS_PORT: separate port, not published and not routed
// Stop taking connections on SIGTERM (docker stop) and finish the requests in progress; idle keep-alive connections
// are closed at once, and after 8 s the process exits anyway (Docker sends SIGKILL after 10 s).
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 8_000).unref();
});
