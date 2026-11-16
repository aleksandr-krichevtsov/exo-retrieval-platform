# Microservice architecture

Status on 15 November 2026: five services and the gateway run, are covered by an end-to-end script (28 checks)
and 16 unit tests. The inference service is a **stub** until the model is trained. What is not done yet is listed
at the end, with the plan.

![Services and their communication](architecture.png)

## 1. Why microservices here

The platform has four business domains with different data, different users and different load:

| Bounded context | Service | Owns | Main users | Load profile |
|---|---|---|---|---|
| Identity | `identity` | accounts, roles, sign-in log | everybody | many small requests |
| Catalog | `catalog` | datasets, licences and terms, model versions, parameters | administrator writes, all services read | rare writes, frequent reads |
| Retrieval | `retrieval` | uploaded spectra, jobs, batches | researchers | bursts: a batch of 1,000 spectra (K1) |
| Registry | `registry` | results, provenance, sharing, exports | researchers, curators | grows with every result; search and export |

Reasons for the split, each tied to a requirement of the business analysis (BA):

- **Independent scaling of retrieval (K1, NFR-1).** A survey batch keeps the retrieval and inference services
  busy for minutes; the registry and sign-in must stay responsive meanwhile. As separate services they can be
  given separate resources.
- **Different technology for the model.** Inference runs Python (the ML ecosystem); the business services run
  TypeScript. A service boundary is the natural place for the language boundary.
- **The registry is the system of record (BG1, NFR-3).** Results, once shared, are frozen by the database. Keeping
  them in their own service and schema means no other service can change them, by construction (database roles).
- **The catalog decides the terms (US-1.3, R8).** Licences and export permissions are checked in one place; both
  retrieval (which model may be used) and registry (which result may be exported) ask the catalog.

Alternatives considered:

| Option | Why not |
|---|---|
| Modular monolith | Simpler, but one process: a large batch would slow down every other request, and the Python model would need a second process anyway |
| Services per table (UserService, DatasetService, ...) | Anti-pattern: chatty calls and no real domain boundaries |
| Separate database server per service | Cleaner isolation, but four PostgreSQL instances on one small host; isolation is enforced by schemas and roles instead, and a schema can move to its own server without changes to its tables |

## 2. Services

| Service | Port in Compose | Public routes (via gateway) | Internal routes | Database |
|---|---|---|---|---|
| `gateway` | 8080 (host) | `/api/<service>/...`, `/health/live`, `/health/ready` | — | none |
| `identity` | 3000 | `POST /auth/register`, `POST /auth/login`, `GET /users/me` | — | schema `identity`, role `identity_app` |
| `catalog` | 3000 | `GET /datasets`, `GET /parameters`, `GET /model-versions`, `GET /model-versions/{id}` | used by retrieval and registry | schema `catalog`, role `catalog_app` |
| `retrieval` | 3000 | `POST /spectra`, `GET /spectra`, `POST /jobs`, `GET /jobs/{id}`, `POST /batches`, `GET /batches/{id}` | — | schema `retrieval`, role `retrieval_app` |
| `registry` | 3000 | `GET /results`, `GET /results/{id}`, `POST /results/{id}/share`, `GET /registry/results`, `POST /exports`, `GET /public/results/{publicId}` | `POST /internal/results` | schema `registry`, role `registry_app` |
| `inference` (stub) | 8000 | not exposed | `POST /infer` | none |

Every service has its own code base in `services/<name>`, its own Docker image (one Dockerfile, `SERVICE`
build argument), its own database role that can reach only its own schema (see `db/README.md`), and
`/health/live` and `/health/ready` (readiness checks the database). `services/common` contains only
infrastructure code (logging, correlation ID, HTTP client, error format, token check); it has no business logic.

## 3. Contracts

OpenAPI 3 descriptions, generated from the code (NestJS Swagger) and kept in Git:

- [identity.openapi.json](../api/identity.openapi.json)
- [catalog.openapi.json](../api/catalog.openapi.json)
- [retrieval.openapi.json](../api/retrieval.openapi.json)
- [registry.openapi.json](../api/registry.openapi.json)

Each running service also serves its description at `/openapi.json` and a browsable page at `/docs`
(through the gateway: `/api/<service>/docs`). The inference contract is described in `services/inference/server.py`.

**Versioning.** The contracts are version 1.0.0. A breaking change gets a new path prefix (`/v2/...`) while the old
one stays available until every caller has moved; additive changes (new optional fields) keep the version.

**Error format** of every service and of the gateway:
`{ "statusCode": 422, "error": "UNPROCESSABLE_ENTITY", "message": "...", "correlationId": "..." }`.

## 4. Communication

All calls are synchronous REST with JSON. The longest chain is gateway → retrieval → catalog / inference / registry
(three services), within the limit of the rubric. No service reads another service's tables.

| Caller → callee | Why | Timeout | Retries | When the callee is down |
|---|---|---|---|---|
| retrieval → catalog | Check that the model version is active and calibrated | 2 s | 2, backoff 100 / 200 ms | 503 with a clear message; nothing is started |
| retrieval → inference | Run the model | 5 s | 1 (idempotent) | The job ends as `failed` with the reason; other jobs of a batch continue |
| retrieval → registry | Store the result | 3 s | 2 (idempotent: one result per job) | The job ends as `failed`; a retry cannot create a second result |
| registry → catalog | Check the terms of the training data before an export | 2 s | 2 | 503; **nothing is exported**, because the terms cannot be checked |
| gateway → services | Routing | 10 s | 0 | 503 with the name of the service; the other routes keep working |

A **circuit breaker** in the shared HTTP client stops calling a dependency after 5 failures in a row for 15 s and
then lets one call through (half-open). Long work is **asynchronous for the client**: `POST /jobs` answers at once
with a queued job, the client polls `GET /jobs/{id}`.

![Sequence of UC-1](sequence-uc1.png)

## 5. API gateway

Single entry point for clients (`gateway`, Express + http-proxy-middleware):

- **Routing:** `/api/<service>/<path>` → `<service>/<path>`.
- **Authentication:** checks the JWT (HS256, issuer `exo-identity`, one hour) on every request except sign-in,
  registration, public result pages and API descriptions. Every service checks the token again and checks the
  roles of the endpoint (defence in depth).
- **Authorisation:** roles `researcher`, `curator`, `admin` in the token; checked per endpoint in the services.
- **Internal endpoints** (`/internal/...`) are not reachable through the gateway; inside the network they need
  the shared internal token.
- **Rate limiting:** token bucket per signed-in user, or per IP address for anonymous requests; 120 requests per
  minute with bursts of 30 by default (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_BURST`); answer 429 with `Retry-After`.
- **Correlation ID:** created if the client sent none, passed to every service, returned in `x-correlation-id`.
- **Health:** `/health/ready` asks every service and answers 503 `degraded` with the list when one is down.

## 6. Observability

- **Structured logs:** one JSON line per event with time, level, service and correlation ID, from every service
  including the Python stub. One request can be followed across services by its correlation ID:
  `docker compose logs | grep <correlation-id>`.
- **Request logs** with method, path, status and duration; server errors with the stack trace.
- Not yet: central log storage, metrics, distributed tracing (section 9).

## 7. Deployment

![Deployment](deployment.png)

Docker Compose runs the database, a one-off migration job, the five services, the inference stub and the gateway.
Only the gateway is published on the host, and only on `127.0.0.1`. Secrets come from `.env`, which is not in Git.
How to run: see the root README.

## 8. Tests

| Kind | What | How to run |
|---|---|---|
| Unit | CSV validation (9), export formats (2), rate limiter (3), circuit breaker and correlation ID (2) | `cd services && npm ci && npm test` |
| End-to-end | 28 checks through the gateway: sign-up and sign-in, token and role checks, internal route blocked, upload with validation errors, duplicate upload, job with an uncalibrated model refused, job run and result, sharing, curator search, export | `bash scripts/e2e.sh http://localhost:8080` |
| Database | 39 checks of roles, constraints and triggers | `db/scripts/verify.sh` |
| Failure | Checked by hand on 15.11: inference stopped → job `failed` with the reason; catalog stopped → export 503 and nothing exported, gateway `/health/ready` reports `degraded`, other routes work | — |

## 9. Compliance with the Microservices rubric and what is not done

| Requirement | State | Where |
|---|---|---|
| At least 3 business services | ✅ identity, catalog, retrieval, registry | `services/` |
| Architecture diagram, bounded contexts, decomposition rationale | ✅ | this document, sections 1–2 |
| Contracts (OpenAPI) | ✅ | `docs/api/` |
| Deployment diagram | ✅ | section 7 |
| Own schema per service, no access to others' data | ✅ enforced by database roles | `db/` |
| REST between services, versioned contracts | ✅ | sections 3–4 |
| Timeouts and retries for all calls, handling of unavailable services | ✅ | `services/common/src/http-client.ts` |
| Health and readiness endpoints | ✅ | every service |
| Logs with correlation ID | ✅ | `services/common/src/logger.ts` |
| Gateway: single entry point, routing, authentication, rate limiting | ✅ | `services/gateway` |
| Correct HTTP error codes, one error format | ✅ | `services/common/src/errors.ts` |
| Graceful degradation | ✅ checked by hand (section 8) | |
| Unit tests for each service | ⚠️ retrieval, registry, gateway, common; identity and catalog not yet | |
| Integration tests of critical flows | ⚠️ end-to-end script, not yet in CI | `scripts/e2e.sh` |
| Contract tests between services | ❌ planned | |
| Centralised error logging | ⚠️ structured logs on stdout; no central store yet | |
| Max level: message broker, tracing, metrics | ❌ planned: a broker (RabbitMQ) for batch jobs instead of in-process queuing; OpenTelemetry tracing | |
| Inference with the real model | ❌ stub until the surrogate is trained (thesis work) | `services/inference` |
| Web interface | ❌ designed (see `docs/ux`), not built yet | |

Known limitation: jobs are queued inside the retrieval process. If the process restarts, queued jobs of a running
batch stay `queued` until they are resubmitted. The planned message broker removes this.
