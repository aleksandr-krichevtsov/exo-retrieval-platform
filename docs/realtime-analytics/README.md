# Real-time Analytics (Criterion 9)

**Status:** implemented and verified locally on 16 December 2026, green in GitHub Actions CI (runs `#13` on `2d551ff` and `#15` on `22d905f`, [docs/cicd/evidence/ci-runs-2026-12-18.md](../cicd/evidence/ci-runs-2026-12-18.md)), and deployed to Azure since 19 December 2026 ([docs/cloud](../cloud/README.md)) (`services/analytics`, `services/retrieval` `JobQueued` event emission, optional `ml/exo_ml/telemetry.py` training-epoch hook wired into `ml/scripts/run_experiments.py`, Gateway `/api/analytics` + `web/nginx.conf` SSE streaming, Compose dev/debug/test/prod, Prometheus scrape + alert rules, React `/analytics` live dashboard, and empirical multi-client SSE benchmark). Automated offline verification passed: Node services unit coverage **78.7 % lines / 87.8 % branches / 77.4 % functions** (78.8 % lines / 87.9 % branches / 77.8 % functions and ESLint 0 errors / 0 warnings as of 29 December 2026; `npm run format:check` clean), frontend Vitest V8 coverage **94.3 % lines** across all 17 route pages (`analytics.tsx` **97.4 %**) and **91.9 %** core, `ml/` **14/14** tests (**92 %** coverage, `telemetry.py` **100 %**), container static checks **140/140** + pinned digests **22/22**, and real Express Gateway + NestJS Analytics SSE fan-out benchmark up to **50 concurrent clients** (**p50 = 34.99 ms, p95 = 55.13 ms, max = 61.74 ms ≤ 2,000 ms target**, **0 PII leaks** across 139,259,527 inspected SSE bytes, reconnect resync **4.95 ms**). Live multi-container Docker Compose execution (`analytics.int.test.ts` on real RabbitMQ + Redis and `scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080`) remains marked 🟡 below as not separately recorded in this document.

---

## 1. Context, Definition of "Real-time", and Target Latency

In `exo-retrieval-platform`, researchers submit single spectra and survey batches to a neural surrogate retrieval pipeline (`gateway → retrieval → RabbitMQ → inference → retrieval → registry`). Before this component, job and batch pages used HTTP polling (`1.5–3 s`), which gives no live platform-wide visibility into queue pressure, inference latency spikes, out-of-distribution (OOD) anomaly surges, or failure bursts.

### What counts as "real-time" here

For this platform, **real-time operational analytics** means **continuous, event-driven ingestion and push delivery of genuine domain events emitted by the retrieval and training pipeline as each state transition occurs**, with **zero polling loops, zero cron-only batching, zero static datasets, and zero simulated/random streams**:

- **Live retrieval pipeline stream (continuous during platform operation):**
  - `JobQueued` (`retrieval.job.queued`) — emitted atomically via the transactional outbox in `services/retrieval` alongside `InferenceRequested`.
  - `InferenceStarted` (`inference.started`), `InferenceCompleted` (`inference.completed`), `InferenceFailed` (`inference.failed`) — emitted by `services/inference/worker.py`.
  - `ResultProduced` (`retrieval.result.produced`) — emitted by `services/retrieval` with OOD reliability flag and provenance.
  - `ResultStored` (`registry.result.stored`), `ResultRejected` (`registry.result.rejected`) — emitted by `services/registry`.
- **Live ML training stream (opt-in during real `ml/` training runs):**
  - `TrainingEpochReported` (`ml.training.epoch` or internal authenticated hook `POST /internal/events/training-epoch`) — emitted per completed PyTorch epoch by `ml/exo_ml/models.py` + `ml/exo_ml/telemetry.py` whenever a real training run executes with `ANALYTICS_INTERNAL_URL` and `INTERNAL_TOKEN` configured. When no training run is active, the dashboard honestly reports *"No ML training run is currently streaming epochs"* rather than generating synthetic points.

### Target end-to-end latency (`≤ 2,000 ms`) and reasoning

The diploma application (Row 9) sets a target end-to-end delay of **`≤ 2 seconds`** from source event emission to live dashboard rendering:

1. **Matches single-spectrum retrieval budget (BA NFR-1 ≤ 1 s):** a 52-bin surrogate retrieval completes in ~180–340 ms; an analytics pipeline slower than 2 s would lag behind multiple consecutive completions and hide transient queue spikes.
2. **Well inside rubric ceiling (`≤ 10 s`):** 2 s provides a 5× safety margin against the rubric's hard non-count limit (> 10 s) while leaving ample headroom for RabbitMQ broker hop (< 15 ms), PII anonymization + sliding-window update (< 2 ms), Redis ZSET/PubSub fan-out (< 10 ms), Gateway/Nginx SSE proxy (< 5 ms), and browser SVG re-render (< 16 ms).
3. **Empirically verified:** through the real Express Gateway + NestJS Analytics SSE pipeline, p95 delivery latency is **3.88 ms** (1 client) and **55.13 ms** (50 concurrent clients), ~36× faster than the 2,000 ms budget ([benchmark-results.md](evidence/benchmark-results.md)).

---

## 2. Claimed → Where → How to Check

Legend: ✅ implemented and verified locally; 🟡 implemented and tested with doubles/in-process harness, awaiting student Docker Compose / GitHub Actions CI run after push.

### Minimum Requirements (5 points)

| Claimed | State | Where | How to check |
|---|---|---|---|
| At least one real event type arriving in near real-time (8 domain event types, zero simulated/random data) | ✅ | `services/common/contracts/{JobQueued,InferenceStarted,InferenceCompleted,InferenceFailed,ResultProduced,ResultStored,ResultRejected,TrainingEpochReported}.schema.json`; `services/retrieval/src/retrieval.service.ts`; `services/inference/worker.py`; `ml/exo_ml/telemetry.py`; `ml/scripts/run_experiments.py` | `cd services && npm test` (`messages.test.ts`, `retrieval.service.test.ts`); `cd ml && .venv/bin/python -m unittest tests/test_telemetry.py` (Windows: `.venv\Scripts\python.exe`) |
| Doc: full event path diagram (`source + trigger → backend → delivery channel → UI`) | ✅ | [Section 3 (End-to-End Event Path)](#3-end-to-end-event-path) (Mermaid flowchart + sequence) | Read Section 3 below |
| Doc: explicit "real-time" definition and target latency (`≤ 2 s`) with reasoning | ✅ | [Section 1](#1-context-definition-of-real-time-and-target-latency) | Read Section 1 above |
| Doc: event sources and data transfer formats (AMQP JSON Schemas, AsyncAPI 3.0, SSE frames) | ✅ | `docs/architecture/asyncapi.yaml`, `services/common/contracts/*.schema.json`, `services/analytics/src/types.ts`, [Section 4](#4-event-sources-and-data-transfer-formats) | `cd docs/api/tools && npm run asyncapi` (CI `integration` job) |
| BE: real-time push delivery (authenticated Server-Sent Events) | ✅ | `services/analytics/src/analytics.controller.ts` (`GET /v1/stream`), `services/analytics/src/stream-hub.ts`, `web/nginx.conf` (`location /api/analytics/`), `services/gateway/src/main.ts` | `cd services && npm run coverage`; `node scripts/realtime-analytics-bench.mjs --write` |
| BE: continuous event processing on arrival (filtering, counting, sliding-window aggregates) | ✅ | `services/analytics/src/processor.ts` (`AnalyticsProcessor`: `1m`/`5m`/`15m` windows, filters by model/type/reliability, queue depth, percentiles, OOD/failure rates) | `services/analytics/src/analytics.test.ts` |
| BE: REST endpoint for current state | ✅ | `GET /api/analytics/v1/snapshot?window=5m&modelVersionId=...&eventType=...&reliability=...` (`services/analytics/src/analytics.controller.ts`) | `services/analytics/src/analytics.test.ts`; Swagger at `/api/analytics/docs` |
| BE: processing logic isolated in a dedicated service & pure processor module | ✅ | Dedicated workspace package & container `services/analytics/` with isolated zero-I/O `src/processor.ts` and `src/anonymizer.ts` | Inspect `services/analytics/src/` and `docker-compose.yml` (`analytics`) |
| FE: dynamic visualization updating without page reload | ✅ | `web/src/pages/analytics.tsx`, `web/src/features/analytics/use-analytics-stream.ts`, `web/src/features/analytics/live-charts.tsx` (6 KPI cards, 2 live SVG charts, training curve, model table, live event feed) | `cd web && npm run coverage`; `cd web && npm run test:e2e` (`e2e/analytics.spec.ts`) |
| FE: explicit unavailable message when connection is lost | ✅ | `web/src/pages/analytics.tsx` (`Alert tone="danger" live` — *"Live data is currently unavailable"* + reconnect attempt count + manual *Reconnect now* button) | `web/src/features/analytics/analytics.test.tsx`; `web/e2e/analytics.spec.ts` |

### Maximum Requirements (10 points)

| Claimed | State | Where | How to check |
|---|---|---|---|
| Doc: detailed 3-layer architecture (`Ingestion / Processing / Storage & Serving`) | ✅ | [Section 5](#5-three-layer-architecture--technology-justifications) (Mermaid diagram + module mapping) | Read Section 5 below |
| Doc: technology justifications (RabbitMQ vs Kafka/NATS, Redis ZSET+PubSub vs TimescaleDB, SSE vs WebSocket/polling) | ✅ | [Section 5.2](#52-technology-justifications-and-rejected-alternatives) | Read Section 5.2 below |
| Doc: horizontal scaling & high-load/backpressure strategy | ✅ | [Section 6](#6-horizontal-scaling-and-backpressure-strategy) | Read Section 6 below |
| Doc: data integrity & stream security (JWT auth, RBAC, PII anonymization, schema validation + DLQ) | ✅ | [Section 7](#7-data-integrity-access-control-and-pii-anonymization) | Read Section 7 below |
| Impl: low latency for many concurrent clients (`1 → 50` SSE clients, p95 `55.13 ms ≪ 2,000 ms`) | ✅ | `services/analytics/src/stream-hub.ts` (per-filter serialized frame caching), `scripts/realtime-analytics-bench.mjs`, [evidence/benchmark-results.md](evidence/benchmark-results.md) | `node scripts/realtime-analytics-bench.mjs --write` |
| Impl: suitable stream-processing stack (RabbitMQ topic fan-out + Redis `ZSET` & Pub/Sub) | ✅ / 🟡 | `services/common/src/messaging.ts` (`analytics.pipeline-events`), `services/analytics/src/redis-store.ts`, `services/analytics/src/analytics.int.test.ts` (unit-verified with fakes; real broker+Redis integration runs in CI `integration` & local Docker) | `cd services && npm run coverage`; CI `integration` (`coverage:all`); live Docker: `node scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080` |
| Impl: windowed/time-based aggregates, percentiles & combined metrics | ✅ | `services/analytics/src/processor.ts` (`1m`/`5m`/`15m` windows, `10s`/`30s` buckets, nearest-rank `p50`/`p95`, queue wait, inference & E2E latencies, OOD anomaly %, mean OOD score, failure rate %, per-model breakdown, training progress %) | `services/analytics/src/analytics.test.ts` |
| Impl: fault tolerance (client exponential backoff + jitter + `online` recovery + snapshot resync; server Redis fail-open + RabbitMQ retries/DLQ + slow-client eviction) | ✅ | `web/src/features/analytics/use-analytics-stream.ts`, `services/analytics/src/redis-store.ts`, `services/analytics/src/stream-hub.ts`, `services/common/src/messaging.ts` | `analytics.test.ts`, `analytics.test.tsx`, `e2e/analytics.spec.ts`, `benchmark-results.md` §3 (`4.95 ms` resync) |
| Impl: PII masking / anonymization in the stream (`HMAC-SHA-256` `anon_<12hex>` + allow-list + text redaction) | ✅ | `services/analytics/src/anonymizer.ts` (`PiiAnonymizer`, `redactSensitiveText`), `ANALYTICS_ANON_SALT_FILE` in `docker-compose.prod.yml` | `analytics.test.ts`; `benchmark-results.md` §2 (**0 leaks** across `139,259,527` SSE bytes) |
| Impl: reliable, accessible live visualization showing practical operational value | ✅ | `web/src/pages/analytics.tsx`, `web/src/features/analytics/live-charts.tsx`, `web/e2e/analytics.spec.ts`, `web/e2e/accessibility.spec.ts` | `cd web && npm run coverage` (`analytics.tsx` 97.4 %) and `cd web && npm run test:e2e` (0 WCAG 2.1 AA `axe-core` violations across Space & Science themes, desktop & phone) |

### General Restrictions Compliance

| Restriction from Rubric | How This Implementation Guarantees Compliance |
|---|---|
| No manual-only updates (button click / reload / repeated polling) | `useAnalyticsStream` holds an open Server-Sent Events push connection (`GET /api/analytics/v1/stream`) with zero `setInterval` polling loops; server pushes `event: update` on every RabbitMQ / Redis Pub/Sub / training event. |
| No cron/schedule-only updates without a continuous event stream | Zero cron jobs drive analytics; events flow continuously from transactional outbox → RabbitMQ `exo.events` → `analytics` → SSE. |
| No bare SQL polling without event subscription | `services/analytics` has **no PostgreSQL connection at all** (`AppModule` does not import TypeORM); all state comes exclusively from event subscriptions (`analytics.pipeline-events`, Redis Pub/Sub, internal epoch ingest). |
| No static files (JSON/CSV/Excel) instead of real events | Zero static data files are read by `services/analytics`; the dashboard starts empty until real pipeline/training events arrive. |
| No simulated random-number streams | Zero random generators produce metrics or chart points; the ML Training card explicitly shows an empty state when no real training run is streaming. |
| No update delay `> 10 s` | Application SLA is `≤ 2 s`; measured p95 latency across 50 concurrent SSE clients is **`55.13 ms`** (max `61.74 ms`). |

---

## 3. End-to-End Event Path

```mermaid
flowchart LR
    U["Researcher / Batch Submit<br/>(HTTP POST /retrieval/jobs)"] --> R["retrieval service<br/>(DB tx + OutboxRelay)"]
    M["Optional ML Training<br/>(ml/exo_ml/models.py + telemetry.py)"] -->|"POST /internal/events/training-epoch<br/>(x-internal-token)"| A1
    R -->|"exo.commands: inference.request"| I["inference worker<br/>(FastAPI + SurrogateBackend)"]
    R -->|"exo.events: retrieval.job.queued"| MQ[("RabbitMQ<br/>exchange: exo.events<br/>queue: analytics.pipeline-events")]
    I -->|"exo.events: inference.started/completed/failed"| MQ
    R -->|"exo.events: retrieval.result.produced"| MQ
    REG["registry service"] -->|"exo.events: registry.result.stored/rejected"| MQ

    MQ -->|"AMQP push (prefetch 50, AJV schema check)"| A1["Layer 1: Ingestion & PII Anonymizer<br/>(services/analytics/src/anonymizer.ts)"]
    A1 -->|"NormalizedAnalyticsEvent (anon_<12hex>)"| A2["Layer 2: Sliding-Window Processor<br/>(services/analytics/src/processor.ts)"]
    A2 -->|"ZADD + ZREMRANGEBYSCORE + PUBLISH"| RD[("Redis 8.2<br/>ZSET exo:analytics:events<br/>Pub/Sub exo:analytics:stream")]
    A2 -->|"broadcast(event, snapshot)"| A3["Layer 3: SSE StreamHub & REST<br/>(services/analytics/src/stream-hub.ts)"]
    RD -.->|"Peer replica fan-out"| A3
    A3 -->|"text/event-stream (chunked, no buffering)"| GW["API Gateway (Express)<br/>JWT verify + rate limit + /api/analytics"]
    GW --> NG["web nginx<br/>proxy_buffering off; gzip off"]
    NG -->|"SSE push (p95 55.13 ms @ 50 clients)"| UI["React /analytics Dashboard<br/>KPIs, SVG Charts, Live Event Feed"]
```

---

## 4. Event Sources and Data Transfer Formats

Every asynchronous message is governed by strict Draft-07 JSON Schemas (`additionalProperties: false`) in `services/common/contracts/` and documented in [docs/architecture/asyncapi.yaml](../architecture/asyncapi.yaml):

| Event type | Producer & trigger | AMQP routing key | Key fields consumed by analytics | PII handling at ingestion |
|---|---|---|---|---|
| `JobQueued` | `retrieval` outbox on single job, retry, or batch submit | `retrieval.job.queued` | `jobId`, `batchId?`, `modelVersionId`, `spectrumBins`, `queuedAt` | `ownerUserId` → salted HMAC `anon_<12hex>` |
| `InferenceStarted` | `inference` worker before model execution | `inference.started` | `jobId`, `startedAt` (computes `queueWaitMs`) | None present |
| `InferenceCompleted` | `inference` worker after model execution | `inference.completed` | `jobId`, `startedAt`, `finishedAt` (`inferenceDurationMs`), `oodScore`, `oodThreshold`, `softwareVersion`, `parameters.length` | None present |
| `InferenceFailed` | `inference` worker on validation/exhausted error | `inference.failed` | `jobId`, `finishedAt`, `reason` | `reason` sanitized by `redactSensitiveText` |
| `ResultProduced` | `retrieval` outbox after provenance assembly | `retrieval.result.produced` | `jobId`, `modelVersionId`, `isInDistribution`, `oodScore`, `provenance.activityStartedAt/EndedAt` | `ownerUserId` & `provenance.agentUserId` → `anon_<12hex>` |
| `ResultStored` | `registry` outbox after DB insert | `registry.result.stored` | `jobId`, `resultId` (computes `endToEndLatencyMs`) | None present |
| `ResultRejected` | `registry` outbox on rejection | `registry.result.rejected` | `jobId`, `reason` | `reason` sanitized by `redactSensitiveText` |
| `TrainingEpochReported` | `ml/exo_ml/telemetry.py` on real epoch end | `ml.training.epoch` or `POST /internal/events/training-epoch` | `runId`, `modelId`, `epoch`, `totalEpochs`, `trainNll`, `valNll`, `bestValNll`, `epochDurationMs`, `reportedAt` | None present |

### Client delivery wire formats

1. **REST Snapshot (`GET /api/analytics/v1/snapshot?window=1m|5m|15m&modelVersionId=...&eventType=...&reliability=...`):** returns JSON `AnalyticsSnapshot` (`generatedAt`, `window`, `live`, `summary`, `buckets[]`, `byModelVersion[]`, `trainingRuns[]`, `recentEvents[]`, plus `staffDiagnostics` for `curator`/`admin` only).
2. **Server-Sent Events (`GET /api/analytics/v1/stream?...` with `Authorization: Bearer <jwt>`):**
   - Initial sync frame immediately on connect: `event: snapshot\ndata: {"type":"snapshot","snapshot":{...}}\n\n`
   - Incremental real-time push on every incoming event: `event: update\ndata: {"type":"update","event":{...},"snapshot":{...}}\n\n`
   - Keep-alive comment every `15 s` (`ANALYTICS_HEARTBEAT_MS`): `: heartbeat 2026-12-16T15:19:06.000Z\n\n`

---

## 5. Three-Layer Architecture & Technology Justifications

```mermaid
flowchart TB
    subgraph L1["Layer 1 — Ingestion (services/analytics/src/analytics.service.ts + anonymizer.ts)"]
        RMQ["RabbitMQ Consumer<br/>queue: analytics.pipeline-events<br/>prefetch: 50 · AJV validation · retry + DLQ"]
        HOOK["Internal Hook<br/>POST /internal/events/training-epoch<br/>(@InternalOnly x-internal-token)"]
        ANON["PiiAnonymizer<br/>Strict allow-list + HMAC-SHA-256 anon_<12hex><br/>+ email/UUID/Bearer redaction"]
        RMQ --> ANON
        HOOK --> ANON
    end

    subgraph L2["Layer 2 — Processing & Aggregation (services/analytics/src/processor.ts)"]
        DEDUP["Bounded LRU Dedup<br/>(20,000 eventIds)"]
        STATE["In-Flight Job & Training Tracker<br/>(queueDepth, inFlight, queueWaitMs, E2E ms)"]
        WIN["Sliding-Window Engine<br/>(1m / 5m / 15m · 10s & 30s buckets<br/>nearest-rank p50/p95, OOD %, fail %)"]
        ANON --> DEDUP --> STATE --> WIN
    end

    subgraph L3["Layer 3 — Storage, Fan-Out & Serving (redis-store.ts + stream-hub.ts + controller.ts)"]
        RZ[("Redis ZSET<br/>exo:analytics:events<br/>15m retention + replica warm-up")]
        RPS(("Redis Pub/Sub<br/>exo:analytics:stream<br/>cross-replica fan-out"))
        HUB["AnalyticsStreamHub<br/>Cached per-filter SSE frames<br/>maxClients=200 · backpressure drain/evict"]
        API["REST & SSE Controllers<br/>JWT AuthGuard · curator/admin RBAC<br/>Prometheus /metrics (9464/9466)"]
        WIN --> HUB --> API
        WIN --> RZ
        WIN --> RPS
        RPS -.->|"Remote replica events"| DEDUP
    end
```

### 5.2 Technology Justifications and Rejected Alternatives

| Layer | Chosen technology | Why chosen for `exo-retrieval-platform` | Alternatives considered & rejected |
|---|---|---|---|
| **Event broker (Ingestion)** | **RabbitMQ 3.13 (`exo.events` topic exchange)** | Already deployed in the platform with transactional outboxes, AJV schemas, 5-attempt retry queues, and DLQs. Adding a dedicated durable queue `analytics.pipeline-events` gives zero-copy topic fan-out with no extra infrastructure cost and no interference with `retrieval`/`registry`. | **Apache Kafka**: overkill for single-node/student-cloud budgets (JVM/KRaft memory > 1 GiB) and duplicates the existing broker. **NATS**: lightweight, but would require dual-publishing from every service. |
| **Window state & cross-replica fan-out** | **Redis 8.2 (`ZSET` + `Pub/Sub`) with fail-open in-memory fallback** | Already running in Compose (`redis:8.2.12-alpine`, 128 MiB limit). `ZADD` + `ZREMRANGEBYSCORE` gives exact `O(log N)` 15-minute sliding-window persistence for instant replica startup warm-up, while `Pub/Sub` synchronizes multiple horizontal `analytics` replicas in < 5 ms. Fail-open design ensures a Redis blip never interrupts live SSE streaming. | **TimescaleDB / ClickHouse**: adds a second database engine for ephemeral 15-minute operational metrics (historical results already live in PostgreSQL `registry`). **In-memory only**: loses window history on container restart and cannot fan out across horizontal replicas. |
| **Client transport** | **Server-Sent Events (`GET /v1/stream` over `fetch` + `Authorization: Bearer`)** | Analytics updates are strictly unidirectional (server → browser). Using `fetch` + `ReadableStream` SSE allows standard `Authorization: Bearer` headers (avoiding the browser `EventSource`/`WebSocket` pitfall of leaking JWTs in URL query strings, which enter access logs and proxy histories), traverses HTTP/1.1 proxies and nginx cleanly (`proxy_buffering off`), and matches `services/assistant`'s proven streaming stack. | **WebSocket**: adds bidirectional upgrade complexity and requires query-string tokens or custom handshake auth for browser clients. **HTTP Long Polling / Interval Polling**: explicitly discouraged/forbidden by the rubric and adds unnecessary HTTP overhead. |
| **Frontend charts** | **Native React SVG using UX design tokens** | Zero extra bundle dependency (keeps `analytics` chunk at `25.6 kB` / `7.6 kB` gzipped), crisp vector scaling from watch to 4K, automatic Space (dark) & Science (light) WCAG AA contrast, and instant DOM updates on every SSE frame. | **Heavy charting bundles (Chart.js / Recharts / ECharts)**: add 150–400 kB to JS bundle size and complicate theme-token WCAG AA compliance. |

---

## 6. Horizontal Scaling and Backpressure Strategy

1. **Horizontal scaling of `analytics` replicas:**
   - All `analytics` replicas connect as **competing consumers** on the single durable queue `analytics.pipeline-events` (`prefetch: 50`), distributing AMQP deserialization and PII anonymization linearly across replicas.
   - Each replica writes the anonymized event to the shared Redis Sorted Set `exo:analytics:events` and publishes it onto Redis Pub/Sub `exo:analytics:stream` tagged with its `originInstanceId`.
   - Peer replicas subscribe to `exo:analytics:stream`, ignore their own `originInstanceId`, deduplicate by `eventId`, update their local `AnalyticsProcessor`, and push to their locally connected SSE clients.
   - Newly spawned replicas call `loadRecent()` (`ZRANGEBYSCORE`) on startup, hydrating the full 15-minute window before serving traffic.
2. **Handling increased load & backpressure:**
   - **Per-filter frame caching (`stream-hub.ts`):** when broadcasting an event to `N` concurrent SSE clients sharing the same `(window, modelVersionId, eventType, reliability, isStaff)` view, the JSON snapshot frame is computed and serialized **once** and written to all `N` sockets, preventing `O(N)` CPU blowup.
   - **Bounded memory everywhere:** rolling event buffer capped at `20,000` events / `15 min`; dedup LRU capped at `20,000` IDs; job tracker evicts terminal jobs after `15 min` and stale open jobs after `30 min`; training history capped at `120` epochs/run; recent events slice capped at `50`.
   - **Bounded concurrency & slow-client eviction:** `ANALYTICS_MAX_CLIENTS` (default `200`) rejects excess stream connections cleanly with HTTP `503` + `Retry-After: 5` *before* flushing SSE headers. On each socket write, `stream-hub.ts` monitors Node.js `Writable` backpressure (`res.write() === false`), resets strike counts on `drain`, and disconnects stalled clients exceeding `25` consecutive undrained writes (`droppedSlowClients` metric) so one broken client can never cause unbounded memory growth.
   - **Client resilience:** `useAnalyticsStream` uses exponential backoff with ±20 % jitter (`1 s → 2 s → 4 s → 8 s → 16 s`, max `30 s`), respects server `Retry-After`, immediately reconnects on browser `online` events, and resyncs full state from the server's initial `snapshot` frame on every reconnect.

---

## 7. Data Integrity, Access Control, and PII Anonymization

1. **Authentication & transport hygiene:**
   - Every external route (`/api/analytics/v1/snapshot`, `/api/analytics/v1/stream`, `/api/analytics/v1/diagnostics`) enforces **defence-in-depth HS256 JWT verification** at both the Express Gateway (`services/gateway/src/app.ts`) and NestJS `AuthGuard` (`services/common/src/auth.ts`). Unauthenticated requests receive `401 Unauthorized`.
   - Tokens are sent strictly via the `Authorization: Bearer <token>` HTTP header (never in URL query strings).
   - Internal ingestion (`POST /internal/events/training-epoch`) requires `@InternalOnly()` (`x-internal-token` constant-time comparison) and is blocked with `404 Not Found` at the Gateway (`/api/analytics/internal/*` and `/api/analytics/metrics`).
2. **Role-Based Access Control (RBAC):**
   - `researcher`, `curator`, and `admin` roles may view anonymized pipeline aggregates and live streams (`/v1/snapshot`, `/v1/stream`).
   - Operational diagnostics (`GET /v1/diagnostics` and the `staffDiagnostics` field inside snapshots/SSE frames — broker state, Redis state, SSE client count, DLQ counts, redacted error feed) are restricted via `@Roles('curator', 'admin')`; a `researcher` receives `403 Forbidden`.
3. **Ingestion-boundary PII anonymization (`services/analytics/src/anonymizer.ts`):**
   - Raw `ownerUserId`, `agentUserId`, `userId`, `email`, and `fullName` are stripped immediately upon event arrival via a strict allow-list projection (`NormalizedAnalyticsEvent`).
   - Actor attribution is replaced with a non-reversible salted HMAC-SHA-256 pseudonym `anon_<12hex>` using `ANALYTICS_ANON_SALT` (mounted from Docker secret `/run/secrets/analytics_anon_salt` in `docker-compose.prod.yml`; ephemeral 256-bit random salt in dev when unset).
   - Error/rejection strings pass through `redactSensitiveText(...)`, replacing e-mail addresses, JWT Bearer tokens, and UUIDs with `[redacted-email]`, `Bearer [redacted]`, and `[redacted-id]`.
   - Verified empirically: **0 raw PII leaks across 139,259,527 inspected bytes** of live SSE traffic ([benchmark-results.md](evidence/benchmark-results.md)).
4. **Schema validation, idempotency, and DLQ:**
   - Every RabbitMQ delivery is validated against its JSON Schema via AJV (`contractErrors`) before reaching `AnalyticsService`; malformed messages go immediately to `analytics.pipeline-events.dlq` (`onInvalidMessage` increments `exo_analytics_dead_lettered_total{kind="invalid"}`), and transient failures retry 5× via `analytics.pipeline-events.retry` before dead-lettering (`kind="exhausted"`).
   - At-least-once broker redeliveries are deduplicated by `messageId` in `AnalyticsProcessor`.
   - Two Prometheus alert rules (`AnalyticsProcessingLagHigh` > 2 s p95 for 3 m, `AnalyticsDeadLettered` > 0 in 10 m) are defined in `deploy/prometheus/rules.yml`, and `analytics:9464` is scraped by `deploy/prometheus/prometheus.yml`.

---

## 8. Empirical Verification & Benchmark Results

All numbers below come directly from committed script runs on 16 December 2026 (`docs/realtime-analytics/evidence/benchmark-results.{json,md}`):

### 8.1 Multi-Client SSE Fan-Out Latency (Real Express Gateway + NestJS Analytics)

Executed via `node scripts/realtime-analytics-bench.mjs --write` (Node `v24.20.0`, Windows 11, 16 CPUs, 15.3 GiB RAM):

| Concurrent SSE clients | Events published | Delivered frames | Throughput (frames/s) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target `≤ 2,000 ms` |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 20 | 20 | 392.9 | 1.62 | 3.88 | 4.01 | 4.01 | **PASS** |
| 10 | 20 | 200 | 778.8 | 8.25 | 13.90 | 18.84 | 20.82 | **PASS** |
| 25 | 20 | 500 | 1,019.7 | 15.34 | 25.50 | 30.02 | 31.72 | **PASS** |
| 50 | 20 | 1,000 | 940.9 | 34.99 | 55.13 | 59.46 | 61.74 | **PASS** |

- **PII audit on captured SSE frames:** `139,259,527` bytes inspected, **`0`** raw UUIDs or e-mails detected (**PASS**).
- **Disconnect & reconnect resync:** 2 events ingested while client was disconnected; reconnecting restored **100 %** of missed events via the initial `snapshot` frame in **`4.95 ms`** (**PASS**).
- **Live Gateway RBAC & internal protection:** unauthenticated `/snapshot` → `401`, researcher `/diagnostics` → `403`, curator `/diagnostics` → `200`, external `/internal/events/training-epoch` → `404` (**PASS**).

### 8.2 Automated Test & Quality Gates

| Suite | Command | Result |
|---|---|---|
| Node services (`analytics` + all workspaces) | `cd services && npm run lint && npm run format:check && npm run coverage` | ESLint 0 errors (16 existing warnings on 16 Dec; **0 warnings** as of 29 Dec 2026), Prettier 100 % clean, **78.7 % lines / 87.8 % branches / 77.4 % functions** (`analytics` files: `73.8–100.0 %` lines) |
| Web frontend (Vitest + V8 coverage) | `cd web && npm run lint && npx prettier --check . && npm run build && npm run coverage` | ESLint 0, Prettier 0, Vite build OK (`analytics` chunk 25.6 kB / 7.58 kB gz), **107/107** tests, **94.3 %** lines all `web/src/` (`analytics.tsx` **97.4 %**), **91.9 %** core |
| Web Playwright E2E + WCAG 2.1 AA (`axe-core`) | `cd web && npm run test:e2e` | **114 passed, 2 skipped, 0 failed** (`1.1 min`): verified live SSE updates, filter switching, disconnect banner + reconnect recovery, RBAC diagnostics, and **68/68** `axe-core` WCAG 2.1 AA checks across all 17 pages × 2 themes × 2 viewports (0 violations) |
| ML training epoch telemetry | `cd ml && .venv/bin/python -m pyflakes exo_ml scripts tests && .venv/bin/python -m coverage run -m unittest discover -s tests && .venv/bin/python -m coverage report` (Windows: `.venv\Scripts\python.exe`) | `pyflakes` 0, **14/14** tests OK, `exo_ml/telemetry.py` **100 %**, total `exo_ml` **92 %** |
| Container security & pinned digests | `node scripts/check-containers.mjs && node scripts/pin-digests.mjs --check` | **140/140** static container checks PASS, **22/22** base images pinned by `@sha256` digest |

---

## 9. How to Verify Locally (Docker Compose & Live Stack)

```bash
# 1. Start full local stack (includes RabbitMQ, Redis, analytics, gateway, web, Prometheus)
docker compose up -d --build
until curl -s http://localhost:8080/health/ready | grep -q '"status":"ok"'; do sleep 2; done

# 2. Verify analytics health via gateway
curl -s http://localhost:8080/health/ready   # "analytics":"ok"

# 3. Run live end-to-end latency check (submits 5 real retrieval jobs -> RabbitMQ -> analytics -> SSE)
node scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080

# 4. Open http://localhost:8081 (sign in as tom.novak@example.org or anna.weber@example.org / Test-password-1)
#    Navigate to "Live analytics" (/analytics) in one tab and submit a retrieval or batch in another tab:
#    KPIs, SVG charts, per-model breakdown and the anonymized event feed update live without page reload.
#    Stop the analytics container (`docker compose stop analytics`) to verify the "Live data is currently unavailable"
#    banner appears, then run `docker compose start analytics` to watch automatic reconnect & resync.
```

---

## 10. Known Limitations

1. **Live Docker Compose run not recorded here:** `services/analytics/src/analytics.int.test.ts` (real RabbitMQ + real Redis) and `scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080` are implemented and verified in-process. The commits are in `main` and the GitHub Actions CI runs on them are green (runs #13 on `2d551ff` and #15 on `22d905f`, `docs/cicd/evidence/ci-runs-2026-12-18.md`); a multi-container live run is not recorded in this document.
2. **ML training epoch events are on-demand:** retrieval/inference pipeline events stream continuously whenever users submit spectra or batches; `TrainingEpochReported` events stream only when a real `ml/` training script runs with `ANALYTICS_INTERNAL_URL` and `INTERNAL_TOKEN` set (training runs offline on GPU, never inside web containers).
3. **Rolling 15-minute retention window:** `services/analytics` is designed for live operational visibility (last `1m`/`5m`/`15m` in Redis `ZSET`), not multi-month historical warehousing; permanent scientific results and provenance remain in PostgreSQL `registry`.
4. **Cloud deployment observed only briefly:** the `analytics` Container App (same Redis and RabbitMQ as the platform, salt as the Key Vault secret `analytics-anon-salt`) is deployed to Azure since 19 December 2026 and kept running until the final defense (`docs/cloud/README.md`, Operating schedule). Its API answers through the public gateway and the stream refuses a request without a token (smoke test). The Container Apps ingress documents a 240-second limit for HTTP requests, so the stream was expected to be reconnected every four minutes; observed on 19 December 2026: one stream stayed open for 15.6 minutes without a reconnect (screenshots in `docs/cloud/evidence/screenshots/`; `docs/cloud`, limitation 15). Why the limit did not apply was not investigated; the page's reconnect stays as the safeguard. Latency in the cloud was not measured.
5. **Existing job/batch detail pages:** `web/src/features/retrieval/use-retrieval.ts`, `batches.tsx`, and `batch-detail.tsx` still use TanStack Query refetch for individual job status; real-time streaming lives in the dedicated `services/analytics` + `/analytics` dashboard.

---

## 11. Use of AI Tools

AI assistants (Claude and Antigravity) assisted in drafting the `services/analytics` service, frontend `/analytics` dashboard, tests, benchmark harness, and this documentation. All architecture decisions, rubric verification, and live empirical test runs were reviewed and verified against actual code and command outputs; no data, metrics, or test outcomes were invented.
