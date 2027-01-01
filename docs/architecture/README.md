# Criterion: Microservices

Architecture Decision Record of the platform's service architecture. Contracts: HTTP in
[docs/api](../api/README.md), messages in [asyncapi.yaml](asyncapi.yaml).

## Status

- **Status:** Accepted
- **Date:** 2026-12-03 (first version 15 November 2026; changes after the Stage 2 submission are listed in
  [Changes after the Stage 2 submission](#changes-after-the-stage-2-submission))
- **State:** four business services, the API gateway and the inference worker run in Docker Compose with RabbitMQ,
  PostgreSQL and the observability tools (Jaeger, Prometheus, Loki, Grafana). The inference worker runs the trained
  surrogate (`MODEL_BACKEND=surrogate`, [docs/ml](../ml/README.md)) or, for the 8-bin test data, the stub (default).

![Services and their communication](architecture.png)

## Context

The platform turns transit spectra into atmospheric parameters with a neural surrogate model, keeps every result with
its provenance and lets curators export shared results (business analysis, BA). Its parts differ in data, users
and load:

| Bounded context | Service | Owns | Main users | Load profile |
|---|---|---|---|---|
| Identity | `identity` | accounts, roles, sign-in log, password-reset tokens | everybody | many small requests |
| Catalog | `catalog` | datasets, licences and terms, model versions, parameters | administrator writes, all services read | rare writes, frequent reads |
| Retrieval | `retrieval` | uploaded spectra, jobs, batches | researchers | bursts: a batch of 1,000 spectra (K1) |
| Registry | `registry` | results, provenance, sharing, exports | researchers, curators | grows with every result; search and export |
| Inference | `inference` (worker) | no data: runs the model | the retrieval service, through RabbitMQ | CPU-bound, one spectrum at a time (BA K1: one core) |

Forces, each tied to a requirement of the BA:

- **Independent scaling of retrieval (K1, NFR-1).** A survey batch keeps retrieval and inference busy for minutes;
  the registry and sign-in must stay responsive meanwhile.
- **Long work must not block anything.** A model run takes from milliseconds (stub) to seconds, a batch minutes,
  and a future training run hours (topic application: "the duration of training makes a synchronous call
  unacceptable"). Work must survive a restart of any service and of the broker.
- **Different technology for the model.** Inference runs Python (the ML ecosystem); the business services run
  TypeScript. A service boundary is the natural place for the language boundary.
- **The registry is the system of record (BG1, NFR-3).** Shared results are frozen by the database; only the
  registry may write them.
- **The catalog decides the terms (US-1.3, R8).** Licences and export permissions are checked in one place.
- **Traceability.** One result must be traceable from the HTTP request through every service (provenance, K4) —
  for users (provenance record) and for operators (traces, logs, metrics).

## Decision

1. **Five services and a gateway.** `identity`, `catalog`, `retrieval`, `registry` (NestJS, TypeScript) and the
   `inference` worker (Python) behind one API gateway (Express). Each service has its own code in `services/<name>`,
   its own image, its own PostgreSQL schema and database role (no service reads another's tables, enforced by the
   roles; `db/README.md`), and `/health/live` and `/health/ready`.
2. **Synchronous REST for questions that need an answer now:** the gateway routes client requests; retrieval asks
   the catalog whether a model version may be used, the registry asks it for the export terms, retrieval asks the
   registry whether a curator may see a spectrum. Every call has a timeout, retries with exponential backoff for
   idempotent calls, a circuit breaker and a bulkhead.
3. **Asynchronous messages through RabbitMQ for the work itself.** Starting a job writes the job and an
   `InferenceRequested` command in one transaction (**transactional outbox**); the inference worker answers with
   events; retrieval turns the run into a result and announces `ResultProduced`; the registry stores it and announces
   `ResultStored`; retrieval then marks the job succeeded. Commands go through a direct exchange to one queue, events
   through a topic exchange to every subscribed queue (**publish/subscribe**). The steps are coordinated by the
   events themselves (**choreography**); a refused result (`ResultRejected`) fails the job with the reason
   (compensation).
4. **At-least-once delivery with idempotent handlers.** Every consumer records the handled message ID in an
   **inbox** table in the same transaction as its change; the worker derives the IDs of its answers from the command
   ID, so a repeated delivery changes nothing. A failing handler gets the message back after 5 s from a retry queue;
   after the fifth delivery (about 20 s of trying) it goes to a **dead-letter queue** and the job fails with a reason.
   A message that breaks its schema goes to the dead-letter queue at once, and the job it names fails with a reason
   instead of waiting. The Node services check every message against its JSON Schema (Ajv) when publishing and when
   consuming; the Python worker checks its one input message, `InferenceRequested`, rule by rule in
   `services/inference/messages.py` (unit tests keep it in step with the schema), and its answers are checked by the
   Node services that consume them. A job that has been `running` for 15 minutes without an answer fails, so a lost
   message cannot leave it open.
5. **Observability built in:** JSON logs with correlation ID and trace ID, shipped to **Loki**; distributed tracing
   with **OpenTelemetry → Jaeger**, the trace context travelling in HTTP headers and in message headers; **Prometheus**
   metrics from every service (HTTP, messages, outbox, dependency calls, business counters) with alert rules;
   one **Grafana** dashboard over all three.

## Alternatives Considered

| Alternative | Pros | Cons | Why not chosen |
|---|---|---|---|
| Modular monolith | Simplest to build and run | One process: a large batch slows every request; the Python model needs a second process anyway | The forces above (scaling, language, system of record) |
| Services per table (UserService, DatasetService, …) | Very small services | Chatty calls, no real domain boundaries | Anti-pattern; contexts follow the BA domains |
| Separate database server per service | Strongest isolation | Four PostgreSQL servers on one small host | Schemas and roles give the isolation; a schema can move to its own server unchanged |
| Synchronous HTTP to the model, jobs queued inside the retrieval process (version of 15 November) | Few moving parts | Queued jobs lost on a restart; a slow model blocks a service thread; retries only in memory | Replaced on 30 November–4 December by RabbitMQ (expert feedback of Stage 2: "only synchronous REST") |
| Kafka | Replayable log, high throughput | Heavy for a few messages per second; no per-message retry or dead-letter queue out of the box | Work queues with retries and dead letters fit job processing better |
| Azure Service Bus / other managed broker | No broker to run | AMQP 1.0 / vendor SDK; nothing to run locally without the cloud | RabbitMQ runs the same locally and in any cloud; a managed RabbitMQ can replace the container |
| Central orchestrator (saga coordinator) | Flow visible in one place | One more service and state machine | Three steps with one compensation are clear as choreography; the flow is documented in AsyncAPI |
| Publishing directly after the database commit (no outbox) | Simpler | A crash between commit and publish loses the message; a rollback after publish sends a false one | The outbox makes the change and the message atomic |

## Consequences

**Positive**

- A job survives a restart of retrieval, of the worker, of the registry and of RabbitMQ: checked automatically by
  `scripts/resilience.mjs` (each part stopped in turn; the job finishes when the part is back).
- The gateway answers `POST /jobs` at once; heavy work never holds an HTTP request.
- One trace in Jaeger follows a retrieval from the gateway through RabbitMQ and the worker to the registry; logs of all
  services are searchable in Grafana by correlation ID or trace ID.
- More workers can be started to process a batch faster without changing any other service.

**Negative**

- More infrastructure: RabbitMQ and four observability containers to run and keep up to date.
- Eventual consistency: between `ResultProduced` and `ResultStored` the job is still `running` for a few
  milliseconds; clients poll the job, so they never see "succeeded" without a result.
- Two places to look when something fails (HTTP and messages) — covered by the trace and the dead-letter queues.

**Neutral**

- The inference contract is now a message (`InferenceRequested`) instead of `POST /infer`; the worker still serves
  `POST /infer` for manual checks.

## Implementation Details

### Project structure

```
services/
├── common/                 infrastructure only, no business logic
│   ├── contracts/          JSON Schemas of the messages (used by every producer and consumer)
│   └── src/                logger (JSON, Loki), tracing (OpenTelemetry), metrics (Prometheus), HTTP client
│                           (timeout, retries, circuit breaker, bulkhead), messaging (RabbitMQ topology, publish,
│                           consume, retries, dead letters), outbox relay and inbox, Redis cache, errors, auth,
│                           health, bootstrap; testing/ (support of the integration tests)
├── gateway/                API gateway (Express): app.ts (routing, JWT check, rate limit, correlation ID), main.ts
├── identity/ catalog/      NestJS services: controller → service → repository (TypeORM / SQL)
├── retrieval/              + messaging.ts (consumers, outbox relay), messages.ts (message builders)
├── registry/               + messaging.ts (stores ResultProduced, announces ResultStored / ResultRejected)
└── inference/              Python, FastAPI: api.py (HTTP) → service.py → model_backend.py (ModelBackend, stub);
                            worker.py (RabbitMQ consumer thread), messages.py (contract, answers), observability.py, main.py
deploy/                     RabbitMQ plugins, Prometheus scrape config and alert rules, Alertmanager routing, Grafana data sources and dashboard
db/migrations/0010_messaging.sql   outbox and inbox tables of retrieval and registry
docs/architecture/asyncapi.yaml    message contracts (AsyncAPI 3.0)
scripts/e2e.sh, scripts/resilience.mjs   end-to-end and failure checks
```

### Services

| Service | Port in Compose | Public routes (via gateway) | Internal interfaces | Data |
|---|---|---|---|---|
| `gateway` | 8080 (host) | `/api/<service>/...`, `/health/live`, `/health/ready` | metrics 9464 | none |
| `identity` | 3000 | `POST /auth/register`, `POST /auth/login`, `POST /auth/password-reset`, `POST /auth/password-reset/confirm`, `GET /users/me`, `POST /users/me/delete` | metrics 9464; SMTP to the mail server | schema `identity`, role `identity_app` |
| `catalog` | 3000 | `GET /datasets`, `GET /parameters`, `GET /model-versions`, `GET /model-versions/{id}` | used by retrieval and registry; metrics 9464 | schema `catalog`, role `catalog_app` |
| `retrieval` | 3000 | `GET /grid`, `POST /spectra`, `GET /spectra`, `POST /jobs`, `GET /jobs/{id}`, `GET /jobs/{id}/spectrum`, `GET /batches`, `POST /batches`, `GET /batches/{id}` | publishes `InferenceRequested`, `ResultProduced`; consumes `retrieval.inference-events`, `retrieval.registry-events`; metrics 9464 | schema `retrieval` (incl. outbox, inbox), role `retrieval_app` |
| `registry` | 3000 | `GET /results`, `GET /results/{id}`, `POST /results/{id}/share`, `GET /registry/results`, `POST /exports`, `GET /public/results/{publicId}` | consumes `registry.result-events`, publishes `ResultStored` / `ResultRejected`; `POST /internal/results` (kept for tools; the platform uses the event), `GET /internal/results/by-job/{jobId}/visibility`; metrics 9464 | schema `registry` (incl. outbox, inbox), role `registry_app` |
| `inference` (FastAPI + worker; `SurrogateBackend` or 8-bin test stub) | 8000 | not exposed | consumes `inference.requests`, publishes `inference.*` events; `/health/*`, `/metrics`, `GET /model`, `POST /infer` for direct checks ([docs/backend](../backend/README.md#inference-service-fastapi), [docs/ml](../ml/README.md)) | none |
| `assistant` *(added Stage 4, [docs/ai-assistant](../ai-assistant/README.md))* | 8000 | `/api/assistant/v1/...` (optional gateway route) | RAG + read-only platform tools through the gateway; metrics on 8000 (blocked externally) | `exo-assistant-data` (SQLite + Qdrant) |
| `analytics` *(added Stage 4, [docs/realtime-analytics](../realtime-analytics/README.md))* | 3000 | `/api/analytics/v1/{snapshot,stream,diagnostics}` (optional gateway route) | consumes `exo.events` (`analytics.pipeline-events`), `POST /internal/events/training-epoch`; Redis ZSET + Pub/Sub; metrics 9464 | none (ephemeral 15 m window in Redis/RAM) |

`services/common` contains only infrastructure code; it has no business logic.

### Contracts

- **HTTP:** OpenAPI 3 descriptions generated from the code (NestJS Swagger), per service in
  [docs/api/reference/services](../api/reference/services) and for the whole public API in
  [docs/api/reference/openapi.yaml](../api/reference/openapi.yaml). Each running service serves its description at
  `/openapi.json` and a page at `/docs` (through the gateway: `/api/<service>/docs`).
- **Messages:** [asyncapi.yaml](asyncapi.yaml) (AsyncAPI 3.0: exchanges, routing keys, queues, operations, headers)
  with the message bodies as JSON Schemas in [services/common/contracts](../../services/common/contracts). The same
  schema files are used at run time: a producer refuses to send, and a consumer dead-letters, a body that breaks its
  schema. `cd docs/api/tools && npm run asyncapi` validates the document and checks that it names exactly the
  message types of the code.
- **Versioning:** the public HTTP contract is version 2.0.0; once it has clients outside this repository, a breaking change gets
  a new path prefix (`/api/v2/<service>/...`) while the old one stays for at least one semester
  ([versioning guide](../api/guides/versioning.md)). A breaking
  change of a message gets a new message type (e.g. `InferenceRequestedV2`) consumed next to the old one until all
  producers have moved; additive optional fields keep the type. One exception: on 2 January 2027 `ResultProduced` got the
  required fields `spectrumSource` and `reductionPipeline` without a second type, because a result without them must be
  refused (US-5.1). A job whose result is on its way while the two versions are exchanged fails with a reason; Retry runs it
  again.
- **Error format** of every service and of the gateway:
  `{ "statusCode": 422, "error": "UNPROCESSABLE_ENTITY", "message": "...", "correlationId": "..." }`.

### Communication

**Synchronous calls** (shared HTTP client `services/common/src/http-client.ts`):

| Caller → callee | Why | Timeout | Retries | When the callee is down |
|---|---|---|---|---|
| retrieval → catalog | Is the model version active, calibrated, stage 2 (before a job is accepted) | 2 s | 2, backoff 100 / 200 ms | 503 with a clear message; nothing is queued |
| retrieval → catalog | Parameter IDs, model file and training data of the version, for the result (message handler; cached 60 s) | 2 s | 2 | The message is retried every 5 s, at most 5 deliveries; then the job fails with a reason |
| retrieval → registry | May a curator read the input spectrum of this job (is its result shared)? | 2 s | 1 | 503 for `GET /jobs/{id}/spectrum`; nothing is shown |
| registry → catalog | Terms of the training data before an export | 2 s | 2 | 503; **nothing is exported**, because the terms cannot be checked |
| identity → mail server | Password-reset e-mail (SMTP) | 5 s to connect, 5 s for the greeting, 10 s idle | 0 | 503; no reset link is created |
| gateway → services | Routing | 10 s | 0 | 503 with the name of the service; the other routes keep working |

A **circuit breaker** per dependency stops calling it after 5 failures in a row for 15 s, then lets one call through
(half-open). A **bulkhead** per dependency allows at most 10 calls at once and 50 waiting; more are refused at once
with 503, so a slow dependency ties up a bounded part of the caller.

**Asynchronous messages** (RabbitMQ; `services/common/src/messaging.ts`, `services/inference/worker.py`):

| Message | Exchange → queue | Producer → consumer | Handler is idempotent because |
|---|---|---|---|
| `InferenceRequested` | `exo.commands` (direct) → `inference.requests` | retrieval (outbox) → inference worker | Same input, same answer; answer IDs derived from the command ID |
| `InferenceStarted`, `InferenceCompleted`, `InferenceFailed` | `exo.events` (topic, `inference.*`) → `retrieval.inference-events` | worker → retrieval | Inbox (message ID) and the job only moves forward |
| `ResultProduced` | `exo.events` (`retrieval.result.produced`) → `registry.result-events` | retrieval (outbox) → registry | Inbox, and one result per job (unique `job_id`) |
| `ResultStored`, `ResultRejected` | `exo.events` (`registry.result.*`) → `retrieval.registry-events` | registry (outbox) → retrieval | Inbox; the job only moves forward |

Every work queue `Q` has `Q.retry` (messages wait 5 s, then return to `Q`) and `Q.dlq` (dead letters, kept for the
operator; visible in the RabbitMQ UI and alerted on). Messages are persistent and published with broker
confirmations; the outbox relay publishes every 500 ms and at once after a commit, and a consumer takes 10 messages
at a time (`prefetch`; the worker 1, as the model uses one CPU core). Each consumer has its own channel, so a slow
queue cannot block another (bulkhead).

The longest synchronous chain is gateway → retrieval → catalog (three services), within the limit of the rubric.
No distributed transaction is used: each step commits locally with its outbox.

![Flow of one retrieval](sequence-uc1.png)

*Source: [sequence-uc1.mmd](sequence-uc1.mmd).*

### API gateway

Single entry point for clients (`gateway`, Express + http-proxy-middleware):

- **Routing:** `/api/<service>/<path>` → `<service>/<path>`.
- **Authentication:** checks the JWT (HS256, issuer `exo-identity`, one hour) on every request except sign-in,
  registration and password reset, public result pages, the parameter list and one model version
  (`GET /api/catalog/parameters`, `GET /api/catalog/model-versions/{id}`, needed by the public result page; no personal
  data) and API descriptions. Every service checks the token again and checks the roles of the endpoint (defence in
  depth).
- **Authorisation:** roles `researcher`, `curator`, `admin` in the token; checked per endpoint in the services.
- **Internal endpoints** (`/internal/...`) are not reachable through the gateway; inside the network they need the
  shared internal token.
- **Rate limiting:** token bucket per signed-in user on protected paths, per IP address on public paths; 120 requests
  per minute with bursts of 30 by default (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_BURST`); answer 429 with
  `Retry-After`.
- **Correlation ID:** created if the client sent none, passed to every service and into every message, returned in
  `x-correlation-id`.
- **Health:** the gateway's `/health/ready` asks the four HTTP services behind it and answers 503 `degraded` with the
  list when one is down (a service is down when its database or, for retrieval and registry, its broker connection is
  down). The inference worker is not behind the gateway: its own `/health/ready` (connected to RabbitMQ) is used by
  the Docker Compose healthcheck.

### Observability

| What | How | Where to look (Compose) |
|---|---|---|
| Logs | One JSON line per event (time, level, service, correlation ID, trace ID, span ID); request logs with route, status and duration (including `web` nginx structured JSON access logs via `log_format exo_json`); errors with stack trace. Written to stdout and pushed to **Loki** in batches (`LOKI_URL`) | Grafana → Explore → Loki, e.g. `{app="exo-retrieval"} \|= "<correlation-id>"`; a trace ID in a log line links to Jaeger |
| Traces | OpenTelemetry SDK in every Node service (HTTP, Express, PostgreSQL, outgoing HTTP) and in the Python worker; spans of message handling continue the trace of the request that wrote the message (`traceparent` in the AMQP headers, captured in the outbox) | Jaeger http://localhost:16686 — one trace per retrieval across gateway, retrieval, catalog, inference and registry |
| Metrics | Prometheus client in every service on port 9464 (worker & assistant: 8000/metrics; RabbitMQ: 15692 per queue; **cAdvisor**: 8080/metrics for per-container CPU and memory working set): HTTP duration by route and status, messages published / consumed by outcome, outbox pending, dependency calls by outcome, jobs queued and finished by status, results stored / rejected, inference runs and duration, rate-limited requests, process & container resource metrics | Prometheus http://localhost:9090; Grafana dashboard "Exo Retrieval — overview" http://localhost:3000 |
| Alerts | 14 rules in `deploy/prometheus/rules.yml` (6 in group `exo-retrieval`, 6 in `exo-assistant`, 2 in `exo-analytics`): a target down, messages dead-lettered in the last 10 min, a dead-letter queue not empty, outbox not draining for 5 min, more than 10 % of jobs failed, 5xx answers per service, assistant and analytics health/latency alerts; sent by **Alertmanager** as e-mails ([docs/backend](../backend/README.md#alerts)) | Prometheus → Alerts; Alertmanager http://localhost:9093; the e-mails in Mailpit http://localhost:8025 |

Checked in the build environment with the services run natively (no Docker there; RabbitMQ 3.12.1 from the Ubuntu
package, while Compose uses the `rabbitmq:3.13.7-management` image). On 30 November one end-to-end run produced a
single trace of 100 spans covering gateway, retrieval, catalog, inference and registry, received by a minimal
OTLP/HTTP test receiver in place of Jaeger; every query of the Grafana dashboard ran against Prometheus without
error; the Loki push format was checked against a test receiver. On 4 December, after the review fixes, Prometheus
scraped all seven targets, the six alert rules evaluated, and `DeadLetterQueueNotEmpty` fired for the two dead-letter
queues the resilience check had filled. Grafana, Loki and Jaeger themselves run only in Docker Compose; their
configuration is the documented default plus the provisioning in `deploy/`.

### Deployment

![Deployment](deployment.png)

The diagram shows the local (Docker Compose) deployment. The same images run in Azure Container Apps with a managed PostgreSQL server (**deployed on 19 December 2026** via `.github/workflows/cd.yml`); that architecture and its public URL are described, with its own diagram, in [docs/cloud](../cloud/README.md#architecture).

Docker Compose runs the database, a one-off migration job, the business services (plus `analytics` and `assistant`), the inference worker, the gateway, the
web interface (nginx), Mailpit (local mail catcher), RabbitMQ, Redis (cache), Jaeger, Prometheus, Alertmanager, Loki, Grafana and cAdvisor. Published on
the host, only on `127.0.0.1`: the gateway, the web interface, the Mailpit inbox, the database port for local tools,
and the UIs of RabbitMQ, Jaeger, Prometheus, Alertmanager and Grafana. Secrets come from `.env`, which is not in Git. How to run:
see the root README.

### Tests

| Kind | What | How to run |
|---|---|---|
| Unit (Node) | 107 tests in 22 files (10 December): CSV validation, identity rules and DTOs, retrieval business rules over an in-memory repository (uploads, ownership, model checks, idempotent jobs, Retry, batches, worker answers), message handlers, registry rules (visibility, sharing, public page, export terms), catalog, gateway (routing, auth, internal paths, rate limit, failures), errors, guard, health, logger, metrics, cache, outbox relay, messaging, HTTP client, export formats, `NAME_FILE` secrets | `cd services && npm test`; coverage: `npm run coverage` |
| Integration (Node) | 16 tests in 4 files: the real Nest application of identity, catalog, registry and retrieval (with the services it calls) in the test process against PostgreSQL, RabbitMQ and Redis | `cd services && npm run coverage:all` (environment: `scripts/check-all.sh`) |
| Unit (Python) | 65 tests (10 December): HTTP API (FastAPI test client), model backend and its output rules, the ABC surrogate backend (bundle loading, wavelength order, out-of-distribution flag), a log line for every model run, `NAME_FILE` secrets, business layer, logs and Loki push, entry point, worker messages and every rule of the command schema, delivery rules of the worker with a fake channel | `cd services/inference && pip install -r requirements.txt -r requirements-dev.txt && python -m unittest` |
| Contract between services | Messages built by retrieval, registry and the Python worker validated against the JSON Schemas (`services/retrieval/src/messages.test.ts`); AsyncAPI document validated and compared with the code; public HTTP API: 103 checks against `docs/api/reference/openapi.yaml` | `npm test` (services); `cd docs/api/tools && npm ci && npm run asyncapi && npm run contract` |
| End-to-end | 37 checks through the gateway: sign-up and sign-in, token and role checks, internal route blocked, upload with validation errors, duplicate upload, job with an uncalibrated model refused, job run through RabbitMQ and result, sharing, curator search, export | `bash scripts/e2e.sh http://localhost:8080` |
| Resilience | 11 checks: worker, registry, retrieval and RabbitMQ stopped in turn — the job is kept and finishes when the part is back; readiness reports the broker; an invalid command lands in the dead-letter queue; an invalid answer fails its job with a reason | `node scripts/resilience.mjs` (needs `RABBITMQ_PASSWORD` from `.env`) |
| Database | 44 checks of roles, constraints and triggers | `db/scripts/verify.sh` |

## Changes after the Stage 2 submission

Listed so that the state of the repository matches this document (Stage 2 was submitted on 16 November 2026).

| Change | Why |
|---|---|
| Retrieval endpoints for researchers only (`@Roles('researcher')`; before: researcher and admin), except the input spectrum of a job, which curators and administrators may read for shared results | BA US-5.4 and UX specification, Section 4: administrators manage models and data, they do not upload |
| `POST /jobs` is idempotent: a spectrum and model version that already have a job return that job; a failed job is queued again. A batch skips spectra that already have a job with its model version | The database allows one job per spectrum and model version; without this, Retry after a failure and running the same file again ended in 409 |
| New read endpoints: `GET /grid`, `GET /jobs/{id}/spectrum`, `GET /batches`; registry search by ID or checksum (`q`) and by model; own results filtered and sorted on the server (`inDistribution`, `order`) | Validation of a file in the browser before upload, the spectrum plot, the Batches page, the registry filters and correct counts with paging |
| `GET /catalog/parameters` and `GET /catalog/model-versions/{id}` need no token | The public result page shows parameter names and the model |
| New internal endpoint of the registry `GET /internal/results/by-job/{jobId}/visibility` (internal token only) | The retrieval service lets a curator see the input spectrum only of a shared result |
| Export of results that do not exist or are not shared answers 404 for the whole request (before: 403 naming the IDs) | A curator cannot learn that a private result with a given ID exists |
| A failed password-reset e-mail removes its token again | The next attempt is not blocked by the once-a-minute rule |
| The public result no longer contains the owner's user ID (`provenance.agentUserId`) | No personal identifier on a page that anyone can open |
| Password reset by e-mail (migration `0008`, table `identity.password_reset_tokens`, only a SHA-256 of the one-time token is stored; 30 minutes; Mailpit in Compose) | UX specification: "Reset password" for guests and the sign-in error message |
| The OOD threshold of a run is stored with the result (migration `0009`) | The result page shows the distance score next to the threshold that decided the flag (UX specification, Figure 7) |
| Gateway `TRUST_PROXY`: the client address is taken from `X-Forwarded-For` of the web container | Requests without a token are rate-limited per client again, not as one address of nginx |
| Exported CSV writes times in ISO 8601 (UTC) | It used the server's local date format |
| OpenAPI: endpoints marked `@Public()` are described without security | The description listed bearer security for endpoints that need no token |
| **26–27 November (criterion API documentation):** every operation has an `operationId`, a summary and a description (`@ApiOperation`), every data model field, query and path parameter a description; roles are written into the descriptions (`x-roles`, from `@Roles`, now set on each retrieval endpoint instead of the controller); each service's description names the server `/api/<service>`, so "Try it out" in its Swagger UI goes through the gateway | The public reference is generated from these descriptions (docs/api) |
| `GET /catalog/model-versions?usable=true` lists only atmospheric retrieval models (stage 2); retrieval names a stage-1 version as "not an atmospheric retrieval model" instead of "not calibrated" | The list is the choice for a retrieval; the message was misleading |
| Uploads up to 2 MB are received, so a file just over 1 MB gets the 422 message; larger ones get 413 (nginx has the same 2 MB limit) | Before, every file over 1 MB got 413 "File too large" |
| Sign-in checks the password of an unknown e-mail against a fixed hash | The answer time no longer tells whether an account exists |
| The gateway's own errors (401, 404, 429, 503) have the field `error` like the services' errors | One error format for clients, as this document already stated |
| Uploading the same file again answers 409 with the ID of the stored spectrum (before: "The object already exists") | The client learns which spectrum to use |
| `provenance.agentUserId` is optional in the description of a result | Public results leave it out; the contract test found that the description required it |
| SMTP timeouts in identity: 5 s to connect, 5 s for the greeting, 10 s idle (30.11) | Without them a mail server that does not answer could hold the reset request for up to 2 minutes (connect), 30 s (greeting) or 10 minutes (stalled connection); checked with a server that accepts the connection and never answers: 503 after 5 s |
| **30 November – 4 December (Stage 2 feedback: "only synchronous REST", "minimal logging", "no tests for some services"):** jobs and results move through RabbitMQ with transactional outbox, inbox, retry and dead-letter queues (migration `0010`); the inference service became a worker consuming `InferenceRequested`; the registry stores results from `ResultProduced`; OpenTelemetry tracing to Jaeger, logs to Loki, Prometheus metrics and alert rules, Grafana dashboard; bulkheads in the HTTP client; readiness includes the broker; unit tests for identity, catalog, registry messaging and the worker; message contract tests; AsyncAPI description; `scripts/resilience.mjs`. After an internal review (4 December): reconnect of broken channels, publish confirmations with a timeout, a message whose handling breaks is never lost or crashes a service, invalid messages fail their job, a timeout for jobs left running, one result per job under concurrent messages, five deliveries instead of three, alerts on non-empty dead-letter queues and 5xx per service, a healthcheck for the worker, unit tests of the message handlers | Asynchronous work that survives restarts, centralised logs and traces, tests for every service |
| **5 December (criterion Back-end, [docs/backend](../backend/README.md)):** inference service on FastAPI + uvicorn with a `ModelBackend` interface (was Python `http.server`); Redis cache in catalog, retrieval and registry (replaces the in-process cache of model versions); Alertmanager; data access of retrieval and identity moved into repository classes, TypeORM entities added in catalog (`ParameterEntity`) and registry (`ResultEntity`); gateway split into `app.ts` and `main.ts`; NestJS 11, TypeORM 1.1, multer 2, nodemailer 10, node-pg-migrate 9 | Back-end rubric: no `http.server`, caching, alerting, layers; 18 + 4 dependency advisories fixed (npm audit 0) |
| **5–8 December (criterion Containerization, [docs/containerization](../containerization/README.md)):** one multi-stage non-root Dockerfile per service on a shared `exo/node-base` image (old `services/Dockerfile` removed), base and third-party images pinned by `@sha256` digest, Compose split into base + override/debug/test/prod with Docker secrets (`NAME_FILE`), 4 internal networks + `public`, CPU/memory limits, healthchecks, log rotation, `cap_drop: [ALL]` + read-only root (except `web` nginx cache) on own images, 120 static checks and 69 runtime metrics checks verified with Docker | Reproducible, least-privilege containers and dev/test/prod parity |

## Requirements Checklist

Microservices rubric (diploma knowledge base). Legend: ✅ done · ⚠️ partly, with the limit stated · ❌ not done.

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Architecture diagram with services, interactions, protocols | ✅ | [architecture.png](architecture.png) |
| 2 | Domain model: bounded contexts | ✅ | [Context](#context) |
| 3 | Contracts between services (OpenAPI / AsyncAPI) | ✅ | `docs/api/reference/`, [asyncapi.yaml](asyncapi.yaml), `services/common/contracts/` |
| 4 | Deployment diagram | ✅ | [deployment.png](deployment.png) |
| 5 | Decomposition rationale | ✅ | [Context](#context), [Alternatives Considered](#alternatives-considered) |
| 6 | At least 3 business services, one domain each, loosely coupled | ✅ | identity, catalog, retrieval, registry (+ inference worker) |
| 7 | No shared database | ✅ | one schema and role per service; `db/scripts/verify.sh` checks the denials |
| 8 | REST between services, versioned contracts, timeouts and retries for all calls, unavailable dependencies handled | ✅ | [Communication](#communication); `services/common/src/http-client.ts` |
| 9 | Rate limiting at the entry point | ✅ | gateway token bucket |
| 10 | Own code base and image per service; health/ready; logs with correlation ID | ✅ | `services/<name>`, `services/<name>/Dockerfile`, `services/inference/Dockerfile`, `common/src/health.ts`, `common/src/logger.ts` |
| 11 | Gateway: single entry point, routing, authentication/authorisation, rate limiting | ✅ | [API gateway](#api-gateway) |
| 12 | Graceful degradation, partial results, correct HTTP codes | ✅ | e.g. export refuses only results whose terms forbid it; 503 with the service name |
| 13 | Centralised error logging | ✅ | Loki (all services, levels as labels); Grafana logs panel "Warnings and errors" |
| 14 | Unit tests for each service | ✅ | [Tests](#tests): every service including the worker |
| 15 | Integration tests for critical flows | ✅ | `scripts/e2e.sh` (28), `scripts/resilience.mjs` (11) |
| 16 | Contract testing between services | ✅ | message contract tests (producers incl. Python vs JSON Schemas); HTTP contract test (103 checks) |
| 17 | Restrictions: no sync chain longer than 3, no access to another service's database, no business logic in shared code, no 2PC | ✅ | [Communication](#communication); outbox instead of distributed transactions |
| **D1** | **Asynchronous communication:** broker, domain events, pub/sub, dead-letter queues, idempotent handlers | ✅ | RabbitMQ; `ResultProduced`, `ResultStored`… on a topic exchange; `*.dlq`; inbox tables. Event sourcing (optional) not used |
| **D2** | **Resilience:** circuit breakers, bulkheads, retries with exponential backoff, timeouts, fallbacks | ✅ | `http-client.ts` (breaker, bulkhead, backoff, timeouts); channel per queue; retry queues; degradation answers. Rate limiting between services: ⚠️ only at the gateway |
| **D3** | **Observability:** tracing (Jaeger), correlation IDs everywhere, centralised logging (Loki), metrics (Prometheus), business metrics, dependency map | ✅ | [Observability](#observability); dependency map: [architecture.png](architecture.png) and the trace graph in Jaeger |
| D4 | Advanced patterns: saga, CQRS, API composition, BFF, service discovery | ⚠️ | Choreographed saga with compensation (`ResultRejected`); Compose DNS as discovery; no CQRS or BFF |
| D5 | API management: per-client rate limit, versioning strategy, JWT | ⚠️ | per-client rate limit, versioning, JWT; no gateway cache or request transformation |

## Known Limitations

| Limitation | Impact | Potential solution |
|---|---|---|
| The default model of the local stack is the stub (`MODEL_BACKEND=stub`, deterministic placeholders, `softwareVersion` `stub-…`), because the automated tests use the 8-bin test data | Results of the default stack are not science | `MODEL_BACKEND=surrogate` with `db/scripts/load-abc-model.sh` runs the trained surrogate on the 52-bin ABC grid ([docs/ml](../ml/README.md) §10.3) |
| One RabbitMQ node, no high availability | When the broker is down, jobs wait (they are not lost: outbox) | A RabbitMQ cluster with quorum queues, or a managed RabbitMQ in the cloud |
| Rate limiting only at the gateway | A misbehaving internal caller is limited only by the bulkheads | Per-caller limits in the services |
| Dead-letter queues are inspected by hand (RabbitMQ UI) | An operator must decide what to do with a dead letter | A small tool to re-publish or discard dead letters |
| Grafana, Loki, Jaeger and the Redis and Alertmanager containers were not run in the build environment (no Docker there; Redis 7.0 and the Alertmanager 0.28.1 binary were run natively instead) | Their configuration is checked only by running Compose | Checked on the author's computer with `docker compose up` |
| One RabbitMQ user (`exo`, administrator) for every service | A compromised service could read or change any queue | One user per service with permissions limited to its own queues and exchanges |
| Outbox and inbox rows are kept for ever | The tables grow by a few rows per job | A daily job deleting published outbox rows and inbox rows older than 30 days |

## References

- Microservices rubric, diploma knowledge base (`Diploma Rules`).
- C. Richardson, *Microservices Patterns*: transactional outbox, idempotent consumer, saga (choreography).
- RabbitMQ documentation: dead letter exchanges, publisher confirms, consumer prefetch — https://www.rabbitmq.com/docs
- AsyncAPI 3.0 specification — https://www.asyncapi.com/docs/reference/specification/v3.0.0
- OpenTelemetry (W3C Trace Context propagation) — https://opentelemetry.io/docs/
- Prometheus and Grafana Loki documentation — https://prometheus.io/docs/ , https://grafana.com/docs/loki/

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../../README.md#use-of-ai-tools) in the root README.
