import express, { Express, NextFunction, Request, Response } from 'express';
import { Agent } from 'node:http';
import { createProxyMiddleware } from 'http-proxy-middleware';
import {
  CORRELATION_HEADER,
  JsonLogger,
  businessCounter,
  correlationIdFrom,
  httpRequestDuration,
  verifyToken,
} from '@exo/common';
import { RateLimiter } from './rate-limiter';

/*
 * The API gateway as an Express app built from its configuration (main.ts reads the environment and listens; the
 * tests build it with fake services behind it). Order of the middleware: correlation ID → health → internal paths
 * blocked → authentication → rate limit → routing.
 */

export interface GatewayConfig {
  /** Service name → base URL, e.g. { catalog: 'http://catalog:3000' }; reached as /api/<name>/... */
  routes: Record<string, string>;
  jwtSecret: string;
  ratePerMinute: number;
  burst: number;
  /** Express "trust proxy" setting (behind nginx: "uniquelocal"), or undefined. */
  trustProxy?: string;
  /** Timeout of a proxied request and of a readiness check of a service. */
  proxyTimeoutMs?: number;
  readinessTimeoutMs?: number;
  /** Longer timeouts for single routes (a service that waits for a language model, for example), by service name. */
  routeTimeoutsMs?: Record<string, number>;
  /** How long an unused kept-alive connection to a service stays open (tests shorten it). */
  upstreamIdleTimeoutMs?: number;
  /** Services the platform works without: reported in /health/ready, but their absence does not make the gateway unready. */
  optionalRoutes?: string[];
}

const logger = new JsonLogger('gateway');
const rateLimited = businessCounter(
  'exo_gateway_rate_limited_total',
  'Requests refused with 429 by the rate limit of the gateway',
);

/** Paths that need no token: sign-in, registration, public result pages, the parameter list, single model versions and the API descriptions. */
export const PUBLIC = [
  /^\/api\/identity\/auth\//,
  /^\/api\/registry\/public\//,
  /^\/api\/catalog\/parameters(\?|$)/,
  /^\/api\/catalog\/model-versions\/[0-9a-f-]{36}$/i,
  /^\/api\/[a-z]+\/(docs|openapi\.json)/,
];
// "metrics": a Python service (the assistant) serves /metrics on its HTTP port; the Node services use a separate port.
const INTERNAL = /^\/api\/[a-z]+\/(internal|metrics)(\/|\?|$)/i;

/** Names of the statuses the gateway itself answers with; the same names the services use (HttpStatus of NestJS). */
const STATUS_NAME: Record<number, string> = {
  401: 'UNAUTHORIZED',
  404: 'NOT_FOUND',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};
/** Same error format as the services (common/src/errors.ts), so a client handles every error in one way. */
const error = (res: Response, status: number, message: string) =>
  res.status(status).json({
    statusCode: status,
    error: STATUS_NAME[status] ?? 'ERROR',
    message,
    correlationId: res.getHeader(CORRELATION_HEADER),
  });

type Authenticated = Request & { clientId?: string };

export function createGateway(config: GatewayConfig): { app: Express; limiter: RateLimiter } {
  const { routes } = config;
  const limiter = new RateLimiter(config.ratePerMinute, config.burst);
  const app = express();
  // Behind the web container (nginx) every request comes from nginx; TRUST_PROXY lets req.ip use X-Forwarded-For,
  // so the rate limit for requests without a token is per client, not shared (docker-compose sets it to "uniquelocal").
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  // 1. Correlation ID: created here if the client sent none, passed to every service, returned to the client.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const id = correlationIdFrom(req.headers[CORRELATION_HEADER]);
    req.headers[CORRELATION_HEADER] = id;
    res.setHeader(CORRELATION_HEADER, id);
    const started = Date.now();
    res.on('finish', () => {
      if (!req.path.startsWith('/health')) {
        // Metrics by service (first path segment after /api), not by raw path, so IDs do not create new series.
        const service = /^\/api\/([a-z]+)\//.exec(req.path)?.[1];
        httpRequestDuration.observe(
          {
            method: req.method,
            route: service && service in routes ? `/api/${service}` : 'other',
            status: String(res.statusCode),
          },
          (Date.now() - started) / 1000,
        );
        logger.write(res.statusCode >= 500 ? 'error' : 'info', 'request', {
          correlationId: id,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Date.now() - started,
        });
      }
    });
    next();
  });

  // 2. Health of the gateway and, for readiness, of every service behind it.
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const checks = await Promise.all(
      Object.entries(routes).map(async ([name, url]) => {
        try {
          const r = await fetch(`${url}/health/ready`, {
            signal: AbortSignal.timeout(config.readinessTimeoutMs ?? 1500),
          });
          return [name, r.ok ? 'ok' : 'down'];
        } catch {
          return [name, 'down'];
        }
      }),
    );
    const services = Object.fromEntries(checks);
    const optional = new Set(config.optionalRoutes ?? []);
    const ok = Object.entries(services).every(([name, s]) => s === 'ok' || optional.has(name));
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', services });
  });

  // 3. Internal endpoints of the services are never reachable from outside.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (INTERNAL.test(req.path)) return error(res, 404, 'Not found');
    next();
  });

  // 4. Authentication: every request except the public paths needs a valid token.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (PUBLIC.some((p) => p.test(req.originalUrl))) return next();
    try {
      const user = verifyToken(req.headers.authorization, config.jwtSecret);
      (req as Authenticated).clientId = `user:${user.userId}`;
      next();
    } catch (e) {
      error(res, 401, (e as Error).message);
    }
  });

  // 5. Rate limiting per signed-in user, or per IP address for anonymous requests.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const client = (req as Authenticated).clientId ?? `ip:${req.ip}`;
    const wait = limiter.take(client);
    if (!wait) return next();
    rateLimited.inc();
    res.setHeader('Retry-After', String(wait));
    error(res, 429, `Too many requests. Try again in ${wait} s.`);
  });

  // 6. Routing: /api/<service>/<path> → <service>/<path>, with timeouts and a clear answer when a service is down.
  // The connections to the services are kept alive. Without an agent the proxy library sends "Connection: close", and on
  // such a request the ingress of Azure Container Apps cut large responses (probe in the gateway container, 24.12.2026,
  // 1.7 MB file: 6 of 6 direct requests with close cut, 3 of 3 on a kept-alive connection whole). An unused connection is
  // closed after 4 s, less than the 5 s after which a Node or uvicorn service closes it (Docker Compose, where the gateway
  // talks to the services directly; the idle limit of the Azure ingress was not measured).
  const upstreamAgent = new Agent({ keepAlive: true, timeout: config.upstreamIdleTimeoutMs ?? 4_000 });
  for (const [name, target] of Object.entries(routes)) {
    app.use(
      `/api/${name}`,
      createProxyMiddleware({
        target,
        changeOrigin: true,
        agent: upstreamAgent,
        headers: { connection: 'keep-alive' }, // also when the caller's own request said "Connection: close"
        proxyTimeout: config.routeTimeoutsMs?.[name] ?? config.proxyTimeoutMs ?? 10_000,
        timeout: config.routeTimeoutsMs?.[name] ?? config.proxyTimeoutMs ?? 10_000,
        on: {
          proxyRes: (proxyRes, req, res) => {
            const r = res as Response;
            // "Connection" and "Keep-Alive" describe the gateway's connection to the service, not the caller's: without
            // them the proxy library answers as the caller asked. A request body that was not read to its end (a service
            // that refuses an upload early) leaves the caller's connection unusable, so it is closed.
            delete proxyRes.headers.connection;
            delete proxyRes.headers['keep-alive'];
            if (!req.complete) proxyRes.headers.connection = 'close';
            const closeDownstream = () => {
              if (r.writableEnded || r.destroyed) return;
              // Logged here because a destroyed response never reaches the request log ("finish").
              logger.write('warn', `${name} response cut off`, {
                correlationId: r.getHeader(CORRELATION_HEADER),
                path: req.url,
              });
              r.destroy();
            };
            // If an upstream SSE/streaming service crashes or is killed mid-stream after sending headers,
            // immediately tear down the downstream socket so nginx and browsers detect disconnect at once.
            proxyRes.on('aborted', closeDownstream);
            proxyRes.on('error', closeDownstream);
            proxyRes.on('close', () => {
              if (!proxyRes.complete) closeDownstream();
            });
          },
          error: (err, _req, res) => {
            logger.write('error', `${name} unavailable`, { reason: err.message });
            const r = res as Response;
            if (!r.headersSent) error(r, 503, `The ${name} service is temporarily unavailable. Try again in a minute.`);
            else if (!r.writableEnded && !r.destroyed) r.destroy();
          },
        },
      }),
    );
  }

  app.use((_req, res) => error(res, 404, 'Not found'));
  return { app, limiter };
}
