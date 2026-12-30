# CI Artifacts, Failure Diagnostics and Live Run Examples

This document answers which test, coverage, trace, and security artifacts GitHub Actions produces on both passing and failing runs, how long they are retained, and how to inspect two live verified workflow runs. Workflow job internals are summarized in [docs/cicd/README.md](../cicd/README.md).

## 1. Artifact Inventory (`.github/workflows/ci.yml`, `integrity.yml`, `cd.yml`)

Every `actions/upload-artifact@v7` step explicitly sets **`retention-days: 90`** (the maximum allowed by GitHub Actions on public repositories).

| Artifact Name | Workflow & Job | Uploaded On | Contents & How to Open | Retention |
|---|---|---|---|---|
| `coverage-node-unit` | `ci.yml` → `node` | Always (`if: always()`) | `services/coverage/{lcov.info,summary.txt}` — text table + LCOV for SonarCloud/IDE | 90 days |
| `junit-node-unit` | `ci.yml` → `node` | Always | `services/coverage/junit.xml` — JUnit XML from Node 22 built-in `--test-reporter=junit` | 90 days |
| `coverage-node-all` | `ci.yml` → `integration` | Always | `services/coverage/{lcov.info,summary.txt}` (unit + real PG/MQ/Redis integration) | 90 days |
| `junit-node-all` | `ci.yml` → `integration` | Always | `services/coverage/junit.xml` — unit + integration JUnit XML | 90 days |
| `coverage-web` | `ci.yml` → `web` | Always | `web/coverage/{lcov.info,coverage-summary.json,summary.txt}` (emitted even on failure via `reportOnFailure: true`) | 90 days |
| `junit-web-vitest` | `ci.yml` → `web` | Always | `web/coverage/junit.xml` — Vitest JUnit XML | 90 days |
| `junit-web-playwright` | `ci.yml` → `web` | Always | `web/test-results/junit.xml` — Playwright Desktop Chrome + Pixel 7 JUnit XML | 90 days |
| `playwright-report` | `ci.yml` → `web` | Always | `web/playwright-report/` — interactive HTML test report (`npx playwright show-report`) | 90 days |
| `playwright-traces` | `ci.yml` → `web` | Always | `web/test-results/` — trace zips + screenshots for failed **and retried** tests (`npx playwright show-trace <zip>`) | 90 days |
| `coverage-python` / `junit-python` | `ci.yml` → `python` | Always | `services/inference/{coverage.xml,junit.xml}` (`scripts/unittest_junit.py`) | 90 days |
| `coverage-assistant` / `junit-assistant` | `ci.yml` → `assistant` | Always | `services/assistant/{coverage.xml,junit.xml}` (`scripts/unittest_junit.py`) | 90 days |
| `coverage-ml` / `junit-ml` | `ci.yml` → `ml` | Always | `ml/coverage.xml` and `ml/junit*.xml` (`junit.xml`, `junit-exporter.xml` via `scripts/unittest_junit.py`) | 90 days |
| `junit-db-cloud` | `ci.yml` → `db-cloud` | Always | `db/junit-db-cloud.xml` — Node built-in JUnit reporter for `cloud/setup.test.mjs` | 90 days |
| `junit-infra` | `ci.yml` → `infra` | Always | `junit-infra.xml`, `junit-unittest-helper.xml` (repo root `junit-*.xml`) — `measure-kpi`, `uptime-report`, and `test_unittest_junit` | 90 days |
| `trivy-scan` | `ci.yml` → `images` | Always | `trivy-scan.md` — CVE scan table for all 11 built images | 90 days |
| `coverage-integrity` | `integrity.yml` → `python` | Always | `integrity/coverage.xml` — branch coverage for `exo_integrity` | 90 days |
| `junit-integrity-python` / `junit-integrity-node` | `integrity.yml` → `python` / `node` | Always | `integrity/junit.xml` (`pytest --junitxml`) and `junit-integrity-node.xml` | 90 days |
| `deploy-log` | `cd.yml` → `deploy` | Always | `deploy.log` — Azure release log with DB password masked/stripped | 90 days |

## 2. How Failure Coverage and Retried Traces Work

- **Coverage on failing runs:**
  - *Web (Vitest):* `web/vite.config.ts` enables `test.coverage.reportOnFailure: true`, so `coverage-summary.json` and `lcov.info` are written even when a test fails, and `web/scripts/coverage.mjs` always writes `summary.txt` before checking thresholds.
  - *Node (`services/scripts/coverage.mjs`):* runs `node --test` with both `--test-reporter=lcov` and `--test-reporter=junit`, generates `summary.txt` from the LCOV output even when tests fail or fall below threshold, and only exits non-zero afterward.
  - *Python (`python`, `assistant`, `ml`, `integrity`):* each job captures the test exit code under `set +e`, runs `coverage xml` and `coverage report` unconditionally so `coverage.xml` and `junit.xml` always exist for `upload-artifact` (`if: always()`), and then exits non-zero if either tests or the coverage gate failed.
- **Playwright HTML report & traces of retried tests:**
  - `web/playwright.config.ts` sets `reporter: [['list'], ['junit', { outputFile: 'test-results/junit.xml' }], ['html', { open: 'never', outputFolder: 'playwright-report' }]]` and `use.trace: 'retain-on-failure-and-retries'`.
  - Unlike `'on-first-retry'` or `'retain-on-failure'`, `'retain-on-failure-and-retries'` keeps the trace archive both when a test fails outright **and** when a flaky test fails attempt 1 and passes on retry — and uploading `playwright-traces` with `if: always()` guarantees those retry traces are visible on green runs too.
- **Retention policy:** GitHub Actions caps public-repository artifact retention at **90 days** (`docs.github.com/en/actions`). All 20+ upload steps declare `retention-days: 90` explicitly rather than relying on repository defaults; long-term thesis evidence is committed in `docs/testing/evidence/`.

## 3. Two Live Verified GitHub Actions Examples

Verified directly against the GitHub Actions REST API on 30 December 2026:

### Example 1 — Green Run (`ci.yml` #34, commit `9dabe41`, 30 Dec 2026)

- **URL:** https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/52709865388
- **Outcome:** `success` — all 11 jobs passed (`node`, `web`, `python`, `assistant`, `ml`, `integration`, `sonarcloud`, `containers`, `db-cloud`, `infra`, `images`).
- **Artifacts confirmed present via API (all expiring `2027-03-30`, 90 days):** `coverage-node-unit`, `coverage-node-all`, `coverage-web`, `coverage-python`, `coverage-assistant`, `coverage-ml`, `trivy-scan`.

### Example 2 — Red Runs with Playwright Traces (`ci.yml` #21 & #22, 18 Dec 2026)

- **URLs:**
  - Run `#21` (`a9c1aff`): https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50367297234
  - Run `#22` (`00ff97c`): https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50369320776
- **Outcome:** `failure` — `web` failed on timing-sensitive Playwright E2E timeouts while all other 9 check jobs succeeded; downstream `images` was automatically `skipped` (preventing broken code from reaching GHCR or Azure CD).
- **Artifacts confirmed present via API (expiring `2027-03-18`, 90 days):** **`playwright-traces`** (`3,540,843 B` and `650,893 B` across two attempts in `#21`; `424,200 B` in `#22`) plus all 6 coverage artifacts (`coverage-node-unit`, `coverage-node-all`, `coverage-web`, `coverage-python`, `coverage-assistant`, `coverage-ml`). Downloading `playwright-traces` and running `npx playwright show-trace` diagnosed the runner timeouts that led to commit `e57291f` ([strategy.md](strategy.md), Decision 8).

*Note on rollout:* The newly added JUnit XML artifacts (`junit-*`), `playwright-report`, `coverage-integrity`, and `if: always()` upload for `playwright-traces` were added in R5 and will appear on the first GitHub Actions run after the R5 commit is pushed.
