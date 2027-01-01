# CI/CD pipeline (criterion 13)

**Status:** the continuous-integration part (`ci.yml`, 11 jobs: `node`, `web`, `python`, `assistant`, `ml`, `integration`, `sonarcloud`, `containers`, `db-cloud`, `infra`, `images`, plus `integrity.yml` 3 jobs) runs on GitHub Actions: one failing run (#10 on `4e7cee0`, 15 December 2026: Prettier and nginx-template checks) was fixed by the next push, and every completed run from `73b0276` to `22d905f` (15–16 December) is green (#14 was cancelled by the following push) ([evidence/ci-runs-2026-12-18.md](evidence/ci-runs-2026-12-18.md)). The continuous-deployment part (`cd.yml`, `uptime.yml`) **deploys to Azure since 18–19 December 2026**: the first deployment took four failing runs that each exposed a problem only the real cloud could show (all fixed in the code), then release #27 succeeded; a release triggered by a green CI run and approved (#32) succeeded; a deliberately bad release (#33) failed without touching the running platform; `uptime` checks the public URL ([evidence/ci-runs-2026-12-19.md](evidence/ci-runs-2026-12-19.md), [docs/cloud](../cloud/README.md)). The latest verified green CI run (#34, `9dabe41`, 30 December 2026) passed all 11 jobs. Marks: ✅ = verified by a command or a recorded run; 🟡 = verified locally only; ⚠️ = limitation.

## Context

A platform that archives and publishes retrieved parameters of exoplanet atmospheres has to be trusted: a wrong release would put wrong numbers next to the identifier a paper cites. The pipeline therefore does three things automatically for every change: it **proves the change** (lint, tests with a coverage threshold, dependency audit, quality gate, container rules), **builds identical images** and stores them under the commit hash, and **ships the exact images that passed** to the cloud, behind a manual approval, with an automatic return to the previous version if the new one does not come up healthy.

![Pipeline](diagrams/pipeline.svg)

*Figure 1 – CI (`ci.yml`), then CD (`cd.yml`), then the uptime check (`uptime.yml`). `integrity.yml` runs beside them. Source: [pipeline.dot](diagrams/pipeline.dot); the CI job `infra` compares it with the workflow files (`scripts/check-pipeline-diagram.mjs`: jobs, their order, coverage gates, number of images), so a change of these without a new diagram fails the build; the steps inside `cd` are compared by hand.*

## Claimed → where → how to check

### Minimum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Pipeline in a public repository, runs on every push | ✅ | `.github/workflows/ci.yml` (push to `main`, every pull request, manual) | Actions → `ci`; latest run [#8](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/48822802651) is green (7 jobs) |
| Build, static checks and format check | ✅ (all steps ran on GitHub, runs #11–#15) | jobs `node` (ESLint, Prettier format check, TypeScript build), `web` (ESLint, Prettier format check, type check and Vite build), `python`, `ml` (pyflakes), `containers` (hadolint) | open the job logs; locally: `cd services && npm run lint && npm run format:check && npm run build`; `cd web && npm run lint && npx prettier --check . && npm run build` |
| Automated tests run in the pipeline | ✅ (the `web` coverage gate and Playwright E2E, added on 15–16 December, passed on GitHub from run #12) | `node` (unit + `fast-check`, coverage ≥ 75 % + workspace-sync guard), `web` (139 Vitest tests in 23 files, `@vitest/coverage-v8` ≥ 88 % across all `web/src/` and core + Playwright E2E & 68 `axe-core` checks: `131` passed, `3` viewport-skipped), `python` (`Hypothesis`, ≥ 88 %), `assistant` (≥ 86 %), `ml` (≥ 88 %), `integrity` (≥ 94 %), `integration` (real PG/MQ/Redis; coverage ≥ 84 %, e2e, OpenAPI/AsyncAPI contracts) | job logs, JUnit XML & coverage artifacts ([docs/testing/ci-artifacts.md](../testing/ci-artifacts.md)) |
| Failures stop the pipeline and are visible | ✅ | `images` and `cd` start only after the checks succeed; runs [#2](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/47534461967) and [#3](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/48069940733) failed at lint / hadolint, and `images` was skipped | the two links (see [Evidence](#evidence)) |
| Deployment automated | ✅ | `.github/workflows/cd.yml` → `infra/scripts/deploy.sh` | `cd` #32: started by the green CI run #25, deployed after the approval ([Evidence](#evidence)) |
| Secrets not in the repository | ✅ | Azure access by OIDC (no secret), Azure and database secrets in Key Vault; GitHub holds only three identifiers (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`) and the optional `SONAR_TOKEN` | `grep -rn "password\|secret" .github/workflows/` shows names and a few throw-away test values for the CI databases, no real secret |
| Description of the pipeline | ✅ | this document; comment headers of the three workflow files | read |

### Maximum requirements (at least two of the five directions)

| Direction | Claimed | State | Where | How to check |
|---|---|---|---|---|
| **D1 Advanced CD** | rollback; automatic database migration; health-gated rollout; manual approval; environments | ✅ (approval, migration, health-gated rollout and the refused bad release observed on Azure: #27, #32, #33) / 🟡 (automatic rollback after a failed verification: tested with the fake CLI only) | `deploy.sh release` (migrate job → apps → verify → rollback to the previous tag); GitHub Environment `production` with a required reviewer; single-revision mode keeps the old revision serving until the new one is ready | `bash infra/scripts/test-scripts.sh` (99 checks, among them: failed migration leaves the apps untouched; failed verification → rollback; invalid tag refused); [Rollback](#rollback) |
| **D2 Containerization** | every service has an image, built in CI and published | ✅ | eleven images, `images` job, `ghcr.io/<owner>/exo-<name>:sha-<12>` and `:0.1.0` | [docs/containerization](../containerization/README.md); GHCR packages |
| **D5 Infrastructure as code** | the whole target environment is created from files and checked in CI | ✅ (files, compiled and linted locally and by the CI job `infra` on GitHub; the deployment of 19 December 2026 was created from them) | `infra/*.bicep`; job `infra` (compile + lint, shellcheck, script tests) | job `infra` |
| D3 Observability | pipeline results are visible; the deployed system has logs, metrics, alerts | ⚠️ partial | run summaries and `deploy-log` artifact; `uptime.yml`; Azure Monitor ([docs/cloud](../cloud/README.md#monitoring-and-alerts)) | not claimed as a separate direction |
| D4 Quality gates | coverage thresholds, audit, SonarCloud quality gate | ⚠️ partial | `node`, `web`, `python`, `assistant`, `ml`, `integration` thresholds; `npm audit` / `pip-audit` (0 findings in the audited manifests); job `sonarcloud`; `axe-core` WCAG 2.1 AA in `web` | SonarCloud runs only after the author has set `SONAR_TOKEN`; without it the job says so and passes, it is **not** a gate until then. No automated performance gate in CI |

Claimed for the maximum: D1, D2 and D5 (three directions, two are required).

### Penalties of the rubric

| Penalty | State | Note |
|---|---|---|
| No automatic trigger | ✅ | `push` / `pull_request` / `workflow_run` |
| Pipeline red | current state: [runs of `ci`](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml) | #34 (`9dabe41`, 30 Dec) is green; #35 (Prettier in `web`) and #36 (JUnit runner in `infra`, `DEF-057`) failed and were fixed by the next change. On 1 January 2027 two faults turned `ci` red (`DEF-063`, `DEF-064`); both were fixed, `ci` #41 (`0132053`) and `ci` #42 on the tagged commit `bfe9343` are green. Earlier failing runs (`#2`, `#3`, `#10`, `#17`, `#21`, `#22`, `#24`, `#33`) are kept as evidence |
| Secrets in the repository | ✅ none | see above |
| Deployment only by hand | ✅ | releases start from a green CI run on `main` and wait only for the approval (#32) |
| Tests not run in the pipeline | ✅ | listed above |

## The pipelines

### Tool and what is automated

**Tool:** GitHub Actions (workflow files in `.github/workflows/`, hosted `ubuntu-24.04` runners, free for a public repository). The Azure side is reached with OIDC; the images are stored in GitHub Container Registry with the automatic `GITHUB_TOKEN`.

| Stage | Automated by | Why it is automated |
|---|---|---|
| Lint and format check | `node`, `web`, `python`, `ml`, `containers` | the same rules on every push, not on the author's good intentions |
| Build | `node`, `web`, `images` | a change that does not compile or bundle never reaches an image |
| Tests with coverage gates, end-to-end, contract | `node`, `web`, `python`, `ml`, `integration`, `db-cloud`, `infra` | the numbers in the documents are produced by the same commands |
| Dependency audit, static analysis | `node`, `python`, `sonarcloud` | known-vulnerable packages and code smells are found before a release |
| Artifacts (images) | `images` | one build, stored under the commit hash, deployed unchanged |
| Deployment, verification, rollback | `cd` | no manual steps between a green commit and a running, checked service (except the approval) |
| Availability check | `uptime` | the public address is tested without a person |

### `ci.yml` – prove the change

The checks start in parallel on every push to `main` and every pull request; only `integration` and `sonarcloud` wait for `node` and `python`, and `images` waits for all ten. A second push to the same branch cancels the older run (concurrency group).

| Job | What it checks |
|---|---|
| `node` | install, ESLint, Prettier format check (`npm run format:check`), TypeScript build of all services, workspace-sync coverage self-test (`coverage.test.mjs`), registry JSON export schema check (`scripts/check-export-schema.mjs`), unit + `fast-check` property tests with coverage (≥ 75 % L / 84 % B / 78 % F), `npm audit` for services and migrations; uploads `coverage-node-unit` & `junit-node-unit` |
| `web` | web interface: ESLint, Prettier format check, type check and production build (`tsc -b && vite build`), unit and component tests (`139` tests in `23` files; Vitest + `@vitest/coverage-v8` gate ≥ 88 % L / 80 % B / 80 % F across all `web/src/` and core, `reportOnFailure: true`), and Playwright end-to-end & `axe-core` WCAG 2.1 AA checks (`131` passed, `3` viewport-skipped across desktop Chrome + Pixel 7); uploads `coverage-web`, `junit-web-vitest`, `junit-web-playwright`, `playwright-report`, and `playwright-traces` (`retain-on-failure-and-retries`, `if: always()`) |
| `python` | inference service: pyflakes, unit tests with coverage (≥ 88 %, `branch = True`, including `Hypothesis` property tests, failure-tolerant), `pip-audit`; uploads `coverage-python` & `junit-python` |
| `assistant` | AI assistant service: pyflakes, unit/API tests with failure-tolerant coverage (≥ 86 %), `pip-audit`, corpus/prompt/paper snapshot checks, retrieval quality gates, and 17 scripted dialogs; uploads `coverage-assistant` & `junit-assistant` |
| `ml` | training code: pyflakes, tests with failure-tolerant coverage (≥ 88 %, `branch = True`), tests of the K1/K4 benchmark exporter (`ml/scripts/test_export_heldout_csv.py`), model artifact, evidence and database seed in sync with the inference service; uploads `coverage-ml` & `junit-ml` |
| `integration` | PostgreSQL 16, RabbitMQ, Redis as service containers; roles and migrations as in the database image; database rules (`verify.sh`, 44 checks); unit + integration tests (≥ 84 % L / 85 % B / 84 % F); the services are started and an end-to-end test goes through the gateway; HTTP contract test against OpenAPI and AsyncAPI validation; uploads `coverage-node-all` & `junit-node-all` |
| `sonarcloud` | static analysis and quality gate (needs `SONAR_TOKEN`, see above) |
| `containers` | hadolint on every Dockerfile; container rules (148 checks over Dockerfiles, `.dockerignore`, the five Compose files, cAdvisor/Prometheus/Grafana wiring, Redis non-root hardening, nginx JSON logs, Trivy CI gate and `stack-up.sh`); base, third-party and Trivy images pinned by digest (24 references); the web image's nginx template rendered and tested with a real nginx (17 checks, including structured JSON access logs) |
| `db-cloud` | the database set-up script for a *managed* server (no superuser): unit tests and 17 end-to-end checks on PostgreSQL 16 |
| `infra` | Bicep: compile and lint both templates; shellcheck (`infra/scripts/*.sh`, `scripts/{build-images,mirror-third-party,scan-images,stack-up}.sh`, `web/scripts/*.sh`, `db/cloud/*.sh`); the deployment scripts run against a fake `az` (99 checks); the K1/K4 measurement script against a fake platform API (`node --test scripts/measure-kpi.test.mjs`, 11 tests) the availability script (`scripts/uptime-report.test.mjs`, 7 tests), the scripts of the usability test (`scripts/ux-*.test.mjs`) and the Python JUnit runner (`scripts/test_unittest_junit.py`); the CI/CD diagram against the workflow files (`scripts/check-pipeline-diagram.mjs`); links and anchors of `docs/testing` (`scripts/check-testing-links.mjs`) |
| `images` | after all of the above: builds the eleven images (shared base first); scans all eleven built images for fixable `HIGH`/`CRITICAL` CVEs using Trivy pinned by version and `@sha256` digest (`scripts/scan-images.sh`, `.trivyignore.yaml`, uploads `trivy-scan` artifact on every run); **only on `main` and only after the CVE scan passes**, pushes `ghcr.io/<owner>/exo-<name>:<version>` and `:sha-<12 characters of the commit>`, and mirrors the two third-party images (RabbitMQ, Redis; by digest) to the same registry |

The images are built **once** and the same bytes are deployed: CD never rebuilds, it uses the `sha-` tag of the commit that passed.

### Artifacts

| Artifact | Produced by | Where it lives | Used for |
|---|---|---|---|
| Docker images `exo-<name>` (eleven: `gateway`, `identity`, `catalog`, `retrieval`, `registry`, `analytics`, `inference`, `assistant`, `web`, `migrate` and the shared build base `node-base`), tags `<version>` and `sha-<12 characters>` | `images` (only on `main`) | GitHub Container Registry, `ghcr.io/<owner>/` | deployed by `cd` without rebuilding; rollback by tag |
| `exo-rabbitmq:3.13.7`, `exo-redis:8.2.12` (copies of the third-party images, by digest) | `images` (`scripts/mirror-third-party.sh`) | same registry | pulled by Azure without a Docker Hub limit |
| `coverage-*`, `junit-*`, `playwright-report`, `playwright-traces` (90-day retention, `if: always()`) | `node`, `integration`, `web`, `python`, `assistant`, `ml`, `db-cloud`, `infra`, `integrity` | workflow run → Artifacts | machine-readable test reports, failure coverage, HTML report, and traces of failed/retried Playwright runs (full inventory & live examples in [docs/testing/ci-artifacts.md](../testing/ci-artifacts.md)) |
| `trivy-scan` (Markdown CVE scan report for all 11 platform images) | `images` (`scripts/scan-images.sh`) | workflow run → Artifacts | audit trail of image vulnerability scanning before GHCR push |
| `deploy-log` (the log of a release) | `cd` | workflow run → Artifacts | audit of a deployment; the database password is removed from it |
| Run summary (tag, previous tag, address, what-if of the plan) | `cd` | workflow run page | what the approver reads before pressing approve |

### `cd.yml` – ship what passed

1. **Trigger.** CI finished successfully for a push to `main` → tag `sha-<12 characters>`; or a manual run with an explicit tag.
2. **`plan`.** OIDC login; `az deployment group what-if` shows what the template would change in the resource group; written to the run summary. Changes nothing.
3. **Approval.** The `deploy` job is bound to the GitHub Environment `production`, which has the author as required reviewer: the run waits until he approves.
4. **`deploy`.** `deploy.sh release <tag>`: (a) infrastructure and the four jobs with the new tag, apps not touched; (b) job `exo-migrate`, a failure ends the run here and the running version stays; (c) apps with the new tag in *single revision* mode, so the old revision keeps serving until the new one is ready; (d) verify: every app's latest revision is the ready one, its health state is `Healthy` and for the seven apps built from this repository its image has the requested tag; then the smoke test through the public URL (register a throw-away account, log in, upload a spectrum, run a retrieval job through RabbitMQ and the model service, check the result and its provenance); (e) when the apps deployment or the verification fails, the previous tag is deployed again and the run is marked **failed**; its image check covers every app except RabbitMQ and Redis (third-party images that are not rebuilt).
5. **Summary.** The run summary shows the tag, the previous tag, the public address and the end of the log; the whole log is an artifact (`deploy-log`).

Environments: **development** = Docker Compose on the developer's machine; **test** = the CI jobs (`integration` with real services, `docker-compose.test.yml` ephemeral stack); **production** = Azure, behind the approval. ⚠️ There is no separate staging environment in the cloud: it would double the compute cost of a student subscription.

**Secrets in logs.** `deploy.sh` asks the runner to mask the database password (`::add-mask::`); `infra/scripts/run-logged.sh` keeps that line out of the saved `deploy.log` / `plan.txt` (artifacts are not masked), which the script tests check.

**Login without a stored secret (OIDC).** `permissions: id-token: write` lets the job ask GitHub for a short-lived token; `azure/login@v3` presents it to Azure, which has a federated credential on the managed identity `id-exo-deploy` for exactly two subjects (this repository's `production` environment, and its `main` branch). The identity is a Contributor on one resource group and cannot assign roles ([docs/cloud](../cloud/README.md#security-and-identity)). Nothing to rotate, nothing to leak.

**Concurrency.** One deployment at a time (`cd-production`; a running deployment is never cancelled; GitHub keeps at most one waiting run, so a newer waiting run replaces an older waiting one).

**Not yet configured → harmless.** If `AZURE_CLIENT_ID` or `EXO_RG` are missing the workflow prints a notice and succeeds; so CI on `main` never turns red because Azure is not set up.

### `uptime.yml` – is it up?

The light smoke test is scheduled every 30 minutes against `EXO_PUBLIC_URL`; a failure turns the run red, and GitHub may send an e-mail to the person who last changed the schedule, depending on their notification settings. GitHub may delay or skip scheduled runs under load; it is a reminder, not a monitoring service (Azure Monitor alerts are the second line). Observed: between 15 and 18 December 2026 GitHub started only ten of the scheduled runs ([evidence](evidence/ci-runs-2026-12-18.md)); with the public address set on 19 December the runs #16–#18 succeeded ([evidence](evidence/ci-runs-2026-12-19.md)).

## Rollback

* **Automatic:** a failed verification in `release` redeploys the previous tag (read from the running `web` app before the change). A failed *migration* never reaches the apps.
* **Manual:** Actions → `cd` → Run workflow → `image_tag` = an older tag (for example the previous `sha-<12>`, visible in the run summaries and in the package pages); it goes through plan and approval like any release.
* ⚠️ **Database migrations are not undone** by a rollback. Each migration is therefore written to keep the previous version of the services working (add first, remove in a later release). The database also has a 7-day automatic backup for a real disaster; restoring it is a manual operation that is not tested here.

## Evidence

| What | Where | State |
|---|---|---|
| Failing CI run: ESLint failed in `node`, hadolint failed in `containers`; `sonarcloud`, `integration`, `images` skipped | [run #2](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/47534461967), commit `f1bbe31`, 5 December 2026 | ✅ read through the GitHub API on 11 December |
| Failing CI run: hadolint failed in `containers`; the other checks passed; `images` skipped | [run #3](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/48069940733), commit `1394502`, 8 December 2026 | ✅ same |
| Successful CI run, all 7 jobs green, 9 images pushed to GHCR | [run #8](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/48822802651), commit `787e986`, 11 December 2026 | ✅ same |
| Successful CI run (S6), all 11 jobs green (`node`, `web`, `python`, `assistant`, `ml`, `integration`, `sonarcloud`, `containers`, `db-cloud`, `infra`, `images`) | commit `73b0276`, 15 December 2026 ([Actions](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions)) | ✅ verified green on GitHub Actions on 15 December |
| S7 CI run with newly added `web` coverage gate (`coverage-web`) & Playwright E2E + `axe-core` | run #12 (`c941f13`, 16 December 2026; [evidence/ci-runs-2026-12-18.md](evidence/ci-runs-2026-12-18.md)) | ✅ verified locally (`103` Vitest + `93.8 %` all `web/src/` lines / `85.9 %` branches / `83.7 %` functions / `90.6 %` core, `106 passed, 2 skipped` Playwright) and passed green on GitHub Actions in run #12 (`c941f13`) |
| S7 and S8 CI runs: all 11 jobs green (runs #12, #13, #15; the S7 `web` coverage gate and Playwright step included) | runs on `c941f13`, `2d551ff`, `22d905f`, 16 December 2026 ([evidence/ci-runs-2026-12-18.md](evidence/ci-runs-2026-12-18.md)) | ✅ read through the GitHub API on 18 December |
| Failing CI run caught by the pipeline: Prettier format check in `node`, nginx-template test in `containers`; `integration`, `sonarcloud`, `images` skipped; fixed by the next push | run #10 (run id 49602216259), commit `4e7cee0`, 15 December 2026 | ✅ same |
| `cd` triggered after green CI runs, stopping at "Azure not configured" (no deployment) | `cd` runs #1, #4, #5, #6, #9 | ✅ same; shows the trigger and the guard, not a deployment |
| Successful deployment with approval | [`cd` #27](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50463174075) (first complete release, `e57291f`) and [`cd` #32](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50474795230) (started by green CI #25, approved), 19 December 2026 | ✅ [evidence/ci-runs-2026-12-19.md](evidence/ci-runs-2026-12-19.md) |
| **Failing deployment with automatic protection** | [`cd` #33](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50476475649), manual, `image_tag = sha-000000000000` (a tag that does not exist), 19 December 2026 | ✅ observed: `plan` and the approval passed; the run failed **earlier than expected** — Azure refused to write the four jobs with an image it could not find (`MANIFEST_UNKNOWN`), so not even the migration started and nothing changed; the apps kept serving the previous tag and the smoke test passed 9/9 right after. The expectation written before (failure at the migration step) was derived from the script; the path "migration fails, apps untouched" remains tested with the fake CLI only |
| Rollback | a manual run with an older tag | 🟡 not made on Azure; [`cd` #34](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50477054275) deployed the running tag again by hand (same mechanism, no older version) |
| CI runs of 18–19 December 2026: four failing runs stopped by the pipeline (`assistant` snapshot check twice, `web` Playwright twice), `images` skipped each time, each fixed by the next push | `ci` #17, #21, #22, #24 ([evidence/ci-runs-2026-12-19.md](evidence/ci-runs-2026-12-19.md)) | ✅ read through the GitHub API on 19 December |

A run URL, its date and a one-line result are added to this table with every real run; nothing is entered before it exists.

## Decisions

| Decision | Alternatives | Reason |
|---|---|---|
| **GitHub Actions** | GitLab CI, Azure DevOps, Jenkins | the repository is on GitHub; hosted runners are free for public repositories; native OIDC to Azure |
| **OIDC** federation | service principal with a client secret in GitHub Secrets | no stored credential; short-lived tokens limited by subject |
| Deploy the image **built by CI** (`sha-` tag) | rebuild in CD; `latest` tag | what was tested is what runs; every version is addressable, so rollback is a tag |
| Deployment logic in **`deploy.sh`**, workflow only calls it | steps in the YAML | the same code runs from the author's terminal; it is tested without GitHub or Azure |
| **Manual approval** before production | fully automatic | a student deployment on a single environment: one human gate is cheap and is the rubric's example of a control |
| Migrations **before** the new apps, as a job | migrate at service start | one runner of migrations, a failure stops before any app changes; apps need no schema-changing rights (they run as limited roles) |
| **Single revision mode** + health check | blue/green with traffic split | the old revision keeps serving until the new is ready (no downtime on a healthy release), without the double cost of two live revisions |
| One environment in the cloud | separate staging | cost (see [docs/cloud](../cloud/README.md#cost)); the test environment is the CI itself |

## Known limitations

1. ⚠️ **The first deployment needed four failing runs** (18 December 2026), each exposing a cloud behaviour that the local tests did not imitate (immutable OIDC subject, ownership of schema `public`, a `null` ingress property, addressing of TCP apps, HTTP/1.0 refused by the ingress); all are fixed in the code and listed in [docs/cloud](../cloud/README.md#known-limitations), item 1. The automatic rollback after a failed verification has not happened on Azure.
2. ⚠️ The deployment workflow starts only after CI on `main`; pull requests are not deployed (no preview environments).
3. ⚠️ SonarCloud is a quality gate only after `SONAR_TOKEN` is set by the author.
4. ⚠️ The what-if in `plan` uses the resource-ID-only format; it lists what changes but not the property differences.
5. ⚠️ `azure/login@v3`, `actions/*@v7` and the other action versions are the major versions current at the time of writing; they are not pinned by commit hash.
6. ⚠️ No automated performance check in CI (Lighthouse is run by hand, see [docs/frontend](../frontend/README.md)); automated `axe-core` WCAG 2.1 AA accessibility checks run in the `web` job since S7.
7. ⚠️ GitHub-hosted runners have no state; the uptime check cannot tell a problem of the application from a problem of the route between GitHub and Azure.
8. ⚠️ **The format check (Prettier) covers the TypeScript and JavaScript of `web/` and `services/`** (one version, 3.4.2, and one setting file for both; the back end was formatted once on 12 December 2026, 81 files, without a change of behaviour: ESLint, the TypeScript build and the 107 unit tests pass before and after). Not covered: the migration runner and cloud set-up script in `db/`, the root `scripts/` and `docs/api/tools/`; Markdown and YAML are not formatted by Prettier.
9. ⚠️ **No dependency audit for the web interface.** `npm audit` in `web/` (1 January 2027, [result](evidence/npm-audit-web-2027-01-01.txt)) reports 22 findings (2 low, 7 moderate, 9 high, 4 critical) after the updates that need no new major version (36 before them). In the packages that are delivered, 2 high findings and 1 moderate remain: React Router 6 (`react-router`, `react-router-dom`; the fixes are in version 7) and Zod 3 (fixed in version 4). Both are major upgrades and were not made before the pre-defense. The paths given to `navigate` and `<Link>` are written in the code, built from identifiers returned by the API, or taken from the application's own location (the current page, the saved path of the protected page that led to sign-in, and the registry view to return to, which must start with `/registry`). Zod runs only in the browser, on the sign-in, registration and password-reset forms and on the registry filters, which are also read from the page address; its schemas contain no arrays or other collections, which the Zod advisory concerns. The `web` job therefore has no audit step, and the audited manifests are `services/` and `db/` (and `pip-audit` for the inference and assistant services).
10. ⚠️ **Web Worker thread outside jsdom coverage.** The `web` job enforces `≥ 88 %` line coverage (`@vitest/coverage-v8`, `web/scripts/coverage.mjs`, `reportOnFailure: true`) on **both** all `web/src/` (`95.9 %` lines across `139` Vitest tests in `23` files, 1 Jan 2027) and core business logic (`src/{api,features,lib,stores}`, `94.5 %` lines). Only the 40-line browser Web Worker wrapper `web/src/features/retrieval/check.worker.ts` remains uncovered in jsdom (its CSV validation core `spectrum-csv.ts` is at `100 %` lines, and batch worker execution runs in Chromium via Playwright; see [docs/testing/coverage.md](../testing/coverage.md)).

## Use of AI tools

Claude (Anthropic) wrote the workflow files, scripts and this text with the author. The author owns the repository and the Azure subscription, creates the environment and its approval rule, and approves every deployment. The status of the earlier runs was read from the public GitHub API on 11 December 2026 (saved in [evidence/ci-runs-2026-12-11.md](evidence/ci-runs-2026-12-11.md)); statements about Azure behaviour that were not observed are marked 🟡 or ⚠️.
