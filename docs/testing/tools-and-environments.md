# Testing Tools, Architecture and Environments

This document answers which testing tool covers each architectural layer, which checks run automatically in GitHub Actions versus locally on demand, and how the Linux CI runner differs from the author's local Windows workstation. Exact copy-paste commands live in [how-to-run.md](how-to-run.md) and artifact rules in [ci-artifacts.md](ci-artifacts.md).

## 1. Automated CI vs Local / On-Demand Architecture

```mermaid
flowchart TB
  subgraph CI["GitHub Actions CI (ci.yml: 11 jobs · integrity.yml: 3 jobs — automatic on push/PR)"]
    direction LR
    C1["Static, Lint & Security\nESLint · Prettier · pyflakes · Bicep\nhadolint · shellcheck · Trivy CVE\nnpm/pip audit · check-containers"]
    C2["Unit, Component & Property\nnode:test + fast-check · Vitest V8\nunittest + Hypothesis · exo_ml\npytest + Node golden vectors"]
    C3["Integration & Contract\nReal PG + MQ + Redis (int tests)\nDB verify (40) · OpenAPI (103)\nAsyncAPI · Export Schema · fake az"]
    C4["UI E2E & Full-Stack\nscripts/e2e.sh (28)\nPlaywright Desktop + Pixel 7\naxe-core WCAG 2.1 AA · dialogs.py"]
  end

  subgraph Local["Local / On-Demand Verification (run manually, NOT CI jobs)"]
    direction LR
    L1["Mutation Testing\nscripts/mutation-check.mjs\n(24 targeted mutants)"]
    L2["Load, Stress & Resilience\nload-test-platform.mjs · k6\nscripts/resilience.mjs (11)\nNewman / Postman (11 reqs)"]
    L3["Coverage Scaling & Qualitative\nprove-coverage-scaling.mjs\nExploratory ET-01..ET-06\nNielsen 10 · Walkthroughs"]
  end

  subgraph Artifacts["CI Artifacts (90-day retention) & Committed Evidence"]
    A1["CI Artifacts (if: always())\ncoverage-* · junit-* · trivy-scan\nplaywright-report · playwright-traces"]
    A2["Committed Evidence & Charts\nmetrics-summary · mutation · load\ncoverage-scaling-proof · fig1-fig6"]
  end

  C1 --> C2 --> C3 --> C4
  C2 --> A1
  C3 --> A1
  C4 --> A1
  L1 --> A2
  L2 --> A2
  L3 --> A2
```

*Source: [`diagrams/testing-architecture.mmd`](diagrams/testing-architecture.mmd). Mutation testing, load/stress benchmarks, fault-injection resilience, Newman, and qualitative audits are local/on-demand scripts — they are **not** CI jobs.*

## 2. Layer → Tool → Where Run → Command

| Layer | Tool | Where Run | Primary Entry Command |
|---|---|---|---|
| **Static, lint & format** | ESLint 9/10, Prettier 3.4.2, `tsc -b`, `pyflakes`, `hadolint`, `shellcheck`, Bicep lint | CI (`node`, `web`, `python`, `assistant`, `ml`, `containers`, `infra`) + Local | `npm run lint && npm run format:check && npm run build`; `pyflakes` |
| **Security & supply chain** | `npm audit` (`services`, `db`), `pip-audit`, Trivy 0.77.0, `check-containers.mjs`, `pin-digests.mjs` | CI (`node`, `python`, `assistant`, `containers`, `images`, `integrity`) + Local | `npm audit --audit-level=moderate`; `node scripts/check-containers.mjs` |
| **Backend Node unit & property** | `node:test` + `fast-check` v4 + V8 LCOV (`services/scripts/coverage.mjs`) | CI (`node`) + Local | `cd services && npm run coverage` |
| **Backend Node integration** | `node:test` (`*.int.test.ts`) on real PG 16 / RabbitMQ / Redis | CI (`integration`) + Local stack | `cd services && npm run coverage:all` |
| **Python inference & property** | `unittest` + `Hypothesis` 6.179 + `coverage.py` (`branch = True`) | CI (`python`) + Local | `cd services/inference && python -m coverage run -m unittest` |
| **Python AI assistant & RAG** | `unittest` + `coverage.py` + `build_corpus` / `eval_retrieval` / `dialogs.py` | CI (`assistant`) + Local (live Gemini manual) | `cd services/assistant && python -m coverage run -m unittest discover -s tests -t .` |
| **ML pipeline (`exo_ml`)** | `unittest` + `coverage.py` + `test_export_heldout_csv.py` + `check_model_sync.py` | CI (`ml`) + Local | `cd ml && python -m coverage run -m unittest discover -s tests` |
| **Cryptography (`integrity`)** | `pytest` + `coverage.py --branch` + Node golden vectors (`verify.test.mjs`) | CI (`integrity.yml`, 3 jobs) + Local | `cd integrity && python -m coverage run --branch --source=exo_integrity -m pytest tests -q` |
| **Web component & coverage** | Vitest 2.1 + Testing Library + `@vitest/coverage-v8` (`web/scripts/coverage.mjs`) | CI (`web`) + Local | `cd web && npm run coverage` |
| **Web E2E, adaptive & WCAG** | Playwright 1.63 (4 Page Objects) + `@axe-core/playwright` | CI (`web`) + Local | `cd web && npm run test:e2e` |
| **DB, infra & nginx config** | `db/scripts/verify.sh`, `db/cloud/test-cloud-setup.sh`, `infra/scripts/test-scripts.sh`, `test-nginx-template.sh` | CI (`integration`, `db-cloud`, `infra`, `containers`) + Local | `bash infra/scripts/test-scripts.sh`; `bash db/scripts/verify.sh` |
| **Contracts & schemas** | Ajv OpenAPI (`contract-test.mjs`), AsyncAPI (`asyncapi-validate.mjs`), Export JSON Schema | CI (`node`, `integration`) + Local | `node scripts/check-export-schema.mjs --from-code services/registry/dist/export-format.js` |
| **Full-stack E2E & Newman** | `scripts/e2e.sh`; Postman v2.1 + Newman (`tools/exo-retrieval.postman_collection.json`) | `e2e.sh` in CI (`integration`) + Local; Newman local | `bash scripts/e2e.sh http://localhost:8080`; `npx newman run ...` |
| **Mutation, load & resilience** | `scripts/mutation-check.mjs`, `scripts/load-test-platform.mjs`, `tests/load/gateway-load.k6.js`, `scripts/resilience.mjs` | **Local / on demand only** | `node scripts/mutation-check.mjs --write`; `node scripts/load-test-platform.mjs --write` |
| **Coverage scaling proof** | `scripts/prove-coverage-scaling.mjs` | **Local / on demand only** | `node scripts/prove-coverage-scaling.mjs --write` |
| **Measurement & CI helper scripts, doc links** | `scripts/*.test.mjs`, `scripts/test_unittest_junit.py`, `scripts/check-testing-links.mjs` | CI (`infra`) + Local | `node --test scripts/*.test.mjs`; `node scripts/check-testing-links.mjs` |

## 3. Naming Conventions and Test Doubles

| Runtime / Layer | Naming Pattern | Location |
|---|---|---|
| Node unit, property & integration | `*.test.ts`, `*.property.test.ts`, `*.int.test.ts` | `services/{common,gateway,identity,catalog,retrieval,registry,analytics}/src/` |
| Python unit, API & property | `test_*.py` | `services/inference/`, `services/assistant/tests/`, `ml/tests/`, `integrity/tests/` |
| Web component & E2E | `*.test.ts(x)`, `*.spec.ts`, `pages/*.page.ts` | `web/src/**`, `web/e2e/` (`sign-in`, `retrieve`, `registry`, `assistant` Page Objects) |
| Scripts, load & contract harnesses | `*.test.mjs`, `test_*.py`, `*.k6.js`, `*.sh` | `scripts/`, `tests/load/`, `docs/api/tools/`, `db/`, `infra/` |

Isolated offline suites rely on explicit doubles: virtual clocks (`rate-limiter.test.ts`), silent SMTP sinks (`identity.service.test.ts`), deterministic `StubBackend` (`services/inference`), `FakeGeminiClient` / `FakePlatformClient` (`services/assistant/tests/fakes.py`), fake `az` CLI (`infra/scripts/test-scripts.sh`), and `web/e2e/mock-api.ts` (intercepts `/api/*` including SSE and 429 bursts).

## 4. CI Environment vs Local Workstation

| Property | GitHub Actions CI (`ci.yml`, `integrity.yml`) | Local Workstation (Author's Machine) |
|---|---|---|
| **OS & Runner** | Ubuntu 24.04 (`ubuntu-24.04`, 4 vCPU / 16 GiB) | Windows 11 (`win32 10.0.26300`), Ryzen 7 7840HS (16 threads), 15.3 GiB RAM |
| **Node.js** | **Node 22 LTS** (`NODE_VERSION: "22"`, `actions/setup-node`) | **Node `v24.20.0`**: shows about 4 points more line coverage than Node 22 for the same code ([coverage.md](coverage.md) §3) |
| **Python** | **Python 3.12** (`PYTHON_VERSION: "3.12"`); job `infra` uses the Python 3.12.3 of the runner image | Python 3.12 (`inference`, `assistant`, `ml`), Python 3.13 (`integrity`) |
| **Browser** | Playwright Chromium (`--with-deps chromium`), `retries: 2` | Playwright Chromium (`chromium-1248`, `PLAYWRIGHT_CHROMIUM_PATH`), `retries: 0` |
| **Backing Services** | Ephemeral service containers: PG 16, RabbitMQ 3.13.7, Redis 8.2.12 | Local fakes for offline suites; Docker Compose for full-stack checks |
| **Path & OS Parity** | POSIX `/home/runner/work/...`; **0 OS skips** | Path with space (`DIPLOMA PROJECT`) tests path safety (`DEF-021`/`DEF-025`); 7 Windows-only skips (`1` `python3` in Node `messages.test.ts`, `6` POSIX `chmod`/symlink/`fork` in `integrity`) + `3` viewport-specific skips in Playwright (`2` desktop-touch + `1` mobile desktop-fit; `10` skips total, all run on Linux CI or paired device) |
