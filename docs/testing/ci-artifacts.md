# CI Artifacts, Failure Diagnostics and Live Run Examples

This document answers which test, coverage, trace, and security artifacts GitHub Actions produces on both passing and failing runs, how long they are retained, and how to inspect live workflow runs. Workflow job internals are summarized in [docs/cicd/README.md](../cicd/README.md).

## 1. Artifact Inventory (`.github/workflows/ci.yml`, `integrity.yml`, `cd.yml`)

Every `actions/upload-artifact@v7` step explicitly sets **`retention-days: 90`** (the maximum allowed by GitHub Actions on public repositories).

"Always" means that the upload step runs after a failure too (`if: always()`). The artifact is missing when the job stopped before its file was made: if the linter fails, there is no coverage; if the Vitest gate fails, Playwright does not start.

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
| `playwright-traces` | `ci.yml` → `web` | Always, if a test failed or was retried | `web/test-results/` without the JUnit file — trace zips for failed **and retried** tests (`npx playwright show-trace <zip>`) | 90 days |
| `coverage-python` / `junit-python` | `ci.yml` → `python` | Always | `services/inference/{coverage.xml,junit.xml}` (`scripts/unittest_junit.py`) | 90 days |
| `coverage-assistant` / `junit-assistant` | `ci.yml` → `assistant` | Always | `services/assistant/{coverage.xml,junit.xml}` (`scripts/unittest_junit.py`) | 90 days |
| `coverage-ml` / `junit-ml` | `ci.yml` → `ml` | Always | `ml/coverage.xml` and `ml/junit*.xml` (`junit.xml`, `junit-exporter.xml` via `scripts/unittest_junit.py`) | 90 days |
| `junit-db-cloud` | `ci.yml` → `db-cloud` | Always | `db/junit-db-cloud.xml` — Node built-in JUnit reporter for `cloud/setup.test.mjs` | 90 days |
| `junit-infra` | `ci.yml` → `infra` | Always | `junit-infra.xml`, `junit-unittest-helper.xml` (repo root `junit-*.xml`) — measurement scripts (`scripts/*.test.mjs`) and the JUnit runner | 90 days |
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
  - Unlike `'on-first-retry'` or `'retain-on-failure'`, `'retain-on-failure-and-retries'` keeps the trace archive both when a test fails outright **and** when a flaky test fails attempt 1 and passes on retry — and uploading `playwright-traces` with `if: always()` keeps those retry traces on green runs too.
- **Retention policy:** GitHub limits the retention of artifacts in public repositories to **90 days** ([GitHub Docs](https://docs.github.com/en/organizations/managing-organization-settings/configuring-the-retention-period-for-github-actions-artifacts-and-logs-in-your-organization)). All 20+ upload steps declare `retention-days: 90` explicitly rather than relying on repository defaults; long-term thesis evidence is committed in `docs/testing/evidence/`.

## 3. Live Examples on GitHub

Read through the GitHub REST API on 30 and 31 December 2026. Downloading an artifact needs a GitHub account.

| Run | Commit, date | Result | Artifacts |
|---|---|---|---|
| [`ci` #34](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/52709865388) | `9dabe41`, 30 Dec | **green**, all 11 jobs | six coverage artifacts and `trivy-scan` (before JUnit was added); until 30 March 2027 |
| [`ci` #36](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/52805943822) | `e1e6788`, 30 Dec | **red**: only `infra` failed, `images` was skipped | 17: six coverage, nine JUnit (also `junit-infra` of the failed job), `playwright-report`, `playwright-traces`; until 30 March 2027 |
| [`ci` #21](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50367297234) | `a9c1aff`, 18 Dec | **red**: Playwright timeouts in `web` | `playwright-traces` of two attempts (3.5 MB and 0.65 MB) and six coverage artifacts; until 18 March 2027 |
| [`ci` #22](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/runs/50369320776) | `00ff97c`, 18 Dec | **red**: the same step | `playwright-traces` (0.42 MB) and six coverage artifacts; until 18 March 2027 |

**How the artifacts were used**

- **#36:** the log and `junit-infra` name one failed test of the Python JUnit runner. Cause: before Python 3.12.4 the shared `unittest.defaultTestLoader` keeps the top-level directory of the previous call ([documentation](https://docs.python.org/3.12/library/unittest.html#unittest.TestLoader.discover)); the runner image has 3.12.3, the author's computer a newer version. Fix: a new loader for every run (`DEF-057`).
- **#21, #22:** the traces (`npx playwright show-trace <zip>`) show page loads slower than the 5-second limit of that time. Fix: two retries and 10 seconds in the CI (`e57291f`, [strategy.md](strategy.md), Decision 8).
- In every red run `images` was skipped, so no image of a failing commit reached the registry or Azure.
