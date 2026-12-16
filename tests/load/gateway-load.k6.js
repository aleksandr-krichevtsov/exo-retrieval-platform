/**
 * k6 load and stress test for the Exo Retrieval platform API gateway.
 *
 * Usage against local Docker Compose (default http://localhost:8080) or a cloud deployment:
 *   k6 run tests/load/gateway-load.k6.js
 *   k6 run -e BASE_URL=https://<host> -e TEST_EMAIL=tom.novak@example.org -e TEST_PASSWORD=Test-password-1 tests/load/gateway-load.k6.js
 *
 * Scenarios:
 *   1. steady_read_mix: ramps 1 -> 5 -> 15 -> 25 -> 0 virtual users calling public and authenticated read endpoints
 *      (/health/live, /api/catalog/parameters, /api/catalog/model-versions?usable=true, /api/registry/results).
 *   2. rate_limit_burst: fires a deliberate burst above the default gateway bucket (capacity 30, 120 rpm)
 *      from a single client IP to verify HTTP 429 enforcement with a numeric Retry-After header.
 *
 * Note: requires k6 (https://k6.io) installed locally. For an executable zero-dependency Node.js benchmark
 * that runs directly in this repository without k6 or Docker, see `node scripts/load-test-platform.mjs`.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const TEST_EMAIL = __ENV.TEST_EMAIL || 'tom.novak@example.org';
const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'Test-password-1';

const apiLatency = new Trend('exo_api_latency_ms', true);
const rateLimitHits = new Counter('exo_rate_limit_429_total');
const unexpectedErrors = new Rate('exo_unexpected_errors');

export const options = {
  scenarios: {
    steady_read_mix: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '15s', target: 5 },
        { duration: '30s', target: 15 },
        { duration: '30s', target: 25 },
        { duration: '15s', target: 0 },
      ],
      exec: 'readWorkflow',
      gracefulRampDown: '5s',
    },
    rate_limit_burst: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 45,
      startTime: '95s',
      exec: 'burstRateLimit',
    },
  },
  thresholds: {
    'http_req_duration{scenario:steady_read_mix}': ['p(95)<500', 'p(99)<1000'],
    'exo_unexpected_errors{scenario:steady_read_mix}': ['rate<0.01'],
    exo_rate_limit_429_total: ['count>0'],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/identity/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  check(loginRes, { 'setup login HTTP 200': (r) => r.status === 200 });
  const token = loginRes.status === 200 ? loginRes.json('accessToken') : '';
  return { token };
}

export function readWorkflow(data) {
  const headers = data.token ? { Authorization: `Bearer ${data.token}` } : {};

  const rHealth = http.get(`${BASE_URL}/health/live`);
  check(rHealth, { 'health/live 200': (r) => r.status === 200 });
  apiLatency.add(rHealth.timings.duration);
  unexpectedErrors.add(rHealth.status !== 200);

  const rParams = http.get(`${BASE_URL}/api/catalog/parameters`);
  const okParams = rParams.status === 200 || rParams.status === 429;
  check(rParams, { 'parameters 200 or 429': () => okParams });
  apiLatency.add(rParams.timings.duration);
  unexpectedErrors.add(!okParams);

  if (data.token) {
    const rModels = http.get(`${BASE_URL}/api/catalog/model-versions?usable=true`, { headers });
    const okModels = rModels.status === 200 || rModels.status === 429;
    check(rModels, { 'model-versions 200 or 429': () => okModels });
    apiLatency.add(rModels.timings.duration);
    unexpectedErrors.add(!okModels);

    const rResults = http.get(`${BASE_URL}/api/registry/results?limit=10`, { headers });
    const okResults = rResults.status === 200 || rResults.status === 429;
    check(rResults, { 'my results 200 or 429': () => okResults });
    apiLatency.add(rResults.timings.duration);
    unexpectedErrors.add(!okResults);
  }

  sleep(0.5);
}

export function burstRateLimit() {
  const res = http.get(`${BASE_URL}/api/catalog/parameters`);
  if (res.status === 429) {
    rateLimitHits.add(1);
    check(res, {
      '429 includes Retry-After header': (r) => Number(r.headers['Retry-After']) >= 1,
      '429 uses common error format': (r) => r.json('error') === 'TOO_MANY_REQUESTS',
    });
  }
}
