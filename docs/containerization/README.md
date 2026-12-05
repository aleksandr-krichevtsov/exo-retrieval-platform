# Containerization (criterion 14)

**Status:** files written and checked statically (120 automatic checks, hadolint, `docker compose config` for five combinations); **the images have not been built and the stack has not been started with Docker yet**: the build environment of the author's assistant has no Docker daemon. Everything that needs a running Docker is marked ⚠️ and is closed by two commands on a computer with Docker ([Measure and verify](#measure-and-verify)). · **Date:** 5 December 2026 · **Scope:** `services/*/Dockerfile`, `services/base/`, `web/Dockerfile`, `db/Dockerfile`, the five `docker-compose*.yml` files, `.dockerignore` files, `scripts/` (build, pin, clean, measure, check), the `images` and `containers` jobs of `.github/workflows/ci.yml`.

Exo Retrieval is delivered as nine container images and run as sixteen containers (eleven without the observability tools in the test stack). The aim of the containerization is that the same system starts from a clean clone with one command, runs with the least privilege that works, survives the failure of one part, and can be rebuilt quickly after a code change. This document shows how the setup meets the Containerization rubric and how to check each point.

## Context

Archives and researchers run the platform on their own servers (BA: stakeholders, NFR availability and security). A container image is the unit they receive, so it must be small enough to pull, contain no secret, run without root, say how healthy it is, and stay inside a memory budget so that a modest machine can host the whole stack. The operator needs one set of files for development, debugging, tests and production without copying configuration between them.

## Claimed → where → how to check

"Check" commands run from the repository root. `check-containers` means `node scripts/check-containers.mjs` (no Docker daemon needed; 120 checks, ends with `Passed: N  Failed: M`). `metrics` means the file `docs/containerization/evidence/container-metrics-<date>.md` that `node scripts/container-metrics.mjs` writes on a computer with Docker (the only source of every measured number; it does not exist in the repository until the author has run it). ✅ checked without Docker, ⚠️ needs Docker.

### Minimum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Separate Dockerfile for every service | ✅ | `services/{identity,catalog,retrieval,registry,gateway}/Dockerfile`, `services/inference/Dockerfile`, `web/Dockerfile`, `db/Dockerfile`, plus `services/base/Dockerfile` | `check-containers`, section "Dockerfile" |
| Correct layer order (dependencies before code) | ✅ | every Dockerfile copies only package files, installs, then copies sources | read the Dockerfiles; [layer cache](#layer-cache-strategy); ⚠️ `metrics` "rebuild after a one-line change" |
| `.dockerignore` for every build context | ✅ | `services/.dockerignore`, `services/inference/.dockerignore` (allow-list), `web/.dockerignore`, `db/.dockerignore` | `check-containers` ("build context has a .dockerignore") |
| Settings through ENV, not baked in | ✅ | `ENV SERVICE`/`PORT` in the image; everything else from Compose `environment:` and `.env` | [ENV variables](#env-variables); `check-containers` ("no secret in ENV or ARG") |
| Volumes for persistent data | ✅ | `exo-db-data`, `exo-rabbitmq-data`, `exo-prometheus-data` | `check-containers` ("persistent data has named volumes"); ⚠️ `docker volume ls` after `up` |
| `EXPOSE` for every service port | ✅ | every service and web Dockerfile | `check-containers` ("declares EXPOSE") |
| Image size: backend < 1 GB, frontend < 500 MB | ⚠️ | all images | `metrics`, section "size" (the script marks FAIL above the limit) |
| Package-manager caches do not stay in layers | ✅ | BuildKit cache mounts for npm and pip; `PYTHONDONTWRITEBYTECODE`; multi-stage builds | `check-containers` ("dependency installs use a cache mount") |
| Multi-stage builds | ✅ | build stage + runtime stage in service, web and inference images; shared base image for the Node services | `check-containers` ("multi-stage or based on a shared image") |
| No secret in an image | ✅ | secrets exist only as mounted files (production) or `.env` values (development); no build context contains `secrets/` (all four contexts are sub-folders of the repository), and the web and db `.dockerignore` files list `.env` explicitly | `check-containers`; ⚠️ `docker history --no-trunc exo/identity:0.1.0` shows no secret |
| Non-root user | ✅ | `USER 1000:1000` (Node), `65534:65534` (inference), `101:101` (web), `1000:1000` (migrate) | `check-containers` ("runs as a numeric non-root user"); ⚠️ `metrics`, section "size" (user per image) and "audit" |
| Versioned images, no `latest` | ✅ | `exo/<name>:${EXO_VERSION}`; `VERSION` file; third-party images pinned to full versions | `check-containers` ("every image has an explicit tag", "VERSION equals EXO_VERSION") |
| Compose: `depends_on` with conditions | ✅ | gateway waits for four healthy services; the services wait for the healthy db and (retrieval, registry, inference) rabbitmq; Redis is an optional cache, nobody waits for it | `docker compose config` shows `condition: service_healthy` |
| Isolated networks | ✅ | four internal networks (`app`, `data`, `monitoring`, `mail`) + `public` | `check-containers` ("network … is internal"); [networks](#networks) |
| `.env` and `.env.example` | ✅ | `.env.example` lists every variable; `.env` is ignored by Git | `check-containers` (".gitignore keeps .env and secrets/ out of Git") |
| README, per-image description, ENV list, architecture diagram, resource requirements | ✅ | this document | sections below |

### Maximum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Own base image | ✅ | `services/base/Dockerfile` → `exo/node-base`, used by the five Node services through a named build context (`additional_contexts: base: service:node-base`) | `docker compose -f docker-compose.yml build --print` shows `contexts: base: target:node-base`; `check-containers` ("built on the shared base image") |
| Conditional caching, documented | ✅ | BuildKit cache mounts, dependency layer reused until `package-lock.json` changes | [layer cache](#layer-cache-strategy); ⚠️ `metrics` (cold / warm / one-line change) |
| Cleanup of old images | ✅ | `scripts/clean-images.mjs` (dry run by default, keeps the newest versions and any image in use), `build-images.sh --clean` | `node scripts/clean-images.mjs` lists what would go |
| Alpine / slim base | ✅ with a reason | Alpine for `db` and `web`, Debian slim for Node services and inference | [Decisions](#decisions) (why not Alpine or distroless everywhere) |
| Healthcheck for every service | ✅ | in the Dockerfile for own images, in Compose for third-party images; the migration job declares `HEALTHCHECK NONE` on purpose (it exits) | `check-containers` ("every running service has a healthcheck"); ⚠️ `metrics` "every running container is healthy" |
| Resource limits (memory and CPU) | ✅ | `deploy.resources.limits` on every service | `check-containers`; ⚠️ `metrics` "audit" reads the limits back from the engine |
| Graceful shutdown | ✅ code, ⚠️ run | Nest `enableShutdownHooks`, gateway SIGTERM handler, `stop_grace_period` 15–30 s, `init: true`, `STOPSIGNAL` | ⚠️ `metrics` section "stop" (exit code 0 or 143 passes, 137 fails) |
| Restart policy | ✅ | `restart: unless-stopped` on every long-running service | `check-containers` |
| JSON logs, bounded | ✅ | services log JSON to stdout; Compose `json-file` driver with `max-size: 10m`, `max-file: 3` | `check-containers` ("logging is size-limited"); `docker compose logs identity` |
| Dev / test / prod files with overrides | ✅ | base + `override` (dev, loaded automatically) + `debug` + `test` + `prod` | [Compose files](#compose-files); `check-containers` validates all five combinations |
| Docker secrets | ✅ | `docker-compose.prod.yml`: 12 secrets mounted at `/run/secrets/<name>`, read through `NAME_FILE` variables by `@exo/common` (Node), `secret_env.py` (Python), the database entrypoint and the Redis/RabbitMQ commands | `check-containers` (production section); unit tests `services/common/src/secrets.test.ts`, `services/inference/test_secret_env.py`; [Secrets](#secrets) |
| Network policies | ✅ | internal networks; the database is on `data` only; only web and Grafana publish a port in production, bound to `127.0.0.1` | `check-containers` (network and port checks) |
| Prometheus metrics, central logging | ✅ | existing stack of the Back-end criterion, now hardened and limited | [docs/backend](../backend/README.md#alerts) |
| Debug mode | ✅ | `docker-compose.debug.yml`: Node inspector on `127.0.0.1:9231–9235` | [Debugging](#debugging) |
| Performance metrics of the containers | ⚠️ | `scripts/container-metrics.mjs`: build time, image sizes before / after, cold start, idle memory and CPU, stop time | `metrics` |

### Prohibited items of the rubric

| Prohibited | State | Evidence |
|---|---|---|
| Secrets in images or commits | ✅ | `.gitignore`, `.dockerignore`, `check-containers`; `make-secrets.mjs` writes `secrets/` which is ignored |
| `--privileged`, host network | ✅ | `check-containers` ("no service is privileged or uses the host network") |
| Default passwords | ✅ | development values come from the owner's `.env` and fail with `:?set in .env` when missing (`.env.example` carries `change-me-…` placeholders that work but must be replaced); production reads generated random files |
| `latest` in production | ✅ | `docker-compose.prod.yml` requires `EXO_VERSION` (`${EXO_VERSION:?…}`) |
| Root without reason | ✅ own images, ⚠️ third-party | all own images run with a numeric non-root user; third-party images use the user their image defines (see [limitations](#known-limitations)); `metrics` section "audit" reports the actual user of every running container |
| `COPY . .` without filter | ✅ | every context has a `.dockerignore`; the inference context is an allow-list |
| Missing `.dockerignore` | ✅ | `check-containers` |
| Logs to files | ✅ | stdout only |
| Images with known CVEs | ⚠️ | `docker scout cves exo/identity:0.1.0` (optional, needs a Docker login); base images are recent patch versions |

### Presentation requirements

| Asked | Where |
|---|---|
| Compose file with comments | `docker-compose.yml` and the four override files (every block explains its reason) |
| Build-pipeline diagram | [Build pipeline](#build-pipeline) |
| Per image: purpose, base and reason, size, optimizations | [Images](#images) (size column filled from `metrics`) |
| Per container: role, ports, volumes, env, healthcheck, limits | [Containers](#containers) |
| Metrics: build time, sizes before / after, cold start, runtime resources | [Metrics](#metrics) (from `metrics` only) |

## Images

| Image | Built from | Purpose | Base image and why | Main optimizations |
|---|---|---|---|---|
| `exo/node-base` | `services/base/Dockerfile` | Runtime and all production npm dependencies for the five Node services, built once | `node:22.23.5-slim` (Debian, glibc): the identity service uses the native `argon2` module, which is prebuilt for glibc; see [Decisions](#decisions) | npm cache mount, only package files copied before the install, `--omit=dev`, one place for user, healthcheck program and `NODE_ENV` |
| `exo/identity`, `catalog`, `retrieval`, `registry`, `gateway` | `services/<name>/Dockerfile` (identical except for the name and port; checked) | One NestJS service each | `FROM base` (the node-base image) | build stage compiles TypeScript (`tsc -b common <name>`); the final stage copies only `common/dist`, `<name>/dist` and package files |
| `exo/inference` | `services/inference/Dockerfile` | FastAPI inference service (model stub behind `ModelBackend`) | `python:3.12.16-slim-trixie` | virtual environment built in a separate stage and copied; pip cache mount; allow-list `.dockerignore` keeps tests and caches out; no `.pyc` files |
| `exo/web` | `web/Dockerfile` | React single-page application served by nginx | build: `node:22.23.5-slim`; run: `nginxinc/nginx-unprivileged:1.27-alpine` (listens on 8080, no root) | static files only in the final image; the Node toolchain stays in the build stage |
| `exo/migrate` | `db/Dockerfile` | Job that applies the database migrations and exits | `node:22.23.5-alpine3.25` | cache mount, `--omit=dev`, `HEALTHCHECK NONE` (a job has no "healthy" state) |

Third-party images (not built here): `postgres:16.16`, `redis:8.2.12-alpine`, `rabbitmq:3.13.7-management`, `jaegertracing/all-in-one:1.62.0`, `prom/prometheus:v2.55.1`, `prom/alertmanager:v0.28.1`, `grafana/loki:3.3.2`, `grafana/grafana:11.4.0`, `axllent/mailpit:v1.21.8`.

All own images (including node-base) carry the OCI labels `title`, `version` (= `VERSION`, `ARG EXO_VERSION`), `source` and `licenses`. Sizes and layer counts: ⚠️ [Metrics](#metrics).

### Build pipeline

```mermaid
flowchart LR
  subgraph ctx["Build contexts (filtered by .dockerignore)"]
    S["services/"] ; I["services/inference/"] ; W["web/"] ; D["db/"]
  end
  S --> NB["node-base<br/>deps once"]
  NB -->|"named context base"| N["identity · catalog · retrieval · registry · gateway<br/>build stage (tsc) → runtime stage"]
  I --> INF["inference<br/>venv stage → runtime stage"]
  W --> WEB["web<br/>vite build → nginx-unprivileged"]
  D --> MIG["migrate"]
  N --> REG[("registry<br/>exo-name:VERSION<br/>exo-name:sha-commit")]
  INF --> REG
  WEB --> REG
  MIG --> REG
  CI["CI: containers job (lint, rules)"] -.-> N
  PIN["pin-digests.mjs"] -.->|"base image digests"| NB
```

Rendered copy for the thesis: [diagrams/build-pipeline.svg](diagrams/build-pipeline.svg). Order of work: `scripts/build-images.sh` runs `docker compose build` with the profile `tools` (the migration job); Compose (through Bake) builds `node-base` first, then the five Node services in parallel. In CI the `containers` job (hadolint, `check-containers`, digest check) must pass before the `images` job builds and, from `main`, pushes `ghcr.io/<owner>/exo-<name>:<VERSION>` and `:sha-<commit>`.

### Layer cache strategy

| Layer | Changes when | Rebuilt on a code change? |
|---|---|---|
| Base image | the pinned digest changes | no |
| Package files + `npm ci` (node-base) | `package.json` or `package-lock.json` change | no |
| Compile (build stage) | any source file of the service, or of `common` | yes: that service, or all five when `common` changes |
| Final stage (`COPY dist`) | compiled output changes | yes, a few files |

The npm and pip download caches are BuildKit cache mounts (`--mount=type=cache`), so even a dependency change re-downloads only what is new, and the cache is not part of any layer. The dependency layer is shared by five images through `node-base`, so it is built and stored once. Measurement of cold, warm and one-line-change builds: ⚠️ [Metrics](#metrics).

## Containers

Limits are `deploy.resources.limits` (memory / CPU) from `docker-compose.yml`. Ports are the development published ports (all on `127.0.0.1`); in production only web and Grafana are published.

| Container | Role | Networks | Volumes | Dev port | Healthcheck | Limit |
|---|---|---|---|---|---|---|
| `gateway` | API gateway, only entry to the services | app, monitoring, public | none | 8080 | HTTP `/health/ready` (image) | 384 MiB / 0.5 |
| `identity` | accounts, tokens | app, data, monitoring, mail | none | none | image | 512 MiB / 0.5 |
| `catalog` | spectra catalogue | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `retrieval` | retrieval jobs | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `registry` | model and result registry | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `inference` | FastAPI inference worker (reads jobs from RabbitMQ) | data, monitoring | none | none | image (HTTP `/health/ready`) | 256 MiB / 0.5 |
| `web` | nginx with the single-page application | app, public | none | 8081 | `wget` on `/healthz` (image) | 64 MiB / 0.25 |
| `db` | PostgreSQL 16 | data, public (dev only) | `exo-db-data` | 5432 | `pg_isready` | 512 MiB / 1 |
| `rabbitmq` | job and result queues | data, monitoring, public (dev UI) | `exo-rabbitmq-data` | 15672 | `rabbitmq-diagnostics ping` | 768 MiB / 1 |
| `redis` | cache | data | none | none | `redis-cli ping` (password from env or file) | 128 MiB / 0.5 |
| `jaeger` | tracing | monitoring, public (dev UI) | none (in-memory, 10 000 traces) | 16686 | HTTP on the admin port | 512 MiB / 0.5 |
| `prometheus` | metrics, 7-day retention | monitoring, public (dev UI) | `exo-prometheus-data` | 9090 | `/-/ready` | 512 MiB / 0.5 |
| `alertmanager` | alert e-mails | monitoring, mail, public (dev UI) | none | 9093 | `/-/ready` | 128 MiB / 0.25 |
| `loki` | central logs | monitoring | none | none | `/ready` ⚠️ | 512 MiB / 0.5 |
| `grafana` | dashboards | monitoring, public | none (provisioned) | 3000 | `/api/health` | 512 MiB / 0.5 |
| `mailpit` | local SMTP with a web inbox | mail, public | none | 8025 | `/mailpit readyz` | 128 MiB / 0.25 |
| `migrate` (profile `tools`) | applies migrations, exits | data | none | none | none (job) | 192 MiB / 0.5 |
| `dbtools` (dev only) | loads test data, runs `verify.sh` | data | repository mounted | none | none (job) | n/a |

Settings of every long-running service: `restart: unless-stopped` and the JSON log driver with rotation. The own images (gateway, identity, catalog, retrieval, registry, inference, web) are additionally hardened (`x-hardened` anchor): `init: true`, `cap_drop: [ALL]`, `no-new-privileges`, and, except for web (nginx writes caches), a read-only root file system with a `tmpfs` at `/tmp`. The third-party images are not hardened this way: their entrypoints start as root and drop privileges themselves (PostgreSQL, Redis, RabbitMQ), and capability dropping would break that step. The exact numbers above are read from the merged configuration; to print them: `docker compose --profile '*' config --format json`.

The sum of the memory limits of the sixteen long-running containers is 6080 MiB; the test stack (without the five observability tools) has 3904 MiB. These are **limits, not measured use**; measured idle memory is in ⚠️ [Metrics](#metrics).

### ENV variables

Names only; values are never committed. `.env.example` is the complete list; groups:

| Group | Variables | Used by |
|---|---|---|
| Image version | `EXO_VERSION` | all own images (tag); required in production |
| Database passwords | `POSTGRES_SUPERUSER_PASSWORD`, `EXO_ADMIN_PASSWORD`, `IDENTITY_APP_PASSWORD`, `CATALOG_APP_PASSWORD`, `RETRIEVAL_APP_PASSWORD`, `REGISTRY_APP_PASSWORD`, `READONLY_PASSWORD` | db, migrate, the four services |
| Service secrets | `JWT_SECRET`, `INTERNAL_TOKEN`, `RABBITMQ_PASSWORD`, `REDIS_PASSWORD`, `GRAFANA_ADMIN_PASSWORD` | services, rabbitmq, redis, grafana |
| Ports (dev only) | `DB_PORT`, `GATEWAY_PORT`, `WEB_PORT`, `MAIL_UI_PORT`, `RABBITMQ_UI_PORT`, `JAEGER_UI_PORT`, `PROMETHEUS_PORT`, `GRAFANA_PORT`, `ALERTMANAGER_PORT` | override file |
| Behaviour | `MODEL_BACKEND` | inference |
| Fixed in Compose | `SERVICE`, `PORT`, `NODE_ENV`, `TRUST_PROXY`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `LOKI_URL`, `DATABASE_URL`, `AMQP_URL`, `REDIS_URL` | services |
| File form (production) | `<NAME>_FILE` for every secret above | see [Secrets](#secrets) |

## Networks

```mermaid
flowchart TB
  user(("Browser / client"))
  subgraph pub["public (published ports, 127.0.0.1 only)"]
    web["web :8081"] ; gw["gateway :8080"] ; gf["grafana :3000"]
  end
  subgraph app["app (internal)"]
    web2["web"] ; gw2["gateway"] ; idn["identity"] ; cat["catalog"] ; ret["retrieval"] ; reg["registry"]
  end
  subgraph data["data (internal)"]
    pg[("db")] ; mq[("rabbitmq")] ; rd[("redis")] ; inf["inference"]
  end
  subgraph mon["monitoring (internal)"]
    prom["prometheus"] ; lk["loki"] ; jg["jaeger"] ; am["alertmanager"]
  end
  subgraph mail["mail (internal)"]
    mp["mailpit"]
  end
  user --> web
  user -. "dev + prod: grafana; dev only: gateway" .-> gf
  web --> gw2 --> idn & cat & ret & reg
  idn & cat & ret & reg --> pg
  ret & reg --> mq --> inf
  idn --> mp
  am --> mp
  prom -. scrapes .-> idn
```

Rendered copy: [diagrams/networks.svg](diagrams/networks.svg). The diagram shows the traffic classes, not every arrow. Rules: an `internal: true` network has no route to the outside, so a compromised service cannot call out; the database is on `data` only, so neither the gateway nor the web container can reach it; the inference service is not on `app`, so the web and gateway containers cannot reach it; it is still reachable from the `monitoring` network (metrics scraping) and from the services on `data`; a container is on `public` exactly when it publishes a port (checked by `check-containers`).

## Compose files

| File | Use | Command |
|---|---|---|
| `docker-compose.yml` | **Base**: images, networks, volumes, limits, healthchecks, hardening. No secret, no published port. | never alone (but valid alone; checked) |
| `docker-compose.override.yml` | **Development**: secrets from `.env`, database URLs, ports on `127.0.0.1`, `dbtools` | loaded automatically: `docker compose up -d --build` |
| `docker-compose.debug.yml` | Node inspector in the five services | `docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.debug.yml up -d` |
| `docker-compose.test.yml` | Throw-away stack: database in memory, no restarts, no observability tools, other ports | see the header of the file |
| `docker-compose.prod.yml` | **Production**: Docker secrets, required image version, only web and Grafana published | `EXO_VERSION=0.1.0 docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d` |

The project name `exo-retrieval-platform` is set in the base file, so existing volumes keep working after the split. The commands in the other documents (`docker compose up -d --build`, `docker compose run --rm migrate`, …) are unchanged because the override file is read automatically.

## Secrets

Development: values in the owner's `.env` (ignored by Git); Compose refuses to start with `:?set in .env` when one is missing. Production: `node scripts/make-secrets.mjs` creates one random file per secret in `./secrets/` (ignored by Git; values are never printed), Compose mounts each as `/run/secrets/<name>`, and the program reads it through `<NAME>_FILE`:

| Program | How the file is read |
|---|---|
| Node services | `@exo/common` `loadSecretEnv()` runs first in `main.ts` (before the tracing and logging modules read their settings); sets `X` from `X_FILE`; fails clearly when both are set or the file is unreadable; expands `${NAME}` inside `*_URL` values, so a URL can be assembled from secrets without writing the password in the compose file |
| Inference | `secret_env.py` with the same rules |
| PostgreSQL bootstrap | `db/bootstrap/00-roles.sh` reads `*_PASSWORD_FILE` |
| Migration job | `db/docker-entrypoint.sh` reads `EXO_ADMIN_PASSWORD_FILE` into `PGPASSWORD` |
| Redis, RabbitMQ, Grafana | Grafana: its own `GF_SECURITY_ADMIN_PASSWORD__FILE`; Redis: a shell command that reads the file; RabbitMQ: a wrapper entrypoint (`RABBITMQ_DEFAULT_PASS_FILE` is rejected by RabbitMQ 3.13 as deprecated, found in the first production run) |

The `${NAME}` substitution inserts the value into the URL as it is, without percent-encoding; this is safe because `make-secrets.mjs` writes hexadecimal values, and a hand-made password with `@ : / # %` would break the URL.

Check: `check-containers` (production section) verifies that no secret is an environment value, every `*_FILE` points into `/run/secrets` to a declared secret, and every declared secret is used. The unit tests of both loaders run in CI. ⚠️ A run of the production stack is part of [Measure and verify](#measure-and-verify).

## Debugging

`docker-compose.debug.yml` starts the five Node services with `--inspect=0.0.0.0:9229` and publishes the inspector on `127.0.0.1` ports 9231 (identity), 9232 (catalog), 9233 (retrieval), 9234 (registry), 9235 (gateway). VS Code `launch.json` entry (change the port per service):

```json
{ "type": "node", "request": "attach", "name": "identity in Docker", "address": "127.0.0.1", "port": 9231,
  "localRoot": "${workspaceFolder}/services", "remoteRoot": "/app", "restart": true }
```

The inspector gives full control of the process; it is bound to `127.0.0.1`, and the file must never be combined with the production files (it publishes ports on the host; `check-containers` validates only the base + production combination, not this one).

## Metrics

All numbers come from the file `docs/containerization/evidence/container-metrics-<date>.md`, written by `node scripts/container-metrics.mjs`. This document contains no measured number typed by hand; the counts (120 checks, 9 images, 16 containers) and the sums of limits (6080 and 3904 MiB) are derived from the files. **The file is not in the repository yet**; the table below is filled from it once the author has run the script.

| Measurement | Source section of the file | Value |
|---|---|---|
| Cold build of all images (`--no-cache`) | `build` | ⚠️ not measured yet |
| Warm rebuild, nothing changed | `build` | ⚠️ |
| Rebuild after a one-line change | `build` | ⚠️ |
| Image sizes and layer counts, after | `size` | ⚠️ |
| Image sizes before (layout of commit `b3ccb14`), with `--baseline b3ccb14` | `baseline` | ⚠️ |
| Cold start to all services healthy | `startup` | ⚠️ |
| Idle memory and CPU per container | `memory` | ⚠️ |
| Exit codes and time of a graceful stop | `stop` | ⚠️ |

What the measurements mean: *cold start* is measured with the images present and no containers (`up --wait` for the database, migrations, test data, then everything else, in an isolated project); *idle memory* is `docker stats` after 60 s without load (or after the end-to-end run with `--e2e`); a container passes when it stays below 90 % of its limit; a stop passes when every exit code is 0 or 143 (137 means the process had to be killed).

## Measure and verify

Requirements: Docker Desktop (Compose 2.24 or newer, BuildKit), Git Bash, Node.js 22. About 15 GB of free disk space for the baseline build.

```bash
# 1. static checks (seconds; the same as in CI)
node scripts/check-containers.mjs               # Passed: 120  Failed: 0
# 2. pin the base images by digest (needs registry access), then commit the changed files
node scripts/pin-digests.mjs
node scripts/pin-digests.mjs --check
# 3. build, start, verify, measure (writes docs/containerization/evidence/container-metrics-<date>.md)
bash scripts/build-images.sh
docker compose up -d db && docker compose run --rm migrate && docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose up -d --wait && bash scripts/e2e.sh http://localhost:8080
docker compose down
node scripts/container-metrics.mjs --baseline b3ccb14 --yes-prune --e2e
# 4. production variant
node scripts/make-secrets.mjs
EXO_VERSION=0.1.0 docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --wait
docker compose -f docker-compose.yml -f docker-compose.prod.yml down
```

If one of these fails, send the output; the first failing line decides what changes.

## Decisions

| Decision | Alternatives | Why |
|---|---|---|
| Debian slim for the Node services and inference | Alpine (musl), distroless | The identity service uses the native `argon2` module; its prebuilt binaries target glibc, and a musl build needs a compiler in the image. Distroless has no shell, which the healthcheck and `docker exec` debugging rely on. Alpine is used where nothing native is installed (`db`, `web`) |
| One shared `node-base` image | one image per service with its own `npm ci`; one image for all services | the dependency layer is built and stored once instead of five times; a service image adds only its compiled code on top of the base; each service still deploys on its own |
| Base + override files | one file with profiles; separate full files per environment | the base holds everything that must be equal everywhere (images, limits, healthchecks, hardening), so dev and prod cannot drift apart; secrets and ports exist only in the file that needs them |
| `NAME_FILE` convention for secrets | Compose `secrets:` read by each program directly; Vault | works for the official PostgreSQL, Redis and Grafana images, which already use `*_FILE`; one rule for all our programs; no extra service for a project of this size |
| Numeric `USER` | named user | Kubernetes `runAsNonRoot` and hadolint (DL3066) accept a number without looking into `/etc/passwd` |
| Digest pinning by script | pin by hand; Renovate | the digest cannot be resolved without a registry; the script rewrites the files and `--check` runs in CI so a stale digest is visible |
| Metrics script in Node | Bash | runs in Git Bash and in CI, parses JSON from `docker inspect` and `docker stats` reliably |

## Known limitations

- ⚠️ Nothing was built or started with Docker by the author's assistant; the static checks cannot prove that an image builds, that `read_only: true` works for every Node process, that the Loki healthcheck (`wget` inside the image) exists, or that nginx works with the settings used. The first run on a computer with Docker is expected to find small problems; fix them from the output.
- Base images are pinned by tag until `pin-digests.mjs` has been run (needs registry access).
- The third-party images (PostgreSQL, Redis, RabbitMQ, Jaeger, Prometheus, Alertmanager, Loki, Grafana, Mailpit) run with the user, capabilities and file-system mode that their image defines; the project does not rebuild or harden them (some official entrypoints start as root and drop privileges). The author has not verified the user of each; the `audit` section of the metrics file reports it.
- `node-base` has no profile and is kept from starting by `deploy.replicas: 0`: with a profile, an older Compose on the author's computer rejected `additional_contexts: base: service:node-base` ("unknown service"); Compose 5.7 does not reproduce that, so the fix is untested on the failing version until the author's next run.
- Compose features used: `additional_contexts` (Compose 2.17+), `!reset` and `!override` (2.24+). Older Compose versions fail with a clear error.
- No image scanning is part of CI yet; `docker scout cves` is a manual optional check.
- Secrets files are created with mode `0644` so the non-root user inside the container can read them; on a shared host the `secrets/` directory itself must be protected (mode `0700`).

## Use of AI tools

Claude (Anthropic) wrote the Dockerfiles, Compose files, scripts and this document from the rubric and the existing code; the author reviews every change, runs the scripts on his own computer, and is responsible for the result. Numbers appear only from the output of `scripts/container-metrics.mjs`.
