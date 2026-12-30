# exo-retrieval-platform

[![CI](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml)
[![Integrity](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml)

Platform for fast, traceable retrieval of exoplanet atmospheric parameters from transit spectra.

Bachelor's diploma project (European Humanities University, Bachelor of Computer Science).
Topic: *Neural Surrogate Models for Exoplanet Atmospheric Retrieval from Transit Spectra:
A Comparison with Classical Bayesian Inference.*
Author: Aleksandr Krichevtsov. Supervisor: Vasili Braga.

## What the platform does

A researcher uploads a transit spectrum. A neural surrogate model returns the atmospheric parameters with
credible intervals and a reliability flag in about a second, instead of minutes to hours of classical
nested sampling. Every result is stored with its provenance (spectrum, model version, training data,
software version), can be shared with a registry, and can be exported in a form ready for publication.

The platform is non-commercial and is trained on simulated data. It does not replace nested sampling:
flagged results come with a recommendation to run the full classical retrieval.

Documentation site (GitHub Pages, published from the `docs` folder): https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/

## Status

Work in progress. This table is kept up to date.

| Part | State |
|---|---|
| Database: schemas, migrations, roles, test data, checks | Done, see [db/README.md](db/README.md) |
| Services: gateway, identity, catalog, retrieval, registry, inference (+ optional analytics, assistant) | Working: REST between services, work through RabbitMQ (outbox, retries, dead letters), Redis cache, tracing, central logs, metrics, 14 alert rules by e-mail (Alertmanager); ESLint 0 errors / 0 warnings, unit (`79.0 %` lines, gate `≥ 75 %`) and integration (`86.9 %` lines, gate `≥ 84 %`) tests with coverage gates; CI green on GitHub Actions through run `#34` (`9dabe41`) and deployed on Azure since 19 December 2026; see [docs/architecture](docs/architecture/README.md) and [docs/backend](docs/backend/README.md) |
| Inference model (Machine Learning) | Done: 5-flow Conditional Masked Autoregressive Flow ensemble (`surrogate-maf5-0.1.0`) trained on the 52-bin ABC database with Optuna HPO, MLflow tracking, OOD reliability flag, SHAP attribution and pure-NumPy runtime behind `ModelBackend` (`MODEL_BACKEND=surrogate`; `stub` kept as the default for the 8-bin test fixture); see [docs/ml](docs/ml/README.md) |
| Cryptography (integrity and authenticity) | Done, with the publisher's active **production key** (`kid` `1ad34b6f7dc6d65a…`, created `2026-12-11T16:02:05Z`; initial demo key `e5f6ca2d…` retired `2026-12-11T16:06:14Z`): SHA-256 manifests, model pin in the inference service, hash-chained experiment log, Ed25519 signatures of published results (DSSE) with Python and Node.js verifiers (`--require-purpose production` passes on all committed artefacts); see [docs/cryptography](docs/cryptography/README.md) |
| Containerization | Done: multi-stage non-root Dockerfiles on shared `exo/node-base` (`node:22.24.0-trixie-slim`, runtime `npm` stripped), `nginx/nginx-unprivileged:1.30.9-alpine-slim` with JSON access logs, `24/24` `@sha256`-pinned images, Compose base + dev/debug/test/prod with `0700` Docker secrets, non-root hardened Redis (`999:1000`), cAdvisor → Prometheus → Grafana container panels, pinned Trivy CVE gate in CI `images`, one-command `scripts/stack-up.sh` (`148/148` static checks, `hadolint` `11/11`, Trivy `11/11` PASS with `0` fixable HIGH/CRITICAL CVEs in `docs/containerization/evidence/trivy-scan-2026-12-30.md`, live 19-container Compose + `e2e.sh` `28/28` verified; `69/69` baseline runtime metrics, freeze re-run with uncompressed sizes scheduled in F1); see [docs/containerization](docs/containerization/README.md) |
| Production deployment (cloud, public URL) and CI/CD | **Deployed on 19 December 2026** and kept up until the final defense (public URL in [docs/cloud](docs/cloud/README.md)): Azure Container Apps (eleven apps, the AI assistant and the real-time analytics included) + PostgreSQL Flexible Server + Blob Storage + Key Vault + Azure Monitor from Bicep (`infra/`), deployment pipeline with OIDC, manual approval and automatic rollback (`.github/workflows/cd.yml`); tested without Azure (Bicep compile and lint, 99 script checks with a fake Azure CLI, 17 database checks) and on Azure (successful approved releases, a refused bad release, two fault tests, full smoke test through the public URL; KPI K1 4.3 min for 1,000 spectra (with `inference` at one vCPU) and K4 95.5 %, both met on 24 December 2026; evidence in `docs/cloud/evidence` and `docs/cicd/evidence`); see [docs/cloud](docs/cloud/README.md) and [docs/cicd](docs/cicd/README.md) |
| AI assistant | Implemented and checked locally (161 service tests, 91 % coverage, 148 container static checks, 121 web Vitest tests, 6/6 assistant Playwright E2E tests, `exo/assistant:0.1.0` and `exo/web:0.1.0` built and healthy in Docker Compose with gateway `/health/ready` → `"assistant":"ok"`; `DEF-035` restart embedder fix and grouped `[S1, S2]` citation chips added 29 December 2026; multimodal PNG/JPEG image input ≤ 2 MB added 30 December 2026, request-scoped / not stored; audio not planned) and against the live Gemini API: web page, FastAPI service, RAG over 86 documents (about 612 pages in the current snapshot: 79 platform docs/logs + 7 CC BY methods papers, 118 PDF pages), six read-only tools, model fallback, injection protection (text and untrusted image content), limits, metrics. Live API results: model check passed, 15/15 text/tool dialog checks met with zero cut-offs on 25 December 2026 (`docs/ai-assistant/evidence/dialogs-gemini.md`, 6.0–30.3 s per turn; 15 December run met 12/15 with factual errors in D05 and D02), 2/2 multimodal image dialogs met on 30 December 2026 (`docs/ai-assistant/evidence/dialog-image-gemini.md`, PNG spectrum/posterior plot 10.3 s and JPEG stub result screenshot 5.9 s), 12-user load test 36/36 HTTP 200 with p95 13.03 s (**10 s limit not met**, pre-patch-4). Remaining gaps: Gemini-embedding eval stopped on quota, Grafana/`promtool` not inspected live; deployed to Azure with the platform on 19 December 2026 (its API answers through the public gateway; live dialogs in the cloud not recorded). See [docs/ai-assistant](docs/ai-assistant/README.md) |
| Testing (Automated tests & Qualitative/Quantitative QA) | Done (Cycle 6, 30 December 2026): modular documentation guide ([docs/testing](docs/testing/README.md)) split into focused sections covering Criteria 16 & 17 — **`1,472 / 1,472` passing automated checks (`100.0 %`)** across 25 suites (`1,027` local across 12 suites + `445` CI/stack reference across 13 suites), code coverage `79.0 %`–`97.0 %` across all 7 gated suites clearing tightened CI thresholds (`75/84/88/88/86/88/94 %`, `web/` all `web/src/` **`95.4 %`** / core `93.5 %`) with workspace-sync guard and empirical scaling proof (`scripts/prove-coverage-scaling.mjs`), `fast-check` v4 + `Hypothesis` 6.179 property tests, targeted mutation check (`23/24` = `95.8 %` raw / `100 %` non-equivalent + empirical StrykerJS 10.3.0 trial), CI JUnit XML / failure coverage / Playwright HTML & retried traces (`retention-days: 90`), UML job state machine verified line-by-line against SQL guards, load & rate-limit stress benchmarks (`509.5 req/s` gateway, 52-bin Surrogate `322 ms` 1-VU p50 + k6 script), live Newman (`11/11`, `21/21`), 42-case RTM (`17 PASS / 7 PARTIAL / 6 NOT EXECUTED` after 24 Dec live Azure K1 `4.3 min` & K4 `95.5 %`), 39-defect register across 6 cycles (**`38/39` fixed = `97.4 %`**, **`0` Critical / `0` High open**), and qualitative exploratory (`ET-01`–`ET-06`), heuristic and cognitive audits. See [Tests and coverage](#tests-and-coverage) and [docs/testing](docs/testing/README.md) |
| Real-time Analytics (Criterion 9) | Done (in `main`; CI green on `2d551ff` and `22d905f`, runs #13 and #15; deployed to Azure on 19 December 2026, where one stream stayed open 15.6 minutes without a reconnect): dedicated isolated stream-processing service (`services/analytics`) consuming 8 real domain event types from RabbitMQ `exo.events` (queue `analytics.pipeline-events`, incl. additive `JobQueued` and opt-in real ML epoch progress `TrainingEpochReported` via `ml/exo_ml/telemetry.py` wired into `ml/scripts/run_experiments.py`), ingestion-boundary PII anonymization (`HMAC-SHA-256` `anon_<12hex>`, **0 leaks** across 139.3 MB of SSE traffic), sliding-window aggregates (`1m`/`5m`/`15m`, `10s`/`30s` buckets, nearest-rank `p50`/`p95`, queue depth, OOD & failure rates), Redis `ZSET` + Pub/Sub horizontal fan-out (with fail-open fallback), authenticated REST snapshot + SSE streaming via Gateway (`/api/analytics`) & `web/nginx.conf`, dynamic live React `/analytics` dashboard with disconnect banner & automatic exponential-backoff reconnect. Verified locally: Node services **78.7 %** lines, web **94.3 %** all `web/src/` (`analytics.tsx` **97.4 %**), Playwright **114 passed / 0 failed** (68/68 WCAG 2.1 AA `axe-core` checks), container checks **140/140**, and real Gateway + Analytics SSE fan-out benchmark up to **50 concurrent clients** (**p50 = 34.99 ms, p95 = 55.13 ms, max = 61.74 ms ≤ 2,000 ms target**, reconnect resync **4.95 ms**). See [Real-time analytics](#real-time-analytics) and [docs/realtime-analytics](docs/realtime-analytics/README.md) |
| Evaluation service (calibration reports) | Planned |
| UX design specification | Done, see [docs/ux](docs/ux/ux-specification.pdf) |
| Web interface | Working (17 routes incl. `/assistant` and `/analytics`; 121 Vitest tests, `95.36 %` lines all `web/src/`): sign-in and password reset, retrieval of one spectrum and batches (with clear notice when every spectrum is already processed), results, registry with sorting, filter-preserving Back navigation, and export (marking stub outputs as demonstration values), reports, models and data, public result page; see [docs/frontend](docs/frontend/README.md) |
| API documentation | Done: OpenAPI reference with recorded examples, guides, tutorial, lint and contract test; see [docs/api](docs/api/README.md) |
| Adaptive UI | Done: phone, tablet, desktop, watch, QHD, 4K and ultrawide; display settings; design system page. Not tried on real devices: the foldable layout and the on-screen keyboard fallback. See [docs/adaptive](docs/adaptive/README.md) |

## Architecture in short

- **gateway**: single entry point; routing, token check, rate limiting.
- **identity**: users, roles, sign-in.
- **catalog**: datasets with licences and fixed splits; models and model versions.
- **retrieval**: spectrum upload and validation; retrieval jobs and batches.
- **registry**: results with provenance; search, sharing, export.
- **analytics** (Node.js/NestJS; optional route `/api/analytics`): real-time stream processor consuming RabbitMQ `exo.events` (queue `analytics.pipeline-events`), masking PII at ingestion (`anon_<12hex>`), computing `1m`/`5m`/`15m` sliding-window aggregates with Redis `ZSET` + Pub/Sub fan-out, and pushing live Server-Sent Events to `/analytics`.
- **assistant** (Python, FastAPI; optional): answers questions about methods and the user's own results from a knowledge base and read-only tools through the gateway, with Gemini as the language model; reached at `/api/assistant`.
- **inference** (Python, FastAPI): takes work from RabbitMQ and runs the selected `ModelBackend` (`MODEL_BACKEND=surrogate`
  loads the trained 52-bin ABC flow ensemble; `MODEL_BACKEND=stub` serves deterministic marked placeholders for the 8-bin test suite).

Each service owns one PostgreSQL schema and logs in with its own database role. Questions that need an answer at once
go over REST; the work of a retrieval moves as messages through RabbitMQ.
Stack: Node.js and TypeScript (NestJS) for the services, Python (FastAPI) for the model, PostgreSQL 16, RabbitMQ,
Redis, OpenTelemetry with Jaeger, Prometheus with Alertmanager, Loki and Grafana, Docker Compose, GitHub Actions.
Web interface: React, TypeScript, Vite, served by nginx.

## Repository layout

```
db/                  database: bootstrap, migrations, test data, ABC 52-bin seed, checks, documentation
ml/                  Machine Learning pipeline: ABC data preparation, M0-M4 models, Optuna HPO, MLflow, SHAP, CLI, demo app
services/            gateway, identity, catalog, retrieval, registry, analytics (real-time streaming), inference worker, AI assistant, shared infrastructure code
deploy/              configuration of RabbitMQ, Prometheus (alert rules), Alertmanager and Grafana (data sources, dashboard)
web/                 web interface (React single-page application)
docs/architecture/   architecture, decomposition, communication, deployment, test state
docs/backend/        Back-end criterion: claimed → where → how to check, cache, alerts, CI, test results
docs/ml/             Machine Learning criterion: experiment report, model card, dataset audit, evidence JSONs, figures
docs/api/            API documentation: reference (OpenAPI), guides, examples, schemas, tools
docs/ux/             UX design specification and design tokens
docs/frontend/       web interface: architecture, user flows, stack, tests
docs/ai-assistant/   AI assistant criterion: requirement table, prompts, security, evaluation, evidence
docs/testing/        Testing criteria (16 & 17): short guide + 11 section docs (strategy, coverage, CI artifacts, state machine, advanced checks, metrics, rubric) + RTM, qualitative audit, report, charts, Postman collection, JSON evidence
docs/realtime-analytics/  Real-time Analytics criterion (9): claimed → where → how to check, 3-layer architecture diagrams, tech choices, scaling, PII/RBAC security, benchmark evidence
docs/adaptive/       Adaptive UI: specification (PDF), breakpoints, screenshots, checks
tests/load/          k6 load & rate-limit burst test script for the gateway
scripts/check-all.sh every back-end check from fresh test data (summary table); start-services.sh / stop-services.sh; collect-test-metrics.mjs, mutation-check.mjs, load-test-platform.mjs, make-testing-charts.py
.github/workflows/   CI: lint, tests with coverage gates, audits, integration and end-to-end tests, images to GHCR; CD to Azure (`cd.yml`); uptime check
scripts/e2e.sh       end-to-end check through the gateway
scripts/resilience.mjs  failure check: worker, registry, retrieval and RabbitMQ stopped in turn; invalid messages
docker-compose.yml   base of the stack (images, networks, limits, healthchecks; no secrets, no ports)
docker-compose.{override,debug,test,prod}.yml   development (loaded automatically), debugger, throw-away test stack, production with Docker secrets
integrity/           Cryptography component: hashes, manifests, hash-chained log, Ed25519 signatures, verifiers, tests, measurement scripts
docs/cryptography/   Cryptography criterion: claimed → where → how to check, threat model, report (Markdown and PDF), diagrams, evidence
docs/containerization/  Containerization criterion: claimed → where → how to check, images, containers, metrics
docs/cloud/         Cloud criterion: architecture, deployment steps, security, cost, fault-tolerance test
docs/cicd/          CI/CD criterion: pipelines, rollback, evidence of successful and failing runs
infra/              Bicep templates and the deployment scripts for Azure (see docs/cloud)
.env.example         names of the required environment variables (no real values)
LICENSE              MIT License of the project
THIRD_PARTY_NOTICES.md  licences of third-party code stored in the repository
```

## Quick start

Requirements: Docker Desktop, Git, Node.js (for the end-to-end script).

```bash
cp .env.example .env                 # set your own passwords and secrets
bash scripts/stack-up.sh --build     # one-command start: db -> migrate -> test data (if empty) -> full stack
bash scripts/e2e.sh http://localhost:8080                       # expected: Passed: 28   Failed: 0
```

Or run the explicit start sequence step by step (for example to verify database rules before starting the services):

```bash
docker compose up -d --wait db
docker compose run --rm migrate
docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose run --rm dbtools bash db/scripts/verify.sh       # expected: Passed: 39   Failed: 0
docker compose up -d --build --wait
bash scripts/e2e.sh http://localhost:8080                       # expected: Passed: 28   Failed: 0
```

The web interface is then at `http://localhost:8081` (its design system at `http://localhost:8081/design-system`); password-reset e-mails arrive in the local Mailpit inbox at
`http://localhost:8025` (nothing is sent outside your computer).
The API is available at `http://localhost:8080/api/<service>/...`; each service's API description is at
`http://localhost:8080/api/<service>/docs`. Test users (password `Test-password-1`): `tom.novak@example.org`
(researcher), `anna.weber@example.org` (curator), `admin@example.org` (administrator).

Operations (all on `127.0.0.1`): Grafana `http://localhost:3000` (user `admin`, password `GRAFANA_ADMIN_PASSWORD`;
dashboard "Exo Retrieval — overview", logs in Explore → Loki), Jaeger `http://localhost:16686` (traces), Prometheus
`http://localhost:9090` (metrics, alert rules), Alertmanager `http://localhost:9093` (alert e-mails arrive in Mailpit),
RabbitMQ `http://localhost:15672` (user `exo`, password `RABBITMQ_PASSWORD`; queues and dead-letter queues). Failure check:
`RABBITMQ_PASSWORD=<from .env> node scripts/resilience.mjs` (expected: `Passed: 11   Failed: 0`).

## Real-time analytics

Full rubric traceability (Minimum 5 pts, Maximum 10 pts, General Restrictions), Mermaid architecture diagrams, technology justifications, scaling & backpressure strategy, PII/RBAC proofs, and measured latency benchmarks live in [docs/realtime-analytics/README.md](docs/realtime-analytics/README.md).

- **Where it is implemented:** `services/analytics/` (isolated 3-layer NestJS service: `anonymizer.ts`, `processor.ts`, `redis-store.ts`, `stream-hub.ts`, `analytics.service.ts`, `analytics.controller.ts`), `services/common/contracts/{JobQueued,TrainingEpochReported}.schema.json`, `services/retrieval/` (`JobQueued` outbox event), `ml/exo_ml/telemetry.py` (opt-in real ML training epoch hook), `services/gateway/` & `web/nginx.conf` (`/api/analytics/` SSE streaming), and `web/src/{api/analytics.ts,features/analytics/,pages/analytics.tsx}` (`/analytics` live dashboard).
- **How to verify:**
  - Unit tests & coverage: `(cd services && npm run lint && npm run format:check && npm run coverage)` and `(cd web && npm run coverage && npm run test:e2e)`
  - Empirical 1–50 client SSE latency, PII audit & reconnect resync benchmark: `node scripts/realtime-analytics-bench.mjs --write` (evidence: [docs/realtime-analytics/evidence/benchmark-results.md](docs/realtime-analytics/evidence/benchmark-results.md))
  - Live Docker Compose stack: `docker compose up -d --build`, then open `http://localhost:8081/analytics` or run `node scripts/realtime-analytics-bench.mjs --live-url http://localhost:8080`.

## Tests and coverage

Full testing guide, strategy decisions, coverage scaling proof, CI artifacts, UML state machine, rubric traceability (Criteria 16 & 17), 42-case RTM, defect register, and visualisations live in [docs/testing/README.md](docs/testing/README.md).

### How to run tests locally

```bash
# Run all 12 offline automated suites and refresh docs/testing/evidence/metrics-summary.json:
node scripts/collect-test-metrics.mjs --write

# Unit tests with tightened coverage gates (each fails if below its threshold):
(cd services && npm run lint && npm run format:check && npm run build && node --test scripts/coverage.test.mjs && npm run coverage)   # Node services (lines >= 75 %, branches >= 80 %, functions >= 72 %)
(cd web && npm run lint && npx prettier --check . && npm run coverage)                                                                 # Web frontend all web/src/ & core (lines >= 88 %, branches/functions >= 80 %)
(cd services/inference && .venv/bin/python -m coverage run -m unittest && .venv/bin/python -m coverage report)                         # >= 88 %
(cd services/assistant && .venv/bin/python -m coverage run -m unittest discover -s tests -t . && .venv/bin/python -m coverage report)  # >= 86 %
(cd ml && .venv/bin/python -m coverage run -m unittest discover -s tests && .venv/bin/python -m coverage report)                       # >= 88 %
(cd integrity && .venv/bin/python -m coverage run --branch --source=exo_integrity -m pytest tests -q && .venv/bin/python -m coverage report --fail-under=94 && node --test verify/verify.test.mjs)

# UI E2E + WCAG 2.1 AA accessibility (Playwright Page Objects + 68 axe-core checks):
(cd web && npm run build && npm run test:e2e)

# On-demand checks (not CI jobs): scaling proof, mutation testing, load/rate-limit benchmarks, container & link checks:
node scripts/prove-coverage-scaling.mjs --write
node scripts/mutation-check.mjs --write
node scripts/load-test-platform.mjs --write
node scripts/check-containers.mjs && node scripts/pin-digests.mjs --check && node scripts/check-testing-links.mjs

# Full integration stack (real PostgreSQL, RabbitMQ, Redis: verify.sh, *.int.test.ts, e2e.sh, OpenAPI/AsyncAPI contracts):
bash scripts/check-all.sh
```

On Windows PowerShell, replace `.venv/bin/python` with `.venv\Scripts\python.exe`.

### Where to inspect coverage and test artifacts

| Subsystem | Tool & CI gate | Local report path | GitHub Actions CI artifacts (90-day retention) |
|---|---|---|---|
| `services/` (Node unit / unit + integration) | `node:test` + `fast-check` + V8 LCOV (`>= 75 %` unit / `>= 84 %` unit+int) | `services/coverage/{summary.txt,lcov.info,junit.xml}` | `coverage-node-unit`, `junit-node-unit`, `coverage-node-all`, `junit-node-all` |
| `web/` (React/TS frontend) | Vitest + `@vitest/coverage-v8` (`>= 88 %` all `web/src/` and core) + Playwright | `web/coverage/{summary.txt,lcov.info,junit.xml}`, `web/playwright-report/` | `coverage-web`, `junit-web-vitest`, `junit-web-playwright`, `playwright-report`, `playwright-traces` |
| `services/inference/` (Python FastAPI) | `unittest` + `Hypothesis` + `coverage.py` (`>= 88 %`) | `services/inference/{coverage.xml,junit.xml}` | `coverage-python`, `junit-python` |
| `services/assistant/` (Python RAG) | `unittest` + `coverage.py` (`>= 86 %`) | `services/assistant/{coverage.xml,junit.xml}` | `coverage-assistant`, `junit-assistant` |
| `ml/` (`exo_ml`) | `unittest` + `coverage.py` (`>= 88 %`) | `ml/{coverage.xml,junit.xml}` | `coverage-ml`, `junit-ml` |
| `integrity/` (`exo_integrity`) | `pytest` + `coverage.py --branch` (`>= 94 %`) + Node vectors | `integrity/{coverage.xml,junit.xml}` | `coverage-integrity`, `junit-integrity-python`, `junit-integrity-node` (`integrity.yml`) |
| Consolidated metrics & charts | `scripts/collect-test-metrics.mjs` + `scripts/make-testing-charts.py` | [docs/testing/metrics.md](docs/testing/metrics.md), [docs/testing/evidence/metrics-summary.json](docs/testing/evidence/metrics-summary.json), [docs/testing/figures/fig1_coverage_by_component.png](docs/testing/figures/fig1_coverage_by_component.png) | All runs and artifacts under [GitHub Actions](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions) (guide: [docs/testing/ci-artifacts.md](docs/testing/ci-artifacts.md)) |

## Data and secrets

- No dataset files and no restricted (ADC) models are stored in this repository. The training data
  (Atmospheric Big Challenge database, CC BY 4.0; Ariel Data Challenge data, CC BY-NC 4.0 under the Kaggle
  competition rules) stay with their publishers and are never redistributed here. Only the compact exported stage-2
  runtime bundle trained on CC BY 4.0 ABC data (`services/inference/models/surrogate-abc-v1.npz`) is included so
  CPU container inference is reproducible out of the box.
- No real passwords, keys or tokens are stored in this repository. The passwords in it belong to invented accounts
  that exist only in a local sandbox (the test users, the end-to-end test account, example accounts of the API
  documentation), are deliberately wrong ones used in tests, or are throwaway values for the temporary containers of
  the CI workflow.
- The test data in `db/test-data` are invented and are not scientific results.

## Licence

The project's own code and documentation are under the [MIT License](LICENSE). Third-party code stored in this
repository keeps its own licence: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Datasets are not part of the
repository and keep their publishers' terms (see above).

## Use of AI tools

The author uses Claude (Anthropic) and Antigravity (Google) as AI assistants in this project: for drafting code, SQL and documentation,
for running checks, and for review. The author decides the design, reviews every change before it is
committed, and is responsible for the content of this repository.
