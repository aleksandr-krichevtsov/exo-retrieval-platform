import { INestApplication, Type } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { createService } from '../bootstrap';

/*
 * Support for the integration tests (*.int.test.ts): each test file builds the real Nest application of a service
 * in its own process and talks to it over HTTP, with the real PostgreSQL (fresh test data), RabbitMQ and Redis.
 * They run only with INTEGRATION=1 (scripts/check-all.sh and the CI workflow set it) and only while the services of
 * the stack are NOT running: the in-process services consume the same queues.
 *
 *   INTEGRATION=1 PGHOST=127.0.0.1 PGPORT=5432 <SERVICE>_APP_PASSWORD=… AMQP_URL=… [REDIS_URL=…] npm run test:integration
 */

export const INTEGRATION = process.env.INTEGRATION === '1';
export const SKIP = INTEGRATION
  ? false
  : 'integration test: set INTEGRATION=1 and start PostgreSQL and RabbitMQ (scripts/check-all.sh)';

/** Test users of db/test-data (fixed IDs). */
export const USERS = {
  tom: { id: '00000000-0000-4000-8000-000000000001', roles: ['researcher'] },
  anna: { id: '00000000-0000-4000-8000-000000000002', roles: ['curator'] },
  admin: { id: '00000000-0000-4000-8000-000000000003', roles: ['admin'] },
  lea: { id: '00000000-0000-4000-8000-000000000004', roles: ['researcher', 'curator'] },
} as const;
/** Usable model version (active, calibrated, stage 2) and a candidate one of db/test-data. */
export const MODEL_VERSION = {
  usable: '00000000-0000-4000-8000-000000000211',
  candidate: '00000000-0000-4000-8000-000000000212',
};

const SECRET_FALLBACK = 'integration-test-jwt-secret-0123456789abcdef';
const INTERNAL_FALLBACK = 'integration-test-internal-token-0123456789';

/** Sets the environment of one service (its own database role) before its AppModule is loaded. */
export function useServiceEnv(service: 'identity' | 'catalog' | 'retrieval' | 'registry'): void {
  const password = process.env[`${service.toUpperCase()}_APP_PASSWORD`] ?? '';
  const host = process.env.PGHOST ?? '127.0.0.1';
  const port = process.env.PGPORT ?? '5432';
  process.env.DATABASE_URL = `postgres://${service}_app:${encodeURIComponent(password)}@${host}:${port}/${process.env.PGDATABASE ?? 'exo'}`;
  process.env.JWT_SECRET ??= SECRET_FALLBACK;
  process.env.INTERNAL_TOKEN ??= INTERNAL_FALLBACK;
  delete process.env.METRICS_PORT; // no separate metrics server in a test process
}

/** A signed access token like identity issues it. */
export function tokenFor(user: { id: string; roles: readonly string[] }): string {
  return jwt.sign({ roles: user.roles }, process.env.JWT_SECRET ?? SECRET_FALLBACK, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: 'exo-identity',
    expiresIn: 600,
  });
}

export interface RunningService {
  app: INestApplication;
  url: string;
  close(): Promise<void>;
}

/** Builds the service exactly as in production (createService) and listens on a free port. */
export async function startInProcess(module: Type<unknown>, service: string): Promise<RunningService> {
  const app = await createService(module, service, `${service} (test)`, 'integration test');
  await app.listen(0, '127.0.0.1');
  const url = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  return { app, url, close: () => app.close() };
}

/** fetch with a bearer token and JSON; returns status and parsed body. */
export async function call(
  url: string,
  init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  let body: BodyInit | undefined;
  if (init.body instanceof FormData) body = init.body;
  else if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const res = await fetch(url, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: parsed, headers: res.headers };
}
