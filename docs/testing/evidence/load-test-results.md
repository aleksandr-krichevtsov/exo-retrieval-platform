# Platform Load and Stress Test Results (`scripts/load-test-platform.mjs`)

Measured on 2026-12-15 (win32 10.0.26300, AMD Ryzen 7 7840HS w/ Radeon 780M Graphics, 16 logical cores, 15.3 GiB RAM, Node v24.20.0).

## 1. Real Express API Gateway concurrency curve

Authenticated `GET /api/catalog/model-versions?usable=true` through `services/gateway` (real HS256 JWT check, correlation ID, Prometheus histogram, HTTP proxy to a local JSON upstream; rate limit raised so pure proxy overhead is measured).

| Concurrent VUs | Requests | Throughput (req/s) | Mean (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Error rate |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 100 | 249.8 | 4 | 3.65 | 7.2 | 8.73 | 11.52 | 0 % |
| 5 | 100 | 335 | 14.82 | 14 | 20.02 | 22.04 | 22.1 | 0 % |
| 10 | 100 | 410.1 | 24.16 | 23.24 | 30.44 | 30.96 | 31.04 | 0 % |
| 20 | 100 | 443.5 | 44.37 | 44.11 | 56.46 | 57.2 | 57.45 | 0 % |
| 40 | 200 | 509.5 | 77.03 | 76.98 | 91.27 | 91.73 | 91.82 | 0 % |

## 2. Gateway rate-limiter stress test (production defaults: 120 rpm, burst 30)

- Flood client (60 concurrent requests): `200` = **30**, `429` = **30** (`Retry-After`: 1–1 s).
- Concurrent isolated client (10 requests): `200` = **10 / 10**.
- Verdict: **PASS**.

## 3. Real FastAPI inference service (`POST /infer`, `OMP_NUM_THREADS=1`)

### 3a. StubBackend (`stub-0.1.0`, 8-bin demo spectrum)

| Concurrent VUs | Requests | Throughput (req/s) | p50 (ms) | p95 (ms) | Max (ms) | Error rate |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 30 | 64.8 | 15.45 | 16.32 | 17.04 | 0 % |
| 5 | 30 | 610.8 | 7.71 | 10.93 | 10.98 | 0 % |
| 10 | 40 | 648.4 | 14.49 | 17.05 | 17.86 | 0 % |

### 3b. SurrogateBackend (`surrogate-maf5-0.1.0`, 52-bin ABC held-out Planet 4, 2,000 posterior samples + OOD flag)

`InferenceService` deliberately serialises model runs behind one lock (one CPU core per worker, BA K1), so concurrent requests queue cleanly with 0 % error rate while per-request wait scales with queue depth.

| Concurrent VUs | Requests | Throughput (req/s) | p50 (ms) | p95 (ms) | Max (ms) | Error rate |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 3 | 322.05 | 343.5 | 355.87 | 0 % |
| 2 | 20 | 3.1 | 648.01 | 672.6 | 685.76 | 0 % |
| 4 | 20 | 3 | 1306.45 | 1341.8 | 1357.41 | 0 % |
