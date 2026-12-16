# Real-time Analytics Benchmark Evidence

- **Generated (UTC):** `2026-12-16T15:46:56.956Z`
- **Mode:** `in-process-gateway-and-analytics-service`
- **Host:** Node `v24.20.0`, `win32 10.0.26300`, `16` CPUs, `15.3 GiB` RAM
- **Application Target End-to-End Latency:** `<= 2000 ms`
- **Overall Verdict:** **PASS**

## 1. Multi-Client SSE Fan-Out Latency (through real Express Gateway + NestJS Analytics)

| Concurrent SSE clients | Events published | Delivered frames | Throughput (frames/s) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target `<= 2,000 ms` |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 20 | 20 | 392.9 | 1.62 | 3.88 | 4.01 | 4.01 | PASS |
| 10 | 20 | 200 | 778.8 | 8.25 | 13.9 | 18.84 | 20.82 | PASS |
| 25 | 20 | 500 | 1019.7 | 15.34 | 25.5 | 30.02 | 31.72 | PASS |
| 50 | 20 | 1000 | 940.9 | 34.99 | 55.13 | 59.46 | 61.74 | PASS |

## 2. PII Anonymization Audit on Captured SSE Traffic

- **SSE payload bytes inspected:** `139,259,527`
- **Raw user UUIDs / e-mails detected:** `0`
- **Status:** **PASS**

## 3. Disconnect & Reconnect Resync Recovery

- **Events ingested while client offline:** `2`
- **All missed events restored in resynced snapshot:** `true`
- **Reconnect + full snapshot resync time:** `4.95 ms`

## 4. Live Gateway Security & RBAC Verification

- Unauthenticated `GET /api/analytics/v1/snapshot`: HTTP `401` (expected `401`)
- Researcher `GET /api/analytics/v1/diagnostics`: HTTP `403` (expected `403`)
- Curator `GET /api/analytics/v1/diagnostics`: HTTP `200` (expected `200`)
- Gateway blocked `POST /api/analytics/internal/events/training-epoch`: HTTP `404` (expected `404`)

