# Containerization (criterion 14)

**Status:** implemented, hardened and verified statically (`Passed: 148  Failed: 0` in `scripts/check-containers.mjs`; `hadolint` `11/11` Dockerfiles clean; `24/24` base, third-party and scanner image references strictly pinned and verified against upstream registries by `scripts/pin-digests.mjs --check --strict` on 30 December 2026) and live on Docker Desktop 29.1.3 / Compose 2.40.3: 2 January 2027 benchmark of all 11 images at commit `bfe9343` (tag `predefense-freeze-2`, `Passed: 79  Failed: 0` in [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md)) and Trivy scan of the same images `11/11` with `0` fixable HIGH/CRITICAL findings ([evidence/trivy-scan-2027-01-02.md](evidence/trivy-scan-2027-01-02.md)); 30 December R3 live verification (full 19-container isolated stack booted via `scripts/stack-up.sh` with `scripts/e2e.sh` `28/28`, non-root Redis `999:1000`, JSON `web` access logs, and live Prometheus cAdvisor scrape). · **Date:** 5–8 December 2026 (updated 14–16 December for `assistant` and `analytics`; updated 29–30 December 2026 for R3 review items; 2 January 2027 for the freeze measurements) · **Scope:** `services/*/Dockerfile`, `services/base/`, `web/Dockerfile`, `web/nginx.conf`, `db/Dockerfile`, the five `docker-compose*.yml` files, `.dockerignore` files, `.trivyignore.yaml`, `deploy/{prometheus,grafana}/`, `scripts/` (build, pin, scan, clean, stack-up, measure, check), the `images` and `containers` jobs of `.github/workflows/ci.yml`.

> **Additions after the 5–8 December baseline measurements:**
> - **AI assistant (14–15 Dec, [docs/ai-assistant](../ai-assistant/README.md)):** tenth image `exo/assistant` (`65534:65534`, RO, 384 MiB / 0.50 CPU, `OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1`), secret `gemini_api_key`, outbound-only network `llm`.
> - **Real-time analytics (16 Dec, [docs/realtime-analytics](../realtime-analytics/README.md)):** eleventh image `exo/analytics` (on `exo/node-base`, `1000:1000`, RO, 384 MiB / 0.50 CPU), secret `analytics_anon_salt`.
> - **Pre-defence hardening & live verification (29–30 Dec, R3):** added `cadvisor` (`ghcr.io/google/cadvisor:v0.62.0`, RO, no `--privileged`, internal `monitoring` network, 256 MiB / 0.25 CPU) + Prometheus scrape + two Grafana container panels (B4.4); added pinned Trivy CVE gate (`scripts/scan-images.sh`, `.trivyignore.yaml`) in CI job `images` before `--push-only` (C3.5) and remediated initial scan findings at source (`node:22.24.0-trixie-slim`, `node:22.24.0-alpine3.25`, removed runtime `npm`/`corepack`/`yarn`, Alpine `apk upgrade --no-cache`) to reach **11/11 PASS** ([evidence/trivy-scan-2026-12-30.md](evidence/trivy-scan-2026-12-30.md)); migrated `web` to `nginx/nginx-unprivileged:1.30.9-alpine-slim` with JSON access logs (`web/nginx.conf`); re-pinned all 24 digests (`24/24 ok`); hardened `redis` to non-root `999:1000` (RO, `cap_drop: ALL`); added one-command `scripts/stack-up.sh`, `0700` `./secrets/` mode, and `OPENBLAS_NUM_THREADS=1` in `exo/assistant` (cold startup 19.45 s vs >80 s healthcheck failure window — 30 s start-period + 5×10 s retries — at 0.50 vCPU). Verified live in an isolated 19-container Compose run (`stack-up.sh` 19/19 healthy, `e2e.sh` 28/28, Redis `999:1000`, JSON `web` logs, Prometheus `up{job="cadvisor"}=1` with 19 container series).
> - **Freeze measurements (2 Jan 2027, local time, commit `bfe9343`):** `container-metrics.mjs` re-run on all 11 images with both compressed content sizes and uncompressed rootfs sizes ([Metrics](#metrics)); Trivy scan of the same images `11/11` PASS.

Exo Retrieval is delivered as eleven container images (nine at the 5–8 December baseline, plus `assistant` and `analytics`) and run as nineteen long-running containers in the full local stack (thirteen in the current throw-away test overlay, which moves the six observability containers into profile `observability`; eleven at the 5 December baseline before `assistant` and `analytics` were added). The aim of the containerization is that the same system starts from a clean clone with one command, runs with the least privilege that works, survives the failure of one part, and can be rebuilt quickly after a code change. This document shows how the setup meets the Containerization rubric and how to check each point.

## Context

Archives and researchers run the platform on their own servers (BA: stakeholders, NFR availability and security). A container image is the unit they receive, so it must be small enough to pull, contain no secret, run without root, say how healthy it is, and stay inside a memory budget so that a modest machine can host the whole stack. The operator needs one set of files for development, debugging, tests and production without copying configuration between them.

## Claimed → where → how to check

"Check" commands run from the repository root. `check-containers` means `node scripts/check-containers.mjs` (no Docker daemon needed; **148** checks, ends with `Passed: 148  Failed: 0`). `metrics` means [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md) (commit `bfe9343`), produced by `node scripts/container-metrics.mjs --baseline b3ccb14 --yes-prune --e2e` (the source of the measured build, size, start and stop numbers quoted below; the 5 December run of the baseline is kept in [evidence](evidence/container-metrics-2026-12-05.md)).

### Minimum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Separate Dockerfile for every service | ✅ | `services/{identity,catalog,retrieval,registry,analytics,gateway}/Dockerfile`, `services/inference/Dockerfile`, `services/assistant/Dockerfile`, `web/Dockerfile`, `db/Dockerfile`, plus `services/base/Dockerfile` | `check-containers`, section "Dockerfile" |
| Correct layer order (dependencies before code) | ✅ | every Dockerfile copies only package files, installs, then copies sources | read the Dockerfiles; [layer cache](#layer-cache-strategy); `metrics` ("rebuild after a one-line change": 5.5 s vs 82.4 s cold) |
| `.dockerignore` for every build context | ✅ | `services/.dockerignore`, `services/inference/.dockerignore` (allow-list), `services/assistant/.dockerignore` (allow-list), `web/.dockerignore`, `db/.dockerignore` | `check-containers` ("build context has a .dockerignore") |
| Settings through ENV, not baked in | ✅ | `ENV SERVICE`/`PORT` in the image; everything else from Compose `environment:` and `.env` | [ENV variables](#env-variables); `check-containers` ("no secret in ENV or ARG") |
| Volumes for persistent data | ✅ | `exo-db-data`, `exo-rabbitmq-data`, `exo-prometheus-data`, `exo-assistant-data` | `check-containers` ("persistent data has named volumes"); `docker volume ls` after `up` |
| `EXPOSE` for every service port | ✅ | every service and web Dockerfile | `check-containers` ("declares EXPOSE") |
| Image size: backend < 1 GB, frontend < 500 MB | ✅ | 11 images measured on 2 January 2027: largest backend image `exo/assistant` 385.7 MiB uncompressed (126.4 MiB compressed content), `exo/web` 15.6 MiB uncompressed (10.8 MiB compressed) | `metrics`, section "size"; [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md) |
| Package-manager caches do not stay in layers | ✅ | BuildKit cache mounts for npm and pip; `PYTHONDONTWRITEBYTECODE`; multi-stage builds | `check-containers` ("dependency installs use a cache mount") |
| Multi-stage builds | ✅ | build stage + runtime stage in service, web, inference and assistant images; shared base image for the six Node services | `check-containers` ("multi-stage or based on a shared image") |
| No secret in an image | ✅ | secrets exist only as mounted files (production) or `.env` values (development); no build context contains `secrets/`, and `web/.dockerignore` / `db/.dockerignore` list `.env` explicitly | `check-containers`; `docker history --no-trunc exo/identity:0.1.0` |
| Non-root user | ✅ | `USER 1000:1000` (Node & migrate), `65534:65534` (inference & assistant), `101:101` (web), plus `user: "999:1000"` on `redis` in Compose | `check-containers`; `metrics`, sections "size" and "audit" |
| Versioned images, no `latest` | ✅ | `exo/<name>:${EXO_VERSION}`; `VERSION` file; all 24 base, third-party and Trivy scanner image references pinned to explicit version tags and `@sha256` digests | `check-containers`; `node scripts/pin-digests.mjs --check --strict` (24/24 ok on 30 Dec 2026) |
| Compose: `depends_on` with conditions | ✅ | gateway waits for four healthy services; services wait for healthy `db` and (`retrieval`, `registry`, `analytics`, `inference`) `rabbitmq`; Redis is an optional cache | `docker compose config` shows `condition: service_healthy` |
| Isolated networks | ✅ | four internal networks (`app`, `data`, `monitoring`, `mail`) + `llm` (assistant outbound only) + `public` (published ports only) | `check-containers` ("network … is internal"); [networks](#networks) |
| `.env` and `.env.example` | ✅ | `.env.example` lists every variable; `.env` is ignored by Git | `check-containers` (".gitignore keeps .env and secrets/ out of Git") |
| README, per-image description, ENV list, architecture diagram, resource requirements, start order | ✅ | this document ([Images](#images), [Containers](#containers), [Minimum host resources](#minimum-host-resources), [Start order and one-command launch](#start-order-and-one-command-launch), [ENV variables](#env-variables), [Build pipeline](#build-pipeline), [Networks](#networks)) | sections below |

### Maximum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Own base image | ✅ | `services/base/Dockerfile` → `exo/node-base`, used by the six Node services through a named build context (`additional_contexts: base: service:node-base`) | `docker compose -f docker-compose.yml build --print` shows `contexts: base: target:node-base`; `check-containers` |
| Conditional caching, documented | ✅ | BuildKit cache mounts, dependency layer reused until `package-lock.json` changes | [layer cache](#layer-cache-strategy); `metrics` (cold 82.4 s / warm 4.7 s / one-line change 5.5 s) |
| Cleanup of old images | ✅ | `scripts/clean-images.mjs` (dry run by default, keeps the newest versions and any image in use), `build-images.sh --clean` | `node scripts/clean-images.mjs` lists what would go |
| Alpine / slim base | ✅ with a reason | Alpine for `db` (`node:22.24.0-alpine3.25`), `web` (`nginx/nginx-unprivileged:1.30.9-alpine-slim`), `redis` and `cadvisor`; Debian slim (`trixie`) for Node services, inference and assistant | [Decisions](#decisions) (why not Alpine or distroless everywhere) |
| Healthcheck for every service | ✅ | in the Dockerfile for own images, in Compose for third-party images (including `cadvisor` `/healthz`); `migrate` declares `HEALTHCHECK NONE` on purpose (one-shot job) | `check-containers`; `metrics` ("every running container is healthy": 13/13) |
| Resource limits (memory and CPU) | ✅ | `deploy.resources.limits` on every long-running service (including `assistant`, `analytics` and `cadvisor`) | `check-containers`; `metrics` "audit" reads the limits back from the engine |
| Graceful shutdown | ✅ | Nest `enableShutdownHooks`, gateway SIGTERM handler, inference Uvicorn + `Worker.stop(timeout=10)`, `stop_grace_period` 15–30 s, `init: true`, `STOPSIGNAL` | `metrics` section "stop" (all 13 containers exited with 0 or 143 in 5.6 s; none killed with 137); [Defense Q&A #3](#q3-what-happens-on-docker-compose-stop-while-inference-handles-a-message) |
| Restart policy | ✅ | `restart: unless-stopped` on every long-running service | `check-containers` |
| JSON logs, bounded | ✅ | back-end Node/Python services log JSON to stdout; `web` nginx emits structured JSON access logs (`log_format exo_json escape=json` in `web/nginx.conf`, tested in `web/scripts/test-nginx-template.sh`); Compose `json-file` driver with `max-size: 10m`, `max-file: 3` | `check-containers`; `bash web/scripts/test-nginx-template.sh`; `docker compose logs web identity` |
| Dev / test / prod files with overrides | ✅ | base + `override` (dev, loaded automatically) + `debug` + `test` + `prod` | [Compose files](#compose-files); `check-containers` validates all five combinations |
| Docker secrets | ✅ | `docker-compose.prod.yml`: 14 secrets mounted at `/run/secrets/<name>`, read through `NAME_FILE` variables; `scripts/make-secrets.mjs` sets mode `0700` on `./secrets/` | `check-containers` (production section); unit tests `services/common/src/secrets.test.ts`, `services/inference/test_secret_env.py`; [Secrets](#secrets); [Defense Q&A #2](#q2-why-are-secret-files-mode-0644-what-is-the-risk-on-a-shared-host-and-how-is-it-mitigated) |
| Network policies | ✅ | four internal networks + `llm` (assistant only); in base and production `db` is on `data` only and `cadvisor` is on `monitoring` only; only `web` and `grafana` publish a port in production, bound to `127.0.0.1` | `check-containers` (network and port checks) |
| Prometheus metrics, central logging | ✅ | Prometheus scrapes all Node services, inference, assistant, RabbitMQ and **cAdvisor**; central logs in Loki; alerts in Alertmanager | [docs/backend](../backend/README.md#alerts); `deploy/prometheus/prometheus.yml` |
| Debug mode | ✅ | `docker-compose.debug.yml`: Node inspector on `127.0.0.1:9231–9236` (all six Node services) | [Debugging](#debugging) |
| Performance metrics of the containers (B4.4) | ✅ | **Continuous metrics:** `cadvisor` (`ghcr.io/google/cadvisor:v0.62.0`) → Prometheus `cadvisor` job (`up=1`, `19` container CPU & working-set series verified live on 30 Dec) → Grafana dashboard `exo-overview.json` panels #14 and #15. **Benchmark snapshots:** `scripts/container-metrics.mjs` | `check-containers`; [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md) (`Passed: 79  Failed: 0`); live Prometheus query after `stack-up.sh` |

### Prohibited items of the rubric

| Prohibited | State | Evidence |
|---|---|---|
| Secrets in images or commits | ✅ | `.gitignore`, `.dockerignore`, `check-containers`; `make-secrets.mjs` writes `secrets/` (mode `0700`) which is ignored |
| `--privileged`, host network | ✅ | `check-containers` ("no service is privileged or uses the host network") — including `cadvisor`, which uses explicit `:ro` host mounts instead of `--privileged` |
| Default passwords | ✅ | development values come from the owner's `.env` and fail with `:?set in .env` when missing (`.env.example` carries `change-me-…` placeholders); production reads generated random files |
| `latest` in production | ✅ | `docker-compose.prod.yml` requires `EXO_VERSION` (`${EXO_VERSION:?…}`); every base/third-party/scanner image is pinned by version tag and `@sha256` digest |
| Root without reason | ✅ own images + Redis, justified for DB/MQ/cAdvisor | all own images (`1000:1000`, `65534:65534`, `101:101`) and `redis` (`999:1000`, hardened) run non-root; PostgreSQL and RabbitMQ start as root to set permissions on persistent volumes and immediately drop privileges via `gosu`; cAdvisor reads host `:ro` cgroup/Docker paths without `--privileged` (see [Defense Q&A #1](#q1-why-do-postgresql-and-rabbitmq-start-as-root-and-drop-privileges-what-would-user-break-and-how-was-redis-fixed)) |
| `COPY . .` without filter | ✅ | every context has a `.dockerignore`; `inference` and `assistant` contexts are allow-lists |
| Missing `.dockerignore` | ✅ | `check-containers` |
| Logs to files | ✅ | stdout/stderr only (including `web`, where `/var/log/nginx/access.log` is symlinked to `/dev/stdout`) |
| Images with known CVEs (C3.5) | ✅ | `scripts/scan-images.sh` runs pinned `ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47…` (`--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`, `.trivyignore.yaml`) in CI job `images` **before** pushing to GHCR; the scan of 2 January 2027 passed **11/11** (`0` fixable HIGH/CRITICAL CVEs, `.trivyignore.yaml` empty) in [evidence/trivy-scan-2027-01-02.md](evidence/trivy-scan-2027-01-02.md) ([Image vulnerability scanning](#image-vulnerability-scanning-trivy)) |

### Presentation requirements

| Asked | Where |
|---|---|
| Compose file with comments | `docker-compose.yml` and the four override files (every block explains its reason) |
| Build-pipeline diagram | [Build pipeline](#build-pipeline) |
| Per image: purpose, base and reason, size (compressed & uncompressed), optimizations | [Images](#images) |
| Per container: role, ports, volumes, env, healthcheck, limits | [Containers](#containers) |
| Metrics: build time, sizes before / after, cold start, runtime resources | [Metrics](#metrics) (from `metrics` only) |

## Images

**Note on compressed vs. uncompressed image sizes:** Docker Desktop 29.1.3 uses the **containerd image store**, where `docker image inspect --format '{{.Size}}'` reports the **compressed OCI content size** (layers as stored and transferred) rather than the unpacked root filesystem size. `scripts/container-metrics.mjs` therefore records both: content size (`docker image inspect .Size`) and **uncompressed rootfs size** (streaming `docker create` + `docker export`), and it checks the `< 1024 MiB` / `< 500 MiB` limits against the larger, uncompressed value. The sizes below are from the 2 January 2027 run ([evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md)); the 5 December run ([evidence/container-metrics-2026-12-05.md](evidence/container-metrics-2026-12-05.md)) recorded content sizes of the nine images that existed then.

| Image | Built from | Purpose | Base image and why | Content (compressed) size / layers (`0.1.0`, 2 Jan 2027) | Uncompressed rootfs size | Main optimizations |
|---|---|---|---|---|---|---|
| `exo/node-base` | `services/base/Dockerfile` | Runtime and all production npm dependencies for the six Node services, built once | `node:22.24.0-trixie-slim` (Debian 13, glibc): `identity` uses native `argon2` prebuilt for glibc; see [Decisions](#decisions) | 101.0 MiB / 16 layers | 332.6 MiB | npm cache mount, only package files copied before install, `--omit=dev`, unused runtime `npm`/`corepack`/`yarn` removed, single `USER 1000:1000`, shared healthcheck binary |
| `exo/identity`, `catalog`, `retrieval`, `registry`, `gateway` | `services/<name>/Dockerfile` (identical except name & port; checked) | Four NestJS business services and Express gateway | `FROM base` (`exo/node-base`) | 101.1 MiB / 22 layers | 333.0–333.2 MiB | build stage runs `tsc -b common <name>`; final stage copies only `dist`, `contracts`, and `package.json` |
| `exo/analytics` *(added 16 Dec)* | `services/analytics/Dockerfile` | Real-time event analytics & SSE streaming service | `FROM base` (`exo/node-base`) | 101.1 MiB / 22 layers | 333.2 MiB | identical multi-stage layout on `exo/node-base`; verified by `check-containers.mjs` |
| `exo/inference` | `services/inference/Dockerfile` | FastAPI inference worker (`SurrogateBackend` & `StubBackend`) | `python:3.12.16-slim-trixie` | 88.3 MiB / 8 layers | 235.5 MiB | venv built in separate stage; pip cache mount; pure-NumPy runtime avoids PyTorch; allow-list `.dockerignore`; `PYTHONDONTWRITEBYTECODE=1`; `OPENBLAS_NUM_THREADS=1` |
| `exo/assistant` *(added 14–15 Dec)* | `services/assistant/Dockerfile` | FastAPI AI assistant (Qdrant/BM25 RAG + tools + Gemini) | `python:3.12.16-slim-trixie` | 126.4 MiB / 9 layers | 385.7 MiB | venv built in separate stage; pip cache mount; allow-list `.dockerignore`; `OPENBLAS_NUM_THREADS=1`; non-root `65534:65534`; read-only rootfs with `/data` volume |
| `exo/web` | `web/Dockerfile` | React single-page application served by nginx | build: `node:22.24.0-trixie-slim`; run: `nginx/nginx-unprivileged:1.30.9-alpine-slim` (replaces archived `nginxinc/nginx-unprivileged:1.27-alpine`; omits unused xslt/geoip/image-filter/njs modules) | 10.8 MiB / 13 layers | 15.6 MiB | static assets only in final stage; slim Alpine image with `apk upgrade --no-cache`; `USER 101:101`; JSON access logs to stdout |
| `exo/migrate` | `db/Dockerfile` | One-shot job applying SQL migrations (and cloud DB setup) | `node:22.24.0-alpine3.25` | 61.9 MiB / 12 layers | 153.5 MiB | `apk upgrade --no-cache`, cache mount, `--omit=dev`, unused `npm`/`corepack`/`yarn` removed (direct `node-pg-migrate` CMD), `USER 1000:1000`, `HEALTHCHECK NONE` |

Third-party images (all pinned by `@sha256` digest in `docker-compose.yml` and verified by `scripts/pin-digests.mjs --check --strict` on 30 December 2026): `postgres:16.16`, `redis:8.2.12-alpine`, `rabbitmq:3.13.7-management`, `jaegertracing/all-in-one:1.62.0`, `prom/prometheus:v2.55.1`, `prom/alertmanager:v0.28.1`, `grafana/loki:3.3.2`, `grafana/grafana:11.4.0`, `axllent/mailpit:v1.21.8`, `ghcr.io/google/cadvisor:v0.62.0`. CI vulnerability scanner (also pinned by `@sha256` digest in `scripts/scan-images.sh`): `ghcr.io/aquasecurity/trivy:0.77.0`.

All own images (including `node-base`) carry the OCI labels `title`, `version` (= `VERSION`, `ARG EXO_VERSION`), `source` and `licenses`. Full build, startup, memory and shutdown measurements: [Metrics](#metrics).

### Build pipeline

```mermaid
flowchart LR
  subgraph ctx["Build contexts (filtered by .dockerignore)"]
    S["services/"] ; I["services/inference/"] ; A["services/assistant/"] ; W["web/"] ; D["db/"]
  end
  S --> NB["node-base<br/>deps once"]
  NB -->|"named context base"| N["identity · catalog · retrieval · registry · analytics · gateway<br/>build stage (tsc) → runtime stage"]
  I --> INF["inference<br/>venv stage → runtime stage"]
  A --> AST["assistant<br/>venv stage → runtime stage"]
  W --> WEB["web<br/>vite build → nginx/nginx-unprivileged:1.30.9-alpine-slim"]
  D --> MIG["migrate"]
  N & INF & AST & WEB & MIG --> SCAN["CI: Trivy CVE gate<br/>(pinned by digest, .trivyignore.yaml)"]
  SCAN -->|"0 fixable HIGH/CRITICAL"| REG[("registry<br/>exo-name:VERSION<br/>exo-name:sha-commit")]
  CI["CI: containers job (hadolint, 148 rules)"] -.-> N
  PIN["pin-digests.mjs (24 pins)"] -.->|"base & tool digests"| NB
```

Mermaid source: [diagrams/build-pipeline.mmd](diagrams/build-pipeline.mmd) (baseline rendered copy: [diagrams/build-pipeline.svg](diagrams/build-pipeline.svg)). Order of work: `scripts/build-images.sh` runs `docker compose build` with the profile `tools` (the migration job); Compose (through Bake) builds `node-base` first, then the six Node services in parallel. In CI the `containers` job (hadolint, `check-containers`, digest-pinning check `pin-digests.mjs --check`, nginx template + JSON log test) must pass before the `images` job builds all eleven images, scans them with pinned Trivy (`scripts/scan-images.sh`), uploads the `trivy-scan` report artifact, and — only on `main` and only if the scan passes — pushes `ghcr.io/<owner>/exo-<name>:<VERSION>` and `:sha-<commit>` via `scripts/build-images.sh --push-only`.

### Layer cache strategy

| Layer | Changes when | Rebuilt on a code change? |
|---|---|---|
| Base image | the pinned digest changes | no |
| Package files + `npm ci` (`node-base`) | `package.json` or `package-lock.json` change | no |
| Compile (build stage) | any source file of the service, or of `common` | yes: that service, or all six when `common` changes |
| Final stage (`COPY dist`) | compiled output changes | yes, a few files |

The npm and pip download caches are BuildKit cache mounts (`--mount=type=cache`), so even a dependency change re-downloads only what is new, and the cache is not part of any layer. The dependency layer is shared by six images through `node-base`, so it is built and stored once. Measured cold, warm and one-line-change build times: [Metrics](#metrics).

## Containers

Limits are `deploy.resources.limits` (memory / CPU) from `docker-compose.yml`. Ports are the development published ports (all on `127.0.0.1`); in production only `web` and `grafana` are published.

| Container | Role | User / FS | Networks | Volumes | Dev port | Healthcheck | Limit |
|---|---|---|---|---|---|---|---|
| `gateway` | API gateway, only entry to services | `1000:1000`, RO | app, monitoring, public (dev) | none | 8080 | HTTP `/health/ready` (image) | 384 MiB / 0.5 |
| `identity` | accounts, tokens | `1000:1000`, RO | app, data, monitoring, mail | none | none | image | 512 MiB / 0.5 |
| `catalog` | spectra catalogue | `1000:1000`, RO | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `retrieval` | retrieval jobs | `1000:1000`, RO | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `registry` | model and result registry | `1000:1000`, RO | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `analytics` *(16 Dec)* | real-time event analytics & SSE stream | `1000:1000`, RO | app, data, monitoring | none | none | image | 384 MiB / 0.5 |
| `inference` | FastAPI inference worker (RabbitMQ) | `65534:65534`, RO | data, monitoring | none | none | image (HTTP `/health/ready`) | 256 MiB / 0.5 |
| `assistant` *(14–15 Dec)* | AI assistant (RAG + read-only tools + Gemini) | `65534:65534`, RO | app, monitoring, llm | `exo-assistant-data` | none | image (HTTP `/health/ready`) | 384 MiB / 0.5 |
| `web` | nginx SPA + API reverse proxy (JSON access logs) | `101:101`, RW | app, public | none | 8081 | `wget` `/healthz` (image) | 64 MiB / 0.25 |
| `db` | PostgreSQL 16 | root → `gosu postgres` | data, public (dev) | `exo-db-data` | 5432 | `pg_isready` | 512 MiB / 1 |
| `rabbitmq` | job and result queues | root → `gosu rabbitmq` | data, monitoring, public (dev UI) | `exo-rabbitmq-data` | 15672 | `rabbitmq-diagnostics ping` | 768 MiB / 1 |
| `redis` | stateless in-memory cache | **`999:1000`, RO** *(R3)* | data | none (`tmpfs` `/data`, `/tmp`) | none | `redis-cli ping` (env or file) | 128 MiB / 0.5 |
| `jaeger` | distributed tracing | image default | monitoring, public (dev UI) | none (in-memory, 10 000 traces) | 16686 | HTTP on admin port 14269 | 512 MiB / 0.5 |
| `prometheus` | metrics, 7-day retention | image default (`nobody`) | monitoring, public (dev UI) | `exo-prometheus-data` | 9090 | `/-/ready` | 512 MiB / 0.5 |
| `alertmanager` | alert e-mails | image default (`nobody`) | monitoring, mail, public (dev UI) | none | 9093 | `/-/ready` | 128 MiB / 0.25 |
| `loki` | central log store | image default (`10001`) | monitoring | none | none | `/ready` | 512 MiB / 0.5 |
| `grafana` | dashboards (incl. cAdvisor panels) | image default (`472`) | monitoring, public | none (provisioned) | 3000 | `/api/health` | 512 MiB / 0.5 |
| `mailpit` | local SMTP with web inbox | image default | mail, public (dev UI) | none | 8025 | `/mailpit readyz` | 128 MiB / 0.25 |
| `cadvisor` *(29 Dec, R3)* | container CPU & memory exporter for Prometheus | root (no `--privileged`), RO | monitoring | host `/`, `/var/run`, `/sys`, `/var/lib/docker` `:ro` | none | `wget` `/healthz` | 256 MiB / 0.25 |
| `migrate` (profile `tools`) | applies migrations, exits | `1000:1000` | data | none | none | none (job) | 192 MiB / 0.5 |
| `dbtools` (dev only, profile `tools`) | loads test data, runs `verify.sh` | image default | data | `db/` mounted `:ro` | none | none (job) | n/a |

Settings of every long-running service: `restart: unless-stopped` and the JSON log driver with rotation (`max-size: 10m`, `max-file: 3`). All own service images (`gateway`, `identity`, `catalog`, `retrieval`, `registry`, `analytics`, `inference`, `assistant`, `web`) plus `redis` are hardened with `init: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, and (except `web`, where nginx entrypoint scripts write rendered templates to `/etc/nginx/conf.d`) `read_only: true` with `tmpfs` at `/tmp` (and `/data` for `redis`). `cadvisor` runs with `read_only: true`, `tmpfs: [/tmp]`, `no-new-privileges:true`, explicit `:ro` host mounts and **without** `--privileged`. PostgreSQL and RabbitMQ keep their official entrypoints because they own persistent named volumes (see [Defense Q&A #1](#q1-why-do-postgresql-and-rabbitmq-start-as-root-and-drop-privileges-what-would-user-break-and-how-was-redis-fixed)). To inspect the merged configuration: `docker compose --profile '*' config --format json`.

The sum of the configured limits of the sixteen original long-running containers is **6,080 MiB RAM / 8.25 vCPU**; including `assistant` (384 MiB / 0.50), `analytics` (384 MiB / 0.50) and `cadvisor` (256 MiB / 0.25), all **nineteen** long-running containers sum to **7,104 MiB RAM / 9.50 vCPU**; the current **thirteen-container** throw-away test overlay (which moves the six `observability`-profiled containers out while keeping `assistant` and `analytics` active) sums to **4,672 MiB RAM / 7.00 vCPU**, whereas the eleven-container 5 December test baseline (before `assistant` and `analytics`) summed to **3,904 MiB RAM / 6.00 vCPU**. These are **limits, not measured use**; measured idle memory (**895 MiB** across the 13 test-stack containers) is in [Metrics](#metrics).

### Minimum host resources

Derived directly from the configured Compose limits above and the measured idle footprint ([evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md)):

- **Minimum host to launch and run the stack under light load:** **4 GiB RAM, 2 vCPUs**, and **15 GB free disk space** (for image builds and BuildKit cache). This covers the measured **895 MiB** idle footprint of the 13 test-stack containers (with `assistant` and `analytics`) plus headroom for the 6 observability containers (including `cadvisor` at 256 MiB limit), host OS, and Docker Engine.
- **Recommended host for the full 19-container stack under concurrent load:** **8 GiB RAM** (at least 7.5–8 GiB allocated to Docker Desktop / VM) and **4 vCPUs**. This accommodates the full sum of configured memory limits (**6,080 MiB** for the original 16 containers; **7,104 MiB** for all 19 containers) plus engine overhead without OOM kills or CPU throttling (the 2 January runtime metrics were captured on the author's computer, where the report of 1 January recorded **7.40 GiB RAM** for Docker Desktop and 16 logical CPUs).

## Start order and one-command launch

Starting from a clean database follows four steps: (1) `db` (`--wait`, runs `db/bootstrap/00-roles.sh` on a fresh volume); (2) `migrate` (`--profile tools`, idempotent `node-pg-migrate` as `exo_admin`); (3) **dev only** — `dbtools` (`db/scripts/load-test-data.sh`, auto-run only when `identity.users` is empty, or with `--reload-test-data`; never in prod); (4) remaining services (`--wait`).

```bash
bash scripts/stack-up.sh --build             # dev: db -> migrate -> test data (if empty) -> full stack
bash scripts/stack-up.sh --reload-test-data  # dev: explicitly reset synthetic test data (truncates tables)
EXO_VERSION=0.1.0 bash scripts/stack-up.sh --prod   # prod: db -> migrate -> full stack (no test data)
```

`migrate` and `load-test-data.sh` stay one-shot `tools` jobs rather than automatic `depends_on` services in `docker-compose.yml` because `db/test-data/01_test_data.sql` runs `TRUNCATE` across all tables (must never wipe local state on restart or run in production) and production migrations must succeed before app containers roll out (matching `cd.yml` / `infra/scripts/deploy.sh`, where app roles never hold DDL rights).

### ENV variables

Names only; values are never committed. `.env.example` is the complete list; groups:

| Group | Variables | Used by |
|---|---|---|
| Image version | `EXO_VERSION` | all own images (tag); required in production |
| Database passwords | `POSTGRES_SUPERUSER_PASSWORD`, `EXO_ADMIN_PASSWORD`, `IDENTITY_APP_PASSWORD`, `CATALOG_APP_PASSWORD`, `RETRIEVAL_APP_PASSWORD`, `REGISTRY_APP_PASSWORD`, `READONLY_PASSWORD` | db, migrate, the four DB services |
| Service secrets | `JWT_SECRET`, `INTERNAL_TOKEN`, `RABBITMQ_PASSWORD`, `REDIS_PASSWORD`, `GRAFANA_ADMIN_PASSWORD`, `ANALYTICS_ANON_SALT`, `GEMINI_API_KEY` | services, rabbitmq, redis, grafana, analytics, assistant |
| Ports (dev only) | `DB_PORT`, `GATEWAY_PORT`, `WEB_PORT`, `MAIL_UI_PORT`, `RABBITMQ_UI_PORT`, `JAEGER_UI_PORT`, `PROMETHEUS_PORT`, `GRAFANA_PORT`, `ALERTMANAGER_PORT` | override file |
| Behaviour | `MODEL_BACKEND`, `MODEL_PATH`, `MODEL_SHA256`, `ASSISTANT_MODEL_*`, `ASSISTANT_THINKING_LEVEL`, `ASSISTANT_EMBEDDING_BACKEND`, `ASSISTANT_RATE_PER_MINUTE`, `ASSISTANT_DAILY_TOKEN_BUDGET` | inference, assistant |
| Fixed in Compose | `SERVICE`, `PORT`, `NODE_ENV`, `TRUST_PROXY`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `LOKI_URL`, `DATABASE_URL`, `AMQP_URL`, `REDIS_URL`, `PLATFORM_API_URL`, `GATEWAY_UPSTREAM`, `NGINX_RESOLVER` | services, web |
| File form (production) | `<NAME>_FILE` (and `GF_SECURITY_ADMIN_PASSWORD__FILE`) for every secret above | see [Secrets](#secrets) |

## Networks

```mermaid
flowchart TB
  user(("Browser / client"))
  subgraph pub["public (published ports, 127.0.0.1 only)"]
    web["web :8081"] ; gw["gateway :8080"] ; gf["grafana :3000"]
  end
  subgraph app["app (internal)"]
    web2["web"] ; gw2["gateway"] ; idn["identity"] ; cat["catalog"] ; ret["retrieval"] ; reg["registry"] ; ana["analytics"] ; ast["assistant"]
  end
  subgraph data["data (internal)"]
    pg[("db")] ; mq[("rabbitmq")] ; rd[("redis")] ; inf["inference"]
  end
  subgraph mon["monitoring (internal)"]
    prom["prometheus"] ; lk["loki"] ; jg["jaeger"] ; am["alertmanager"] ; cad["cadvisor"]
  end
  subgraph mail["mail (internal)"]
    mp["mailpit"]
  end
  subgraph llm["llm (outbound, assistant only)"]
    ast2["assistant → Gemini API"]
  end
  user --> web
  user -. "dev + prod: grafana; dev only: gateway" .-> gf
  web --> gw2 --> idn & cat & ret & reg & ana & ast
  idn & cat & ret & reg --> pg
  ret & reg & ana --> mq --> inf
  idn --> mp
  am --> mp
  prom -. scrapes .-> idn & cad
```

Mermaid source: [diagrams/networks.mmd](diagrams/networks.mmd) (baseline rendered copy: [diagrams/networks.svg](diagrams/networks.svg)). Rules: an `internal: true` network has no route to the outside, so a compromised service cannot call out; in the base and production configurations `db` is on `data` only (neither `gateway`, `web`, nor `assistant` can reach it); `inference` is not on `app` and `gateway` defines no route to it; `cadvisor` joins `monitoring` only (no published port); `assistant` is the sole service on `llm` (outbound access to Gemini API) and does not join `data`; a container is on `public` exactly when it publishes a port (checked by `check-containers`).

## Compose files

| File | Use | Command |
|---|---|---|
| `docker-compose.yml` | **Base**: images, networks, volumes, limits, healthchecks, hardening (including non-root `redis` and read-only `cadvisor`). No secret, no published port. | never alone (but valid alone; checked) |
| `docker-compose.override.yml` | **Development**: secrets from `.env`, database URLs, ports on `127.0.0.1`, `dbtools` | loaded automatically: `bash scripts/stack-up.sh --build` or `docker compose up -d --build` |
| `docker-compose.debug.yml` | Node inspector in the six Node services (`9231–9236`) | `docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.debug.yml up -d` |
| `docker-compose.test.yml` | Throw-away stack: database in memory, no restarts, observability tools (including `cadvisor`) moved to profile `observability`, other ports | see the header of the file |
| `docker-compose.prod.yml` | **Production**: 14 Docker secrets, required image version, only `web` and `grafana` published | `EXO_VERSION=0.1.0 bash scripts/stack-up.sh --prod` |

The project name `exo-retrieval-platform` is set in the base file, so existing volumes keep working after the split and cAdvisor container labels (`com.docker.compose.project="exo-retrieval-platform"`) match the Grafana queries in `deploy/grafana/dashboards/exo-overview.json`.

## Secrets

Development: values in the owner's `.env` (ignored by Git); Compose refuses to start with `:?set in .env` when one is missing. Production: `node scripts/make-secrets.mjs` creates `./secrets/` with mode **`0700`** (owner-only traversal on Linux/macOS) and writes one random file per secret (ignored by Git; values are never printed), Compose mounts each as `/run/secrets/<name>`, and each program reads it through `<NAME>_FILE`:

| Program | How the file is read |
|---|---|
| Node services | `@exo/common` `loadSecretEnv()` runs first in `main.ts` (before tracing and logging read their settings); sets `X` from `X_FILE`; fails clearly when both are set or the file is unreadable; expands `${NAME}` inside `*_URL` values |
| Inference & assistant | `secret_env.py` with the same rules |
| PostgreSQL bootstrap | `db/bootstrap/00-roles.sh` reads `*_PASSWORD_FILE` |
| Migration job | `db/docker-entrypoint.sh` reads `EXO_ADMIN_PASSWORD_FILE` into `PGPASSWORD` |
| Redis, RabbitMQ, Grafana | Grafana: `GF_SECURITY_ADMIN_PASSWORD__FILE`; Redis (running as `999:1000`): shell command reads `REDIS_PASSWORD_FILE`; RabbitMQ: wrapper entrypoint (`RABBITMQ_DEFAULT_PASS_FILE` is rejected by RabbitMQ 3.13 as deprecated) |

The `${NAME}` substitution inserts the value into the URL as it is, without percent-encoding; this is safe because `make-secrets.mjs` writes hexadecimal values.

## Image vulnerability scanning (Trivy)

`scripts/scan-images.sh` scans all **11** built `exo/*` images in CI job `images` (`.github/workflows/ci.yml`) **before** `scripts/build-images.sh --push-only`:

- **Scanner:** `ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36` (pinned by version & digest, verified by `pin-digests.mjs`).
- **Policy:** `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 --ignorefile /work/.trivyignore.yaml`. Fixable `HIGH`/`CRITICAL` CVEs fail the build and block GHCR push; `.trivyignore.yaml` requires `id`, `statement`, and `expired_at` (`YYYY-MM-DD`, max 90 days) and currently holds `vulnerabilities: []`.
- **Evidence (2 Jan 2027, [evidence/trivy-scan-2027-01-02.md](evidence/trivy-scan-2027-01-02.md), commit `bfe9343`):** **Passed: 11, Failed: 0** (`0` fixable `HIGH`/`CRITICAL` CVEs across all 11 images, `.trivyignore.yaml` empty; CI job `images` also archives a `trivy-scan` artifact on every run). The first scan of 30 December ([evidence/trivy-scan-2026-12-30.md](evidence/trivy-scan-2026-12-30.md)) shows the result after the fixes; before them the scan caught 0 app-dependency CVEs (`app/node_modules`, Python `requirements.txt`) but flagged 18 Debian 12 OS CVEs, 36 CVEs in the unused bundled `npm` CLI (incl. 1 `CRITICAL`), and 12 Alpine `busybox` CVEs across `web` and `migrate`; upgrading Node bases to `22.24.0-trixie-slim` / `22.24.0-alpine3.25`, removing unused runtime `npm`/`corepack`/`yarn`, and adding `apk upgrade --no-cache` resolved every finding at source.

## Debugging

`docker-compose.debug.yml` starts the six Node services with `--inspect=0.0.0.0:9229` and publishes the inspector on `127.0.0.1` ports 9231 (`identity`), 9232 (`catalog`), 9233 (`retrieval`), 9234 (`registry`), 9235 (`gateway`), 9236 (`analytics`). VS Code `launch.json` entry (change the port per service):

```json
{ "type": "node", "request": "attach", "name": "identity in Docker", "address": "127.0.0.1", "port": 9231,
  "localRoot": "${workspaceFolder}/services", "remoteRoot": "/app", "restart": true }
```

The inspector gives full control of the process; it is bound to `127.0.0.1` and must never be combined with `docker-compose.prod.yml`.

## Metrics

All numbers below come from [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md) (`Passed: 79  Failed: 0`). The inference service ran the stub backend, as the 8-bin test data of `e2e.sh` need, so its idle memory and start time do not include the trained model. The values were printed by `node scripts/container-metrics.mjs --baseline b3ccb14 --yes-prune --e2e` at commit `bfe9343` on Docker 29.1.3 / Compose 2.40.3-desktop.1 and Node v24.20.0, on the computer whose report of 1 January recorded x86_64, 16 logical CPUs and 7.40 GiB RAM for Docker Desktop. The script could not write its report at the end of this run, so the file was made from its console output (said in the file). The 5 December run of the same script is kept in [evidence/container-metrics-2026-12-05.md](evidence/container-metrics-2026-12-05.md).

| Measurement | Source section | Measured value (2 January 2027) |
|---|---|---|
| Cold build of the baseline layout (`b3ccb14`, 8 images) | `baseline` | **71.0 s** |
| Cold build of all images (`--no-cache`, build cache pruned first) | `build` | **82.4 s** |
| Warm rebuild, nothing changed | `build` | **4.7 s** |
| Rebuild after a one-line change in `catalog` | `build` | **5.5 s** (dependency layers come from the cache; only the compile and the last layers are rebuilt) |
| Image sizes after (`0.1.0`, 11 images), compressed content / uncompressed rootfs | `size` | `node-base` 101.0 / 332.6 MiB; 6 Node services 101.1 / 333.0–333.2 MiB (22 layers); `inference` 88.3 / 235.5 MiB; `assistant` 126.4 / 385.7 MiB; `web` 10.8 / 15.6 MiB; `migrate` 61.9 / 153.5 MiB — all under the 1 GB / 500 MB limits |
| Before → after, the same 8 images that existed in the baseline | `baseline`, `size` (sum computed from the rows) | compressed **632.7 → 666.5 MiB**, uncompressed **2105.9 → 2070.1 MiB**. Compressed size grew mainly because `inference` now carries `numpy` and the model bundle (52.9 → 88.3 MiB); `web` shrank (20.9 → 10.8 MiB) |
| Sum of all image sizes, as the script prints it (shared layers counted in every image) | `size` | 632.6 → 894.1 MiB content (2105.8 → 2789.0 MiB uncompressed); the "after" sum has three more images (`node-base`, `analytics`, `assistant`), so it is not a like-for-like comparison |
| Cold start to all 13 test-stack containers healthy | `startup` + `e2e` | **41.2 s** (`db` 6.4 s, `migrate` 2.0 s, test data 2.0 s, remaining services 30.8 s); 13/13 healthy; `scripts/e2e.sh` **Passed: 37, Failed: 0** |
| Idle memory per container (60 s after e2e traffic) | `memory` | Total **895 MiB** across 13 containers: `redis` 6.8 / 128 MiB, `web` 13.1 / 64 MiB, `mailpit` 16.3 / 128 MiB, `inference` 42.7 / 256 MiB, `gateway` 64.6 / 384 MiB, `analytics` 67.1 / 384 MiB, `catalog` 67.6 / 384 MiB, `identity` 69.8 / 512 MiB, `registry` 73.7 / 384 MiB, `retrieval` 74.6 / 384 MiB, `db` 101.9 / 512 MiB, `assistant` 146.5 / 384 MiB, `rabbitmq` 150.4 / 768 MiB — all below 90% of the limit |
| Container runtime audit (limits, users, read-only root, privileges) | `audit` | **13/13 PASS**: the engine enforces CPU and memory limits, no container is privileged, own services run non-root (`1000:1000`, `65534:65534`, `web` `101:101`) |
| Exit codes and time of a graceful stop (`docker compose stop`) | `stop` | **5.6 s** total; exit codes **0** (`db`, `gateway`, `mailpit`, `rabbitmq`, `redis`, `web`) or **143** (the other seven); **0** containers killed with `137` |

## Defense Q&A (expert review questions)

### Q1. Why do PostgreSQL and RabbitMQ start as root and drop privileges, what would `user:` break, and how was Redis fixed?

- **Why official entrypoints start as UID 0:** `postgres:16.16` (`exo-db-data` → `/var/lib/postgresql/data`) and `rabbitmq:3.13.7-management` (`exo-rabbitmq-data` → `/var/lib/rabbitmq`) mount Docker named volumes initially owned by `root:root`. Their `docker-entrypoint.sh` scripts run briefly as root solely to `chown` volume permissions (`0700` on `PGDATA`; owner-only `0400`/`0600` on `.erlang.cookie` and Mnesia) and immediately drop privileges via `gosu postgres` (`999:999`) / `gosu rabbitmq` — neither `postgres` (which aborts if UID 0) nor `beam.smp` runs as root.
- **What `user:` or `cap_drop: [ALL]` in Compose would break:** on a fresh `root:root` volume, `initdb` and `.erlang.cookie` creation fail with `Permission denied` without an external pre-chown step; `cap_drop: [ALL]` strips `CAP_SETUID`/`CAP_SETGID`/`CAP_CHOWN` and breaks `gosu`; an arbitrary UID missing from `/etc/passwd` breaks `initdb` user lookup.
- **Redis fix (R3):** previously `command: [sh, -c, "... exec redis-server ..."]` set `$1 = sh`, bypassing `redis:8.2.12-alpine`'s `setpriv --reuid redis` drop. Because Redis here is a stateless cache (`--save "" --appendonly no`) with no persistent volume, `docker-compose.yml` now sets `user: "999:1000"` (`redis:redis` in `redis:8.2.12-alpine`), `read_only: true`, `tmpfs: [/data, /tmp]`, `cap_drop: [ALL]`, `no-new-privileges:true`, and `init: true`.

### Q2. Why are secret files mode `0644`, what is the risk on a shared host, and how is it mitigated?

- **Why `0644`:** Compose bind-mounts `./secrets/<name>` preserving host UID/GID and mode, while containers run under five distinct non-root UIDs (`1000`, `65534`, `999:1000`, `999:999`, `472`); a `0600` operator-owned file fails with `EACCES` for other UIDs.
- **Risk on a shared host:** another local OS account able to traverse `./secrets/` could read the secret files.
- **Mitigations:** (1) `scripts/make-secrets.mjs` sets mode **`0700`** on `./secrets/` (`mkdirSync`/`chmodSync`), blocking host directory traversal by other local users while Docker (root) still bind-mounts the files; (2) on multi-tenant Linux hosts, use a shared secrets group (`0640` + `group_add`) or Swarm/Kubernetes `tmpfs` secrets (`mode: 0400`); (3) in Azure Container Apps (`infra/main.bicep`), host secret files do not exist — secrets stay in **Azure Key Vault** via Managed Identity `id-exo-app`.

### Q3. What happens on `docker compose stop` while `inference` handles a message?

1. **Signal (`docker-compose.yml`):** `init: true` (`tini` as PID 1) forwards `SIGTERM`; `stop_grace_period: 20s` gives 20 s before `SIGKILL`.
2. **Lifespan shutdown (`services/inference/main.py:42-47`, `services/inference/api.py:119-125`):** `uvicorn.run(..., timeout_graceful_shutdown=15)` stops new HTTP connections and exits FastAPI `lifespan`, invoking `on_shutdown()` → `worker.stop()` (`main.py:39`).
3. **In-flight message drain (`services/inference/worker.py:234-245`):** `Worker.stop(timeout=10)` sets `self._stopping`, calls `conn.add_callback_threadsafe(ch.stop_consuming)` (`prefetch_count=1` at line `206` bounds in-flight work to 1 message), and joins the thread up to `10 s` so `on_message` → `_process` → `handle` (`worker.py:110-192`) finishes inference, publishes `InferenceCompleted` with broker confirms (`ch.confirm_delivery()`, line `205`), and sends `ch.basic_ack` (line `189`); then `run_forever()` sets `connected = False` and closes AMQP (`worker.py:226-227, 247-253`).
4. **Timeout safety:** `basic_ack` runs **only after** confirmed `publish` (`worker.py:188-189`); an unacked message is redelivered by RabbitMQ and deduplicated by deterministic answer IDs + `retrieval`'s transactional inbox (`db/migrations/0010_messaging.sql`).
5. **Exit code `143` vs `137`:** POSIX encodes signal exit as `128 + signal`: `SIGTERM` (`15`) → **`143`** (graceful signal exit after cleanup hooks), whereas `SIGKILL` (`9`, timeout kill) → **`137`**. `gateway` calls `process.exit(0)` (`services/gateway/src/main.ts:40-44`), while NestJS `app.enableShutdownHooks()` (`services/common/src/bootstrap.ts:48`) and Uvicorn/`tini` return `143` after closing connections (all 11 baseline containers stopped in **4.4 s**, `0` killed with `137`). `scripts/container-metrics.mjs` accepts `0` or `143` and fails on `137`.

## Measure and verify

Requirements: Docker Desktop (Compose 2.24 or newer, BuildKit), Git Bash, Node.js 22. About 15 GB of free disk space for the baseline build.

```bash
# 1. static checks (seconds; the same as in CI)
node scripts/check-containers.mjs               # Passed: 148  Failed: 0
# 2. verify or refresh pinned base/third-party/scanner digests (needs registry access)
node scripts/pin-digests.mjs --check --strict   # 24/24 ok
node scripts/pin-digests.mjs --update           # refresh digests when updating tags
# 3. build and scan all 11 images with pinned Trivy (writes Markdown evidence report)
bash scripts/build-images.sh
bash scripts/scan-images.sh --out "docs/containerization/evidence/trivy-scan-$(date +%F).md"
# 4. one-command development start (db -> migrate -> test data if empty -> full stack) + e2e
bash scripts/stack-up.sh --build
bash scripts/e2e.sh http://localhost:8080
# verify non-root Redis, JSON web logs and cAdvisor metrics:
docker inspect --format '{{.Config.User}}' exo-retrieval-platform-redis-1     # 999:1000
docker compose logs --tail 5 web                                              # JSON lines with "service":"web"
docker compose exec -T prometheus wget -qO- 'http://cadvisor:8080/healthz'    # ok
docker compose down
# 5. full benchmark & metrics snapshot (records both content and uncompressed sizes)
node scripts/container-metrics.mjs --baseline b3ccb14 --yes-prune --e2e
# 6. production variant (isolated project `-p exo-prod` so existing dev volumes and passwords stay untouched)
node scripts/make-secrets.mjs
EXO_VERSION=0.1.0 docker compose -p exo-prod -f docker-compose.yml -f docker-compose.prod.yml up -d --wait db
EXO_VERSION=0.1.0 docker compose -p exo-prod -f docker-compose.yml -f docker-compose.prod.yml --profile tools run --rm migrate
EXO_VERSION=0.1.0 docker compose -p exo-prod -f docker-compose.yml -f docker-compose.prod.yml up -d --wait
EXO_VERSION=0.1.0 docker compose -p exo-prod -f docker-compose.yml -f docker-compose.prod.yml down -v
```

## Decisions

| Decision | Alternatives | Why |
|---|---|---|
| Debian slim for the Node services, inference and assistant | Alpine (musl), distroless | `identity` uses native `argon2` prebuilt for glibc, and Python wheels (`numpy`, `qdrant-client`) target glibc; musl needs compilers in the image. Distroless has no shell/Python for healthchecks or `docker exec` debugging. Alpine is used where nothing glibc-native is installed (`db`, `web`, `redis`, `cadvisor`) |
| `nginx/nginx-unprivileged:1.30.9-alpine-slim` for `web` | legacy `nginxinc/nginx-unprivileged:1.27-alpine`, full `1.30.9-alpine` | `nginxinc/` is archived and 1.27 is EOL; `nginx/nginx-unprivileged` is the active official repository. The `-alpine-slim` variant keeps `gettext-envsubst`, BusyBox `wget`, and `USER 101` while omitting unused xslt/geoip/image-filter/njs modules (smaller image and smaller CVE surface) |
| One shared `node-base` image | one image per service with its own `npm ci`; one fat image | dependency layer built and stored once for six services; each service still deploys independently |
| Base + override files | one file with profiles; separate full files per environment | base holds everything equal everywhere (images, limits, healthchecks, hardening), preventing dev/prod drift |
| `scripts/stack-up.sh` for one-command start | automatic `migrate` + `load-test-data` `depends_on` in Compose | `01_test_data.sql` truncates all tables and must never run on restart or in production; `migrate` stays an explicit job matching `cd.yml` |
| `cadvisor` (`ghcr.io/google/cadvisor:v0.62.0`) read-only without `--privileged` | `--privileged` cAdvisor, ad-hoc `docker stats` only | closes rubric B4.4 (live Prometheus + Grafana container CPU/memory metrics) while respecting the rubric's ban on `--privileged` and `network_mode: host`; `--store_container_labels=false` + `--whitelisted_container_labels=com.docker.compose.project,com.docker.compose.service` bounds Prometheus cardinality |
| Pinned Trivy CLI container (`scripts/scan-images.sh`) before GHCR push | unpinned GitHub Action, manual `docker scout` | pinned by both version and `@sha256` digest (checked by `pin-digests.mjs`), runs identically locally and in CI, and blocks GHCR push on fixable `HIGH`/`CRITICAL` CVEs while keeping `.trivyignore.yaml` explicit and auditable |
| Hardened non-root `redis` (`user: "999:1000"`, `read_only: true`, `cap_drop: [ALL]`) | leaving default entrypoint (ran as root because of `sh -c`) | stateless cache (`--save "" --appendonly no`) has no persistent volume needing root `chown`; fixes the root gap cleanly |
| `NAME_FILE` convention + `0700` `./secrets/` directory | Compose secrets read directly; local Vault container | works uniformly for official images and our services; `0700` blocks other local users on a shared host; Azure Key Vault replaces host files in the cloud |
| Numeric `USER` | named user | Kubernetes `runAsNonRoot` and hadolint accept numeric UIDs without consulting `/etc/passwd` |
| Digest pinning by script (`scripts/pin-digests.mjs`) | manual pinning | resolves OCI index digests via `docker buildx imagetools inspect` and checks all 24 references in CI |
| Metrics script in Node (`scripts/container-metrics.mjs`) | Bash | runs on Git Bash and CI, parses JSON reliably, and streams `docker export` to measure uncompressed rootfs sizes portably across containerd and overlay2 |

## Changes made for the cloud deployment (10–11 December 2026)

* `web/nginx.conf` is a **template** (`/etc/nginx/templates/default.conf.template`, rendered by the nginx entrypoint from `GATEWAY_UPSTREAM` and `NGINX_RESOLVER`, with defaults set by `web/docker-entrypoint.d/16-exo-upstream.envsh`), so the same image runs in Compose and in Azure Container Apps. `web/scripts/test-nginx-template.sh` verifies both rendering and structured JSON access logs (17 checks in CI `containers` job).
* `db/Dockerfile` also contains `db/cloud/setup.mjs` and the seed files: the **same image** that applies migrations runs the cloud database jobs (roles, seed, account promotion); the default command is unchanged.
* `services/inference` can fetch its model artifact from Azure Blob Storage with a managed identity (`MODEL_URL` + mandatory `MODEL_SHA256`; `artifact_store.py`, 17 tests).
* CI jobs `db-cloud` and `infra`, plus `scripts/mirror-third-party.sh` which copies pinned RabbitMQ and Redis images (by digest) to GHCR so Azure does not hit Docker Hub anonymous pull limits ([docs/cicd](../cicd/README.md)).

## Known limitations

- **Persistent-volume third-party images (`db`, `rabbitmq`) and `cadvisor`:** PostgreSQL and RabbitMQ keep their official entrypoints (start as root, chown persistent volumes, drop privileges via `gosu`); `cadvisor` runs read-only without `--privileged` over `:ro` host mounts to read cgroup/Docker stats. All own images and `redis` run strictly non-root with `cap_drop: [ALL]` and `no-new-privileges:true`.
- **cAdvisor host-path caveat on non-standard Docker runtimes:** `/var/lib/docker` and `/sys` `:ro` mounts work on standard Linux Docker Engine and Docker Desktop (WSL2), but rootless Docker or remote contexts may restrict cgroup visibility; `docker-compose.test.yml` moves `cadvisor` and the other observability services into the optional `observability` profile so automated tests never depend on host mounts.
- **Runtime measurements are from one laptop run:** the sizes, times and memory in [Metrics](#metrics) come from a single run on Docker Desktop (16 logical CPUs); build and start times vary with the host and its cache and network, so they are not a performance guarantee.
- **Unfixed OS CVEs in Trivy gate:** `scripts/scan-images.sh` passes `--ignore-unfixed` so CI is gated on actionable fixable `HIGH`/`CRITICAL` CVEs rather than unpatched upstream OS advisories; unfixed advisories remain inspectable locally by running `TRIVY_IGNORE_UNFIXED=0 bash scripts/scan-images.sh`.
- **`node-base` uses `deploy.replicas: 0`** (Compose 2.40 rejects `additional_contexts: base: service:node-base` when `node-base` is in an inactive profile).
- **Compose feature floor:** `additional_contexts` (Compose 2.17+), `!reset` and `!override` (2.24+). Older Compose versions fail with a clear error.
- **Host permissions on Windows:** `scripts/make-secrets.mjs` enforces `0700` on `./secrets/` on Linux/macOS; on Windows, POSIX `chmod` is a no-op and NTFS directory ACLs protect the folder.

## Use of AI tools

Claude (Anthropic) and Antigravity (Google) assisted with the Dockerfiles, Compose files, scripts, CI fixes, observability panels and this document from the rubric and the existing code; the author reviews every change and commits on his own computer, and is responsible for the result. The measured numbers in this document come from [evidence/container-metrics-2027-01-02.md](evidence/container-metrics-2027-01-02.md) and [evidence/trivy-scan-2027-01-02.md](evidence/trivy-scan-2027-01-02.md) (both at commit `bfe9343`), from the earlier runs where their date is given, or from the 30 December 2026 live Docker verification.
