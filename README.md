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

## Status

Work in progress. This table is kept up to date.

| Part | State |
|---|---|
| Database: schemas, migrations, roles, test data, checks | Done, see [db/README.md](db/README.md) |
| Services: gateway, identity, catalog, retrieval, registry | Next |
| Inference service (Python) and the surrogate model | Planned |
| Evaluation service (calibration reports) | Planned |
| Web interface | Planned |

## Architecture in short

- **gateway**: single entry point; routing, token check, rate limiting.
- **identity**: users, roles, sign-in.
- **catalog**: datasets with licences and fixed splits; models and model versions.
- **retrieval**: spectrum upload and validation; retrieval jobs and batches.
- **registry**: results with provenance; search, sharing, export.
- **inference** (Python): runs the model.

Each service owns one PostgreSQL schema and logs in with its own database role.
Stack: Node.js and TypeScript (NestJS) for the services, Python for the model, PostgreSQL 16, Docker Compose.

## Repository layout

```
db/                  database: bootstrap, migrations, test data, checks, documentation
docker-compose.yml   local development stack
.env.example         names of the required environment variables (no real values)
```

## Quick start (database)

Requirements: Docker Desktop, Git.

```bash
cp .env.example .env                 # set your own passwords
docker compose up -d db
docker compose run --rm migrate
docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose run --rm dbtools bash db/scripts/verify.sh
```

Expected last line: `Passed: 39   Failed: 0`.

## Data and secrets

- No dataset files and no trained models are stored in this repository. The training data
  (Atmospheric Big Challenge database, CC BY 4.0; Ariel Data Challenge data, CC BY-NC 4.0 under the Kaggle
  competition rules) stay with their publishers and are never redistributed here.
- No passwords, keys or tokens are stored in this repository. Real values live in `.env`, which is ignored
  by Git; `.env.example` lists the variable names only.
- The test data in `db/test-data` are invented and are not scientific results.

## Use of AI tools

The author uses Claude (Anthropic) as an assistant in this project: for drafting code, SQL and documentation,
for running checks, and for review. The author decides the design, reviews every change before it is
committed, and is responsible for the content of this repository.
