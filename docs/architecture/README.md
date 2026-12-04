# Microservice architecture

Status on 15 November 2026, updated 30 November 2026 (Section 8a): five services and the gateway run, are covered by an
end-to-end script (28 checks) and 17 unit tests. The inference service is a **stub** until the model is trained. What is not done yet is listed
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
| `identity` | 3000 | `POST /auth/register`, `POST /auth/login`, `POST /auth/password-reset`, `POST /auth/password-reset/confirm`, `GET /users/me` | — | schema `identity`, role `identity_app` |
| `catalog` | 3000 | `GET /datasets`, `GET /parameters`, `GET /model-versions`, `GET /model-versions/{id}` | used by retrieval and registry | schema `catalog`, role `catalog_app` |
| `retrieval` | 3000 | `GET /grid`, `POST /spectra`, `GET /spectra`, `POST /jobs`, `GET /jobs/{id}`, `GET /jobs/{id}/spectrum`, `GET /batches`, `POST /batches`, `GET /batches/{id}` | — | schema `retrieval`, role `retrieval_app` |
| `registry` | 3000 | `GET /results`, `GET /results/{id}`, `POST /results/{id}/share`, `GET /registry/results`, `POST /exports`, `GET /public/results/{publicId}` | `POST /internal/results`, `GET /internal/results/by-job/{jobId}/visibility` | schema `registry`, role `registry_app` |
| `inference` (stub) | 8000 | not exposed | `POST /infer` | none |

Every service has its own code base in `services/<name>`, its own Docker image (one Dockerfile, `SERVICE`
build argument), its own database role that can reach only its own schema (see `db/README.md`), and
`/health/live` and `/health/ready` (readiness checks the database). `services/common` contains only
infrastructure code (logging, correlation ID, HTTP client, error format, token check); it has no business logic.

## 3. Contracts

OpenAPI 3 descriptions, generated from the code (NestJS Swagger) and kept in Git:

- [identity.openapi.json](../api/reference/services/identity.openapi.json)
- [catalog.openapi.json](../api/reference/services/catalog.openapi.json)
- [retrieval.openapi.json](../api/reference/services/retrieval.openapi.json)
- [registry.openapi.json](../api/reference/services/registry.openapi.json)

The public API through the gateway, with examples, guides and checks, is documented in [docs/api](../api/README.md).

Each running service also serves its description at `/openapi.json` and a browsable page at `/docs`
(through the gateway: `/api/<service>/docs`). The inference contract is described in `services/inference/server.py`.

**Versioning.** The contracts are version 1.0.0. A breaking change gets a new path prefix (`/api/v2/<service>/...`
through the gateway) while the old one stays available for at least one semester after the change is announced;
additive changes (new optional fields) keep the major version. Details: [docs/api/guides/versioning.md](../api/guides/versioning.md).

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
| retrieval → registry | May a curator read the input spectrum of this job (is its result shared)? | 2 s | 1 | 503 for `GET /jobs/{id}/spectrum`; nothing is shown |
| registry → catalog | Check the terms of the training data before an export | 2 s | 2 | 503; **nothing is exported**, because the terms cannot be checked |
| identity → mail server | Send the password-reset e-mail (SMTP) | 5 s to connect, 5 s for the greeting, 10 s idle | 0 | 503; no reset link is created |
| gateway → services | Routing | 10 s | 0 | 503 with the name of the service; the other routes keep working |

A **circuit breaker** in the shared HTTP client stops calling a dependency after 5 failures in a row for 15 s and
then lets one call through (half-open). Long work is **asynchronous for the client**: `POST /jobs` answers at once
with a queued job, the client polls `GET /jobs/{id}`.

![Sequence of UC-1](sequence-uc1.png)

## 5. API gateway

Single entry point for clients (`gateway`, Express + http-proxy-middleware):

- **Routing:** `/api/<service>/<path>` → `<service>/<path>`.
- **Authentication:** checks the JWT (HS256, issuer `exo-identity`, one hour) on every request except sign-in,
  registration and password reset, public result pages, the parameter list and one model version
  (`GET /api/catalog/parameters`, `GET /api/catalog/model-versions/{id}`, needed by the public result page; no personal
  data) and API descriptions. Every service checks the token again and checks the
  roles of the endpoint (defence in depth).
- **Authorisation:** roles `researcher`, `curator`, `admin` in the token; checked per endpoint in the services.
- **Internal endpoints** (`/internal/...`) are not reachable through the gateway; inside the network they need
  the shared internal token.
- **Rate limiting:** token bucket per signed-in user on protected paths, per IP address on public paths; 120 requests per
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

Docker Compose runs the database, a one-off migration job, the five services, the inference stub, the gateway, the
web interface (nginx) and Mailpit, a local mail catcher for password-reset e-mails. Only the gateway, the web
interface, the Mailpit inbox and the database (for local tools, `DB_PORT`) are published on the host, and only on
`127.0.0.1`. Secrets come from `.env`, which is not in Git.
How to run: see the root README.

## 8. Tests

| Kind | What | How to run |
|---|---|---|
| Unit | CSV validation (9), export formats (3), rate limiter (3), circuit breaker and correlation ID (2) | `cd services && npm ci && npm test` |
| End-to-end | 28 checks through the gateway: sign-up and sign-in, token and role checks, internal route blocked, upload with validation errors, duplicate upload, job with an uncalibrated model refused, job run and result, sharing, curator search, export | `bash scripts/e2e.sh http://localhost:8080` |
| Database | 39 checks of roles, constraints and triggers | `db/scripts/verify.sh` |
| API contract | 103 checks of the public API through the gateway against `docs/api/reference/openapi.yaml`: recorded answers, every `GET`, 401 without a token, 403 for missing roles | `cd docs/api/tools && npm ci && npm run contract` |
| Failure | Checked by hand on 15.11: inference stopped → job `failed` with the reason; catalog stopped → export 503 and nothing exported, gateway `/health/ready` reports `degraded`, other routes work | — |

## 8a. Changes after the Stage 2 submission (24–30 November 2026)

Made while building the web interface (criterion Front-end) and the API documentation; listed here so that the state of the repository matches
this document.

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

## 9. Compliance with the Microservices rubric and what is not done

| Requirement | State | Where |
|---|---|---|
| At least 3 business services | ✅ identity, catalog, retrieval, registry | `services/` |
| Architecture diagram, bounded contexts, decomposition rationale | ✅ | this document, sections 1–2 |
| Contracts (OpenAPI) | ✅ | `docs/api/reference/services/` (per service), `docs/api/reference/openapi.yaml` (public API) |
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
| Contract tests between services | ⚠️ the public API is checked against its OpenAPI reference (provider-side, `docs/api/tools/contract-test.mjs`); consumer-driven contracts between the services (Pact) are planned | `docs/api` |
| Centralised error logging | ⚠️ structured logs on stdout; no central store yet | |
| Max level: message broker, tracing, metrics | ❌ planned: a broker (RabbitMQ) for batch jobs instead of in-process queuing; OpenTelemetry tracing | |
| Inference with the real model | ❌ stub until the surrogate is trained (thesis work) | `services/inference` |
| Web interface | ✅ built, see [docs/frontend](../frontend/README.md) | |

Known limitation: jobs are queued inside the retrieval process. If the process restarts, queued jobs of a running
batch stay `queued`, and sending them again does not help (`POST /jobs` returns the existing job; a batch leaves it
out). The planned message broker removes this.

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../../README.md#use-of-ai-tools) in the root README.
