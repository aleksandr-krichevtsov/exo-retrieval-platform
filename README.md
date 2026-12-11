# exo-retrieval-platform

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
| Services: gateway, identity, catalog, retrieval, registry, inference | Working: REST between services, work through RabbitMQ (outbox, retries, dead letters), Redis cache, tracing, central logs, metrics, alerts by e-mail (Alertmanager); unit and integration tests with coverage gates; CI workflow (green on GitHub Actions for `86e2a14`); see [docs/architecture](docs/architecture/README.md) and [docs/backend](docs/backend/README.md) |
| Inference model (Machine Learning) | Done: 5-flow Conditional Masked Autoregressive Flow ensemble (`surrogate-maf5-0.1.0`) trained on the 52-bin ABC database with Optuna HPO, MLflow tracking, OOD reliability flag, SHAP attribution and pure-NumPy runtime behind `ModelBackend` (`MODEL_BACKEND=surrogate`; `stub` kept as the default for the 8-bin test fixture); see [docs/ml](docs/ml/README.md) |
| Containerization | Done: Dockerfile per service (multi-stage, non-root, shared `node-base` image, `@sha256`-pinned base images), `.dockerignore`, Compose base + dev/debug/test/prod files, Docker secrets, limits, healthchecks, verified with Docker (120/120 static checks, 69/69 runtime metrics); see [docs/containerization](docs/containerization/README.md) |
| Production deployment (cloud, public URL) | Planned (criterion Cloud) |
| Evaluation service (calibration reports) | Planned |
| UX design specification | Done, see [docs/ux](docs/ux/ux-specification.pdf) |
| Web interface | Working: sign-in and password reset, retrieval of one spectrum and batches, results, registry with export, reports, models and data, public result page; see [docs/frontend](docs/frontend/README.md) |
| API documentation | Done: OpenAPI reference with recorded examples, guides, tutorial, lint and contract test; see [docs/api](docs/api/README.md) |
| Adaptive UI | Done: phone, tablet, desktop, watch, QHD, 4K and ultrawide; display settings; design system page. Not tried on real devices: the foldable layout and the on-screen keyboard fallback. See [docs/adaptive](docs/adaptive/README.md) |

## Architecture in short

- **gateway**: single entry point; routing, token check, rate limiting.
- **identity**: users, roles, sign-in.
- **catalog**: datasets with licences and fixed splits; models and model versions.
- **retrieval**: spectrum upload and validation; retrieval jobs and batches.
- **registry**: results with provenance; search, sharing, export.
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
services/            gateway, identity, catalog, retrieval, registry, inference worker, shared infrastructure code
deploy/              configuration of RabbitMQ, Prometheus (alert rules), Alertmanager and Grafana (data sources, dashboard)
web/                 web interface (React single-page application)
docs/architecture/   architecture, decomposition, communication, deployment, test state
docs/backend/        Back-end criterion: claimed → where → how to check, cache, alerts, CI, test results
docs/ml/             Machine Learning criterion: experiment report, model card, dataset audit, evidence JSONs, figures
docs/api/            API documentation: reference (OpenAPI), guides, examples, schemas, tools
docs/ux/             UX design specification and design tokens
docs/frontend/       web interface: architecture, user flows, stack, tests
docs/adaptive/       Adaptive UI: specification (PDF), breakpoints, screenshots, checks
scripts/check-all.sh every back-end check from fresh test data (summary table); start-services.sh / stop-services.sh
.github/workflows/   CI: lint, tests with coverage gates, audits, integration and end-to-end tests, images to GHCR
scripts/e2e.sh       end-to-end check through the gateway
scripts/resilience.mjs  failure check: worker, registry, retrieval and RabbitMQ stopped in turn; invalid messages
docker-compose.yml   base of the stack (images, networks, limits, healthchecks; no secrets, no ports)
docker-compose.{override,debug,test,prod}.yml   development (loaded automatically), debugger, throw-away test stack, production with Docker secrets
docs/containerization/  Containerization criterion: claimed → where → how to check, images, containers, metrics
.env.example         names of the required environment variables (no real values)
LICENSE              MIT License of the project
THIRD_PARTY_NOTICES.md  licences of third-party code stored in the repository
```

## Quick start

Requirements: Docker Desktop, Git, Node.js (for the end-to-end script).

```bash
cp .env.example .env                 # set your own passwords and secrets
docker compose up -d db
docker compose run --rm migrate
docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose run --rm dbtools bash db/scripts/verify.sh       # expected: Passed: 39   Failed: 0
docker compose up -d --build
until curl -s http://localhost:8080/health/ready | grep -q '"status":"ok"'; do sleep 2; done   # wait until the services behind the gateway are ready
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
