# Back-end (criterion 2)

**Status:** implemented, checked locally and in GitHub Actions CI (green from `86e2a14` on 8 December 2026 through run `#34` on `9dabe41`, 30 December 2026, [docs/cicd](../cicd/README.md)), and **deployed on Azure since 19 December 2026** ([docs/cloud](../cloud/README.md)) · **Date:** 10 December 2026 *(updated 29 December 2026 after Stage 4 additions and pre-defense audit)* · **Scope:** the services in `services/`,
the database migrations in `db/`, the local stack in `docker-compose.yml` and `deploy/`, the CI/CD workflows in
`.github/workflows/`.

The back end of Exo Retrieval stores spectra, runs retrievals and keeps the results with their provenance (BA:
UC-1, UC-2, US-2.x, US-5.x). It is built as six services: an API gateway, four business services on NestJS
(identity, catalog, retrieval, registry) and the inference service on FastAPI, with PostgreSQL (one schema and one
role per service), RabbitMQ (jobs and results), Redis (cache), and Prometheus, Alertmanager, Loki, Jaeger and Grafana
for operations. The architecture, the contracts and the messaging are described in
[docs/architecture/README.md](../architecture/README.md) (criterion Microservices); this document shows how the
back end meets the Back-end rubric and how to check each point.

## Context

Archives and researchers must be able to trust a stored result: which spectrum, which model, which training data,
and that nobody else could change it (BA BG1, K4, NFR-3). The back end therefore has to validate every input, keep
private data private, never lose a job when a part fails, and make failures visible to an operator. The rubric's
maximum level asks for the same things in technical terms: asynchronous messaging, caching, monitoring, central logs,
tracing, alerting and a CI pipeline with quality gates.

## Claimed → where → how to check

Commands assume the local stack (`docker compose up -d --build`, test data loaded, see the root README) or, for
the test commands, the services stopped and PostgreSQL/RabbitMQ running (`scripts/check-all.sh` explains the
environment). "Check run" refers to the run of `bash scripts/check-all.sh` described in [Test results](#test-results).

### Minimum requirements

| Claimed | Where | How to check |
|---|---|---|
| Modern framework | NestJS 11 (`services/*`), Express 4 for the gateway, FastAPI + uvicorn for the inference service (`services/inference/api.py`, `main.py`) | `services/package.json`, `services/inference/requirements.txt` |
| Database for state | PostgreSQL 16, one schema and one login role per service; migrations in `db/migrations` (node-pg-migrate 9) | `db/README.md`; `db/scripts/verify.sh` (40 checks) |
| ORM | TypeORM 1.1 (`@nestjs/typeorm` 11) in every Nest service: entity classes `UserEntity`/`RoleEntity` (identity), `ParameterEntity` (catalog), `JobEntity` (retrieval), `ResultEntity` (registry), used through TypeORM repositories for single-row reads and updates; joins over several tables, set-based inserts (`unnest`), view reads and conditional status updates are parameterised SQL run through the same TypeORM connection and transactions — all inside the repository classes, never in services or controllers | `services/*/src/entities.ts`, `services/*/src/*.repository.ts` |
| Layered architecture | Controller (HTTP, validation) → service (business rules) → repository (data access) in every service; the inference service: `api.py` → `service.py` → `model_backend.py` | [Layers and SOLID](#layers-and-solid) |
| SOLID | Examples per principle in [Layers and SOLID](#layers-and-solid) | read the files named there |
| API description | OpenAPI generated from the code for every service (`docs/api/reference/openapi.yaml`, Redoc page, guides; inference: `docs/api/reference/services/inference.openapi.json`); AsyncAPI for the messages (`docs/architecture/asyncapi.yaml`) | https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/ ; `GET /api/<service>/openapi.json` through the gateway |
| Global error handling | `common/src/errors.ts` (one filter for every Nest service: one error body, database errors mapped to 409/422, server errors logged with stack, the cause never shown to the client); the gateway and the inference service answer with the same body | unit tests `common/src/web.test.ts`, `services/inference/test_api.py`; e.g. `curl -i localhost:8080/api/catalog/datasets` (no token) → 401 with `{statusCode, error, message, correlationId}` |
| Structured logs | One JSON line per event in every service (time, level, service, correlation ID, trace and span IDs), pushed to Loki; Python: `observability.py` | Grafana → Explore → Loki `{app="exo-retrieval"}`; unit tests `test_observability.py`, `web.test.ts` |
| Production deployment, accessible to external users | **Deployed on Azure since 19 December 2026** — Azure Container Apps with Bicep Infrastructure as Code (`infra/`) and `.github/workflows/cd.yml` (public URL, approved releases `#27` / `#32`, smoke test and K1/K4 measurements in [docs/cloud](../cloud/README.md) and [docs/cicd](../cicd/README.md)); locally the stack runs with `docker compose up -d --build` | [docs/cloud](../cloud/README.md); [docs/cicd](../cicd/README.md) |
| Unit tests, coverage ≥ 70 % with a tool | Node: 155 unit tests, **78.5 % of lines** on 1 January 2027 (Node.js 22 test coverage, `services/scripts/coverage.mjs`; every source file counts, files no test loads as 0 %; not counted: tests, test support in `common/src/testing/`, the six `main.ts` entry points and `common/src/tracing.ts`; the figure moves by ±0.1 between runs because some paths depend on timing); Python inference service: 94 unit tests, **93 %** with branch coverage (coverage.py) | `cd services && npm run coverage`; `cd services/inference && python -m coverage run -m unittest && python -m coverage report`; tables in [docs/testing](../testing/metrics.md); the files in [evidence](evidence/) are the baseline of 10 December |
| No paid libraries | All dependencies are open source (licences in the package files; code shipped from other projects in `THIRD_PARTY_NOTICES.md`); Redis 8 runs unmodified as a separate container under its AGPLv3 option | package files |
| No vulnerable packages | `npm audit`: services **0** (was 18: 9 moderate, 8 high, 1 critical), db **0** (was 4); `pip-audit`: **0** | `npm audit` in `services/` and `db/`; `python -m pip_audit -r services/inference/requirements.txt`; CI job `node`/`python` |
| Version control | Git, public repository, commit history | GitHub |
| JSON | All HTTP bodies and messages are JSON (uploads: CSV as multipart, by design) | OpenAPI / AsyncAPI |
| Secrets not in the repository | `.env` (git-ignored) from `.env.example`; CI uses throwaway values for its own containers and `GITHUB_TOKEN` | `git ls-files | grep -i env` → only `.env.example` |
| Automatic deployment from the repository | Locally `docker compose up -d --build` from a clean clone; images are built by CI and pushed to GHCR from `main` | `.github/workflows/ci.yml`, job `images` |
| No own crypto | Argon2id (`argon2`), JWT HS256 (`jsonwebtoken`), SHA-256 (`node:crypto`) | `identity/src/identity.service.ts`, `common/src/auth.ts` |
| No `http.server`, no educational libraries | The inference service runs on FastAPI + uvicorn since 5 December (before: Python `http.server`) | `services/inference/main.py`; description: `docs/api/reference/services/inference.openapi.json` |
| No stubs instead of a real API | Every endpoint reads and writes the database or calls the other services. The inference service includes both the **trained neural surrogate** (`MODEL_BACKEND=surrogate`, `softwareVersion` `surrogate-maf5-0.1.0`, `stub: false`, `services/inference/surrogate_backend.py` + `db/scripts/load-abc-model.sh`, see [docs/ml/README.md](../ml/README.md)) and the deterministic **test fixture backend** (`MODEL_BACKEND=stub`, `stub-0.1.0`, `stub: true`), which stays the default for the 8-bin `demo-8` automated e2e and contract test suite | `services/inference/surrogate_backend.py`; [docs/ml/README.md](../ml/README.md) |
| Modularity | One package per service, shared code only in `services/common` (no business logic there) | `services/*/src` |

### Maximum requirements

| Claimed | Where | How to check |
|---|---|---|
| CI/CD: image → registry → deployment, secrets injected | CI builds 11 images (shared `node-base`, six Node services incl. `analytics`, `inference`, `assistant`, `migrate`, `web`) through `scripts/build-images.sh` and pushes them to GitHub Container Registry from `main` only after every check passes. `.github/workflows/cd.yml` deploys the exact CI-built `sha-` images to Azure Container Apps (OIDC login, secrets from Key Vault, manual approval, health-gated rollout, automatic rollback): live since 19 December 2026 (`cd` `#27`, `#32`, refused bad release `#33`, [docs/cicd](../cicd/README.md)) | Actions → `ci` / `cd`; Packages of the repository |
| Microservices, each deployable alone | identity, catalog, retrieval, registry, inference + gateway; one image and one Compose service each | `docker compose up -d --build catalog` rebuilds only the catalog |
| Asynchronous communication | RabbitMQ: commands and events with outbox/inbox, retries with delay, dead-letter queues, idempotent handlers | `docs/architecture/README.md` (Communication), `asyncapi.yaml`; `scripts/resilience.mjs` (11 checks) |
| Caching | Redis, cache-aside with TTLs, invalidation on change, hit/miss/error metrics, works without Redis | [Cache](#cache); `redis-cli --scan --pattern 'exo:*'` after using the app; Grafana panels "Cache hit ratio", "Cache look-ups" |
| Monitoring (Prometheus + Grafana) | Every service exposes metrics (HTTP, messages, outbox, dependency calls, jobs, inference, cache, process); dashboard `deploy/grafana/dashboards/exo-overview.json` | http://localhost:3000 → dashboard "Exo Retrieval — overview"; http://localhost:9090/targets |
| Central log management | Loki; filter by service, level, correlation ID | Grafana → Explore → Loki `{service="retrieval", level="error"}` |
| Request tracing | Correlation ID through gateway, services and messages; OpenTelemetry traces in Jaeger across HTTP and RabbitMQ (Node and Python) | http://localhost:16686; any response header `x-correlation-id` |
| Alerting | 14 Prometheus rules (6 core platform + 6 AI assistant + 2 real-time analytics) → **Alertmanager** → e-mail (locally into Mailpit); critical alerts go to a second recipient at once, warnings are grouped; a down service suppresses its own warnings | [Alerts](#alerts); [evidence/alerting.txt](evidence/alerting.txt); stop a service: `docker compose stop catalog`, wait ~1.5 min, open http://localhost:8025 |
| Quality gates in CI | ESLint, pyflakes; unit tests with coverage gates (Node lines ≥ 75 %, Python ≥ 88 %); unit + integration tests against real PostgreSQL/RabbitMQ/Redis with a gate of **≥ 84 % of lines** (87.5 % on 1 January 2027, Node 22); database rule checks; end-to-end, HTTP contract and AsyncAPI checks; `npm audit` / `pip-audit`; SonarCloud quality gate (when its token is set); images are published only if all of them pass | [CI](#ci-and-quality-gates) |

### Penalty list of the rubric

| Mistake the rubric names | How it is avoided | Check |
|---|---|---|
| Insecure hashing / plain-text secrets | Argon2id for passwords; only SHA-256 of reset tokens stored; JWT secret and passwords from the environment | `db/scripts/verify.sh`; `identity.service.test.ts` |
| Missing input validation | class-validator DTOs with `whitelist` + `forbidNonWhitelisted` on every Nest endpoint; pydantic models with `extra="forbid"` in the inference API; CSV checked against the grid | `retrieval/src/dto.test.ts`, `registry/src/dto.test.ts`, `identity.controller.test.ts`, `test_api.py` |
| Missing error handling / wrong status codes | Global filter; 400/401/403/404/409/413/422/429/503 used as documented | contract test (103 checks), e2e |
| Database inconsistent with the documentation | Data dictionary generated from the database; OpenAPI generated from the code | `db/docs/data-dictionary.md`, `docs/api` |
| Inefficient queries | Indexes per access path (`db/README.md`), set-based inserts (`unnest`), one query per page of results, cached reference data | `db/README.md` (Indexes) |
| Hard-coded configuration / magic strings | Configuration (URLs, passwords, ports, TTLs, model choice) from the environment; protocol limits (cache timeout 100 ms, 5 delivery attempts, 5 s retry delay, 1 MB request size) are named constants with a comment; shared names in `common/src/vocabulary.ts` (`ROLE`, `STAFF_ROLES`, `VISIBILITY`, `MODEL_STATUS_ACTIVE`, `MODEL_STAGE`), per-service ones next to their use (`JobStatus`, `ACTION.signIn`) | `grep -rn "process.env" services/*/src`; `common/src/vocabulary.ts` |
| Code duplication, no modularity | Shared code in `services/common` (bootstrap, errors, auth, logger, metrics, messaging, outbox, cache) | — |
| Not REST | Resources and HTTP methods (`POST /jobs` creates, `GET /jobs/{id}` reads, `POST /results/{id}/share` is an action on a resource) | OpenAPI |

### Commitments of the topic application (criterion 2)

| Application promise | Status |
|---|---|
| Modern framework, layers, SOLID, ORM, REST, central error handling, structured logs | ✅ (above) |
| Orchestration of **inference** runs | ✅ jobs and batches through RabbitMQ, retries, dead letters, timeouts |
| Orchestration of **training** runs | ⚠️ not in the platform: training runs as scripts in `ml/` (criterion Machine Learning); a training-run service is not built |
| Production deployment with public access | ✅ Deployed on Azure since 19 December 2026 ([docs/cloud](../cloud/README.md), [docs/cicd](../cicd/README.md)) |

## Layers and SOLID

Every Nest service has the same three layers; the dependency always points inwards:

```
controller (HTTP, DTO validation, roles)  →  service (business rules)  →  repository (SQL through TypeORM)
     retrieval.controller.ts                    retrieval.service.ts            retrieval.repository.ts
```

The inference service mirrors it: `api.py` (FastAPI routes, pydantic models, error format) → `service.py`
(one model run at a time, metrics, output rules) → `model_backend.py` (the model). The RabbitMQ worker
(`worker.py`) is a second presentation layer on the same `InferenceService`.

| Principle | Example in the code |
|---|---|
| Single responsibility | `RetrievalService` decides (ownership, model checks, Retry), `RetrievalRepository` stores; `OutboxRelay` only publishes; `Cache` only caches |
| Open/closed | A new model is a new `ModelBackend` subclass registered with `@register_backend("name")` and chosen with `MODEL_BACKEND`; nothing else changes |
| Liskov substitution | Every `ModelBackend` must keep the output rules checked by `check_prediction` (same codes, finite numbers, ordered intervals); `StubBackend` and `SurrogateBackend` are interchangeable for the API and the worker |
| Interface segregation | `CacheStore` exposes only `get/set/del`; the relay depends on `Pick<OutboxRelay, 'wake'>`; `Dependencies` gives retrieval only the two calls it needs |
| Dependency inversion | Services receive their repositories, clients and cache by Nest dependency injection (`cacheProvider`, `brokerProvider`); tests pass in-memory fakes through the same constructors |

## Inference service (FastAPI)

| Route | Purpose |
|---|---|
| `GET /health/live`, `GET /health/ready` | ready = connected to RabbitMQ (Compose healthcheck); the port accepts connections only after the model is loaded |
| `GET /metrics` | Prometheus: HTTP durations, model runs by entry point and outcome, inference duration, worker outcomes |
| `GET /model` | which backend is loaded: name, `softwareVersion`, `stub` flag, parameters |
| `POST /infer` | one spectrum → parameters (direct calls and checks; the platform's jobs go through RabbitMQ); a body must declare its length (411 otherwise) and be at most 1 MB (413) |

One process: uvicorn serves the API; the RabbitMQ consumer runs in a background thread started and stopped by the
FastAPI lifespan (SIGTERM: the message in hand is finished or redelivered, then the connection closes; measured:
exit 0.2 s after SIGTERM when idle, [evidence](evidence/inference-graceful-stop.txt); Compose gives it 20 s). Both entry
points call the same `InferenceService`, so they give the same answer for the same spectrum (unit test
`test_http_and_worker_paths_give_the_same_answer`). The model is selected with `MODEL_BACKEND` / `MODEL_PATH`
(`model_backend.create_backend`): `MODEL_BACKEND=surrogate` loads the trained 52-bin ABC flow ensemble
(`surrogate-maf5-0.1.0`, pure-NumPy runtime in `surrogate_backend.py`, paired with `db/scripts/load-abc-model.sh`),
while `MODEL_BACKEND=stub` (default in `.env.example` and CI for the 8-bin `demo-8` test fixture) returns deterministic
marked placeholders (`softwareVersion` `stub-0.1.0`).

## Cache

`services/common/src/cache.ts`, Redis 8 in Compose (`redis` service, password from `.env`, 64 MB, LRU, no
persistence). Cache-aside: read the key, on a miss load from the source and store the JSON with a TTL.

| Area | Service | Key (`exo:<service>:<area>:<id>`) | TTL | Invalidation |
|---|---|---|---|---|
| Datasets, parameters, model-version lists, one model version | catalog | `datasets:all`, `parameters:all`, `model-versions:usable|all`, `model-version:<id>` | 300 s / 300 s / 60 s | reference data change only by migrations: the TTL bounds staleness |
| Model version for a result | retrieval | `model-version:<id>` | 60 s | as above; starting a job always asks the catalog (status and calibration may change) |
| Wavelength grid | retrieval | `grid:active` | 300 s | changes only by a migration |
| Public result page | registry | `public-result:<identifier>` | 300 s | a shared result is frozen by a database trigger, so the page cannot change; "not found" is never cached |
| Visibility of a job's result | registry | `visibility:<jobId>` | 60 s | deleted when the owner shares the result |

TTLs can be changed with `CACHE_TTL_<AREA>_SECONDS`. Metrics: `exo_cache_requests_total{area, outcome=hit|miss|error}`
and `exo_cache_invalidations_total{area}`. The cache never decides correctness: without `REDIS_URL`, or while Redis is
down or slower than 100 ms, every call goes to the source (outcome `error`, one warning a minute in the log). Checked
on the native stack ([evidence/redis-down.txt](evidence/redis-down.txt)): with Redis stopped the end-to-end test
passed 28/28, and after Redis came back the services reconnected and answered from the cache again. The Redis
password is placed into `REDIS_URL`, so it must consist of letters, digits and hyphens (as `.env.example` says for
every password).

## Alerts

`deploy/prometheus/rules.yml` (14 rules total: six core platform rules below, six for the AI assistant in [docs/ai-assistant](../ai-assistant/README.md), and two for real-time analytics in [docs/realtime-analytics](../realtime-analytics/README.md)) → `deploy/alertmanager/alertmanager.yml` → e-mail through Mailpit.

| Rule | Severity | Meaning |
|---|---|---|
| ServiceDown | critical | a scrape target has not answered for 1 min |
| MessagesDeadLettered | warning | messages moved to a dead-letter queue in the last 10 min |
| DeadLetterQueueNotEmpty | warning | a `*.dlq` queue holds messages |
| OutboxNotDraining | warning | an outbox has had waiting messages for 5 min |
| RetrievalFailuresHigh | warning | more than 10 % of the jobs failed in 15 min |
| ServiceErrors | warning | a service answers > 0.1 requests/s with 5xx for 5 min |

Routing: grouped by alert and service; critical alerts are sent at once to `operators@` and `on-call@`, repeated
hourly; warnings after 10 s, repeated every 4 h; while `ServiceDown` fires for a service, its warnings are suppressed
(every scrape target, including the inference service and RabbitMQ, carries a `service` label for this). Resolved
alerts are sent as well (`send_resolved`; configured, not observed in the check). Checked on 5 December with the
Alertmanager 0.28.1 binary (SHA-256 of the release archive verified) and the native stack
([evidence/alerting.txt](evidence/alerting.txt)): `amtool check-config` and `promtool check rules` pass; stopping the
catalog produced the e-mail `[FIRING:1] ServiceDown catalog (… services critical)` to
`operators@exo.local, on-call@exo.local` in the test mail server. For a team, replace the receiver (e-mail, Telegram
or Slack webhook) and keep its credentials in secrets.

## CI and quality gates

`.github/workflows/ci.yml` runs on every push and pull request:

| Job | Gate |
|---|---|
| `node` | ESLint (0 errors), Prettier format check, build, workspace-sync coverage self-test, unit + `fast-check` tests, **lines ≥ 75 %** (`84 %` B / `78 %` F), `npm audit --audit-level=moderate` for `services` and `db`; uploads coverage & JUnit XML |
| `python` | pyflakes, unit + `Hypothesis` tests, **coverage ≥ 88 %** (`.coveragerc`, `branch = True`), `pip-audit`; uploads coverage & JUnit XML |
| `ml` | `pyflakes`, `exo_ml` unit & integration tests with **coverage ≥ 88 %**, model-bundle / DB-seed / inference-service SHA-256 and version sync check (`ml/scripts/check_model_sync.py`); uploads coverage & JUnit XML |
| `integration` | PostgreSQL 16, RabbitMQ 3.13.7, Redis 8.2.12 as service containers: roles, migrations, test data, `verify.sh`; unit + integration tests with **lines ≥ 84 %** (`85 %` B / `84 %` F); services started (`scripts/start-services.sh`); `scripts/e2e.sh`; HTTP contract test; AsyncAPI validation; uploads coverage & JUnit XML |
| `sonarcloud` | SonarCloud analysis with `sonar.qualitygate.wait=true`; runs when the repository secret `SONAR_TOKEN` exists (`sonar-project.properties`) |
| `containers` | `hadolint` on all 11 Dockerfiles, `scripts/check-containers.mjs` (148 checks across Dockerfiles, `.dockerignore`, 5 Compose combinations, cAdvisor/Grafana wiring, Redis non-root hardening, nginx JSON access logs and Trivy CI gate), `scripts/pin-digests.mjs --check` (24 pinned image references), `web/scripts/test-nginx-template.sh` (17 checks incl. JSON access logs) |
| `images` | builds 11 images via `scripts/build-images.sh`, scans all 11 for fixable `HIGH`/`CRITICAL` CVEs with pinned Trivy (`scripts/scan-images.sh`, `.trivyignore.yaml`), and pushes `ghcr.io/<owner>/exo-<name>:<VERSION>` and `:sha-<commit>` only on `main` after every upstream job and the CVE scan passed |

Integration tests (`*.int.test.ts`) start the real Nest application of a service in the test process (with the
services it calls) against the real database, broker and cache, and call it over HTTP; they run when
`INTEGRATION=1` and are skipped otherwise. The workflow file was checked with actionlint 1.7.12, and every action's
version and inputs against the action's own `action.yml` ([evidence/ci-static-check.txt](evidence/ci-static-check.txt)).
**The workflow runs green on GitHub Actions** (from `86e2a14` on 8 December through run `#34` on `9dabe41`, 30 December 2026, covering all 11 jobs in `ci.yml` plus the 3 jobs in `integrity.yml`; see [docs/cicd](../cicd/README.md) and [docs/testing/ci-artifacts.md](../testing/ci-artifacts.md)). The SonarCloud
organization and project keys in `sonar-project.properties` are the defaults SonarCloud gives an imported GitHub
repository; they are confirmed when the project is created.

## Test results

Local run of `bash scripts/check-all.sh` on 10 December 2026, repeated after the ML change set (cloud workspace, native stack: PostgreSQL 16.15,
RabbitMQ 3.12.1, Redis 7.0.15, Node.js 22.23, Python 3.13 — CI and the image use Python 3.12; fresh test data).
The files in [evidence/](evidence/) are the saved outputs of the 5–10 December back-end baseline; the resilience, Redis, password-reset, alerting and graceful-stop checks are from 5 December and were not repeated. *(Subsequent updates through 29 December 2026 added `services/analytics`, resolved all 16 ESLint `no-explicit-any` warnings via typed SQL row interfaces, `unknown`/`Envelope` message handlers, and test-helper ESLint scoping, and verified `services/` locally at **ESLint 0 errors / 0 warnings**, Prettier clean. Current coverage, 1 January 2027 on Node 22: **78.5 % of lines** in unit tests, **87.5 %** with integration tests; see [docs/testing/coverage.md](../testing/coverage.md).)*

| Check | Result | Evidence |
|---|---|---|
| ESLint (services) | 0 errors, 16 warnings (explicit `any` on SQL row types) | [check-all-summary.txt](evidence/check-all-summary.txt) |
| Node unit tests + coverage | 107 tests passed; lines 72.5 %, branches 88.5 %, functions 78.6 % | [coverage-node-unit.txt](evidence/coverage-node-unit.txt) |
| Python lint, unit tests + coverage | pyflakes clean; 65 tests passed; 92 % (statements and branches) | [coverage-python.txt](evidence/coverage-python.txt) |
| Dependency audits | `npm audit` services 0, db 0; `pip-audit` 0 | check-all summary |
| Database rules (`verify.sh`) | 39 / 39 | check-all summary |
| Node unit + integration tests + coverage | 107 + 16 tests passed; lines 86.9 %, branches 88.5 %, functions 89.8 % | [coverage-node-unit-and-integration.txt](evidence/coverage-node-unit-and-integration.txt) |
| End-to-end (`scripts/e2e.sh`) | 28 / 28 | check-all summary |
| HTTP contract test | 103 checks passed | check-all summary |
| AsyncAPI | valid (4 channels, 8 operations, 7 messages) | check-all summary |
| Resilience (`scripts/resilience.mjs`) | 11 / 11: worker, registry, retrieval and RabbitMQ stopped in turn; invalid command and invalid answer | [resilience.txt](evidence/resilience.txt) |
| Redis stopped | end-to-end 28 / 28; cache answers again after Redis is back | [redis-down.txt](evidence/redis-down.txt) |
| Password reset by e-mail | 202 → e-mail → 200; the same link again 400; sign-in with the new password 200 | [password-reset.txt](evidence/password-reset.txt) |
| Alerts | configuration valid; ServiceDown e-mail to both recipients | [alerting.txt](evidence/alerting.txt) |
| Graceful stop of the inference service | exit 0.2 s after SIGTERM, "worker stopped" logged | [inference-graceful-stop.txt](evidence/inference-graceful-stop.txt) |

Not run here (no Docker in the build environment): the images and `docker compose up`, and the Grafana, Loki, Jaeger,
Redis and Alertmanager containers (Redis 7.0 and the Alertmanager binary were run natively instead); the Compose
file was validated with `docker compose config`.

## Decisions

| Decision | Alternatives | Why |
|---|---|---|
| FastAPI + uvicorn for the inference service | Flask + gunicorn; keep `http.server` | The rubric forbids `http.server`; FastAPI validates with pydantic and generates OpenAPI, and its lifespan owns the worker thread |
| One process for API and worker | Two containers (API, worker) | One model in memory, one readiness that covers both; the model runs on one core (BA K1) |
| `ModelBackend` interface + registry | Load a model file directly in the worker | The ML criterion plugs in the trained model without touching the API or the messaging |
| Redis, cache-aside, fail-open | In-process maps (as before for model versions); Memcached | Shared by all replicas, TTL and delete per key, widely used; fail-open keeps the cache an optimisation, never a dependency |
| Alertmanager → e-mail (Mailpit locally) | Telegram/Slack webhook | Works without accounts or tokens in a local stack; the receiver is one block of configuration to change |
| Node.js built-in test coverage + own script | c8, nyc | c8 (also 10.x) pulls in `glob`/`minimatch` with moderate advisories; the built-in coverage needs no package; the script adds files no test loads as 0 % so the number is not inflated |
| In-process integration tests | Only the end-to-end script | Covers controllers, DTO validation, repositories and module wiring with real infrastructure, and counts towards coverage |
| NestJS 11 / TypeORM 1.1 / node-pg-migrate 9 | Stay on NestJS 10 and accept the advisories | The advisories had no fix on the old lines; all tests pass on the new versions |
| GitHub Container Registry | Docker Hub, Azure Container Registry | Same account as the repository, pushed with the workflow's own token (no stored secret); the Cloud deployment pulls the public GHCR images without a registry password, so ACR is not used (see [docs/cloud](../cloud/README.md#decisions)) |
| Inference API refuses bodies without `Content-Length` (411) | Read the body in chunks and count | The size is checked before anything is read; every client of this internal API sends the length |

## Known limitations

| Limitation | Impact | Plan |
|---|---|---|
| Default `MODEL_BACKEND=stub` in `.env.example` / CI integration suite | Automated e2e (`scripts/e2e.sh`) and OpenAPI contract tests use the 8-bin `demo-8` test fixture (`db/test-data/01_test_data.sql`) | Switch to `MODEL_BACKEND=surrogate` + `db/scripts/load-abc-model.sh` for 52-bin scientific retrievals (`surrogate-maf5-0.1.0`, active on Azure; see `docs/ml/README.md`) |
| Training runs are not orchestrated by the platform | Part of the application text for this criterion is not built | Training as reproducible scripts in `ml/`; optional live epoch streaming via `ml/exo_ml/telemetry.py` (`docs/realtime-analytics`) |
| SonarCloud needs the owner's sign-in and the `SONAR_TOKEN` secret | Until then the job prints that it was skipped | The student signs in with GitHub and sets the secret |
| `web/` and `docs/api/tools/` dependencies have audit findings (22 in `web/` on 1 January 2027 and 10 in `docs/api/tools/`, including dev tools) | Outside the back end; the web image ships only built static files | Upgrade in the front-end and documentation tooling (`docs/cicd` Limitation #9) |
| One RabbitMQ user for every service; outbox and inbox rows are never deleted | See `docs/architecture/README.md` | Per-service broker accounts and daily cleanup job (later work; base-image digest pinning was completed in Containerization) |

## Use of AI tools

Claude (Anthropic) wrote the code changes, tests, scripts and this document under the student's direction and ran
every check listed here; an independent AI review of the change set (read-only) was run and its findings were fixed
before submission; the student reviews, commits and defends the work. Every number above comes from a command run on
5 or 10 December 2026 (see Test results); the outputs are in [evidence/](evidence/), and `scripts/check-all.sh` reproduces the main ones.
