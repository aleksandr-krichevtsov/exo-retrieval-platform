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
| Services: gateway, identity, catalog, retrieval, registry | Working; tests partly done, see [docs/architecture](docs/architecture/README.md) |
| Inference service | Stub with the final interface; the surrogate model is not trained yet |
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
- **inference** (Python): runs the model; at present a stub that returns marked placeholders.

Each service owns one PostgreSQL schema and logs in with its own database role.
Stack: Node.js and TypeScript (NestJS) for the services, Python for the model, PostgreSQL 16, Docker Compose.
Web interface: React, TypeScript, Vite, served by nginx.

## Repository layout

```
db/                  database: bootstrap, migrations, test data, checks, documentation
services/            gateway, identity, catalog, retrieval, registry, inference stub, shared infrastructure code
web/                 web interface (React single-page application)
docs/architecture/   architecture, decomposition, communication, deployment, test state
docs/api/            API documentation: reference (OpenAPI), guides, examples, schemas, tools
docs/ux/             UX design specification and design tokens
docs/frontend/       web interface: architecture, user flows, stack, tests
docs/adaptive/       Adaptive UI: specification (PDF), breakpoints, screenshots, checks
scripts/e2e.sh       end-to-end check through the gateway
docker-compose.yml   local stack
.env.example         names of the required environment variables (no real values)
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
until curl -s http://localhost:8080/health/ready | grep -q '"status":"ok"'; do sleep 2; done   # wait until every service is ready
bash scripts/e2e.sh http://localhost:8080                       # expected: Passed: 28   Failed: 0
```

The web interface is then at `http://localhost:8081` (its design system at `http://localhost:8081/design-system`); password-reset e-mails arrive in the local Mailpit inbox at
`http://localhost:8025` (nothing is sent outside your computer).
The API is available at `http://localhost:8080/api/<service>/...`; each service's API description is at
`http://localhost:8080/api/<service>/docs`. Test users (password `Test-password-1`): `tom.novak@example.org`
(researcher), `anna.weber@example.org` (curator), `admin@example.org` (administrator).

## Data and secrets

- No dataset files and no trained models are stored in this repository. The training data
  (Atmospheric Big Challenge database, CC BY 4.0; Ariel Data Challenge data, CC BY-NC 4.0 under the Kaggle
  competition rules) stay with their publishers and are never redistributed here.
- No real passwords, keys or tokens are stored in this repository. The passwords in it belong to invented accounts
  that exist only in a local sandbox (the test users, the end-to-end test account, example accounts of the API
  documentation) or are deliberately wrong ones used in tests.
- The test data in `db/test-data` are invented and are not scientific results.

## Licence

No licence has been chosen yet for the project's own code, so the default applies (all rights reserved by the author).
Third-party code stored in this repository and its licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Use of AI tools

The author uses Claude (Anthropic) as an assistant in this project: for drafting code, SQL and documentation,
for running checks, and for review. The author decides the design, reviews every change before it is
committed, and is responsible for the content of this repository.
