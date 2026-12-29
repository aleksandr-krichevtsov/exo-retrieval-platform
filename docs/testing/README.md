# Testing: Automated Suites & Qualitative/Quantitative Quality Assurance (Criteria 16 & 17)

[![CI](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml)
[![Integrity](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml)

**Status:** All local offline test suites (including `@vitest/coverage-v8` frontend coverage gate), property-based tests, mutation checks, load/stress benchmarks, Page Object Model
Playwright E2E + `axe-core` WCAG 2.1 AA checks, and qualitative audits are implemented and executed on **16 December 2026** *(defect register updated 29 December 2026 after fixing `DEF-035`–`DEF-039` and deploying to Azure on 19 December 2026)*.
GitHub Actions CI (`.github/workflows/ci.yml`, `.github/workflows/integrity.yml`) executes all automated backend, frontend,
ML, cryptography, container, database, and infrastructure suites on clean `ubuntu-24.04` runners (all 11 `ci.yml` jobs — including the `web` V8 coverage gate `coverage-web` and Playwright Chromium E2E step added in S7 — plus 3 `integrity.yml` jobs passed green from run `#12` on `c941f13` through `#26` on `3749aa5`).
Marks: ✅ = verified by command or recorded evidence · 🟡 = logic verified locally/offline, external-user or optional check pending · ⚠️ = known limitation.

> **Quick navigation:**
> - [Requirements Traceability Matrix, 42 Test Cases & Checklists](test-cases.md) ([machine-readable JSON](test-cases.json))
> - [Qualitative Audit: Exploratory Charters, Nielsen's 10 Heuristics & Cognitive Walkthroughs](qualitative-audit.md)
> - [Test Execution Report & Real Defect Register (`DEF-001`–`DEF-039`)](test-report.md)
> - [Postman Collection & Environment](tools/exo-retrieval.postman_collection.json) · [k6 Load Test Script](../../tests/load/gateway-load.k6.js)
> - [Raw Automated Evidence](evidence/) (`metrics-summary.json`, `mutation-results.json`, `load-test-results.json`, `defects-and-cycles.json`, `newman-run-2026-12-16.txt`) · [Visualisations](figures/)

---

## 1. Context & Testing Focus

The **Exo Retrieval Platform** archives and publishes retrieved exoplanet atmospheric parameters alongside W3C PROV
provenance and out-of-distribution (OOD) reliability indicators. A subtle defect — leaking private results across users,
corrupting transit-depth CSV parsing, accepting an uncalibrated model, silently passing a tampered artifact, or truncating
AI assistant answers — directly undermines scientific reproducibility.

Accordingly, this diploma project applies a **combined Quantitative and Qualitative Testing Strategy** that directly
addresses both testing criteria declared in the approved diploma application:

- **Criterion 16 — Automated tests (70%+ coverage):** multi-layer automated verification across Node.js/TypeScript
  microservices (`node:test` + V8 LCOV), Python FastAPI services (`unittest` + `coverage.py`), Machine Learning pipeline
  (`exo_ml`), Cryptography component (`pytest` + Node golden vectors), React SPA (`Vitest` + `Playwright` Page Objects +
  `axe-core`), property-based testing, mutation testing, contract testing, fault-injection resilience, and load/stress
  benchmarking — all wired into GitHub Actions CI with automated quality gates.
- **Criterion 17 — Qualitative / quantitative testing:** formal Business Analysis requirements traceability (21 User
  Stories + 8 NFRs + AI Assistant), 42 structured test cases (`TC-001`–`TC-042`), 5 advanced test design techniques,
  risk-based prioritization, automated metrics collection and 6 visualizations, 5-cycle longitudinal trend & defect
  analytics (`39` real defects mined from git history, decision logs, and live exploratory testing `ET-06`), plus qualitative exploratory testing charters,
  Nielsen's 10 Usability Heuristics, and cognitive walkthroughs.

---

## 2. Claimed → Where → How to Check

### 2.1 Criterion 17 — Qualitative / Quantitative Testing

#### Minimum requirements

| # | Claimed | State | Where | How to check |
|---|---|---|---|---|
| 1 | Structured testing workflow; explicit qualitative + quantitative focus | ✅ | §1, §3 (Workflow & Strategy); [qualitative-audit.md](qualitative-audit.md) | Read §1 and §3; inspect five recorded test cycles `C1`–`C5` in [defects-and-cycles.json](evidence/defects-and-cycles.json) |
| 2 | Test scope, goals, objectives, entry/exit criteria justified by complexity & risks | ✅ | §3.1–§3.4 (Risk-based matrix mapped to BA Risks `R1`–`R9` + "What is NOT tested") | Review §3.2 exit criteria and §3.3 risk prioritization table |
| 3 | Requirements analysis / feature breakdown as basis for testing | ✅ | [test-cases.md](test-cases.md) §1 (RTM for BG1–BG4, K1–K4, US-1.1–US-6.3, UC-1/2, NFR-1–NFR-8, AI-ASST) | Open [test-cases.md](test-cases.md) and [test-cases.json](test-cases.json) |
| 4 | Manual test cases, checklists and scenarios with preconditions, steps, expected results, priority | ✅ | [test-cases.md](test-cases.md) §2 (`TC-001`–`TC-042`) & §3 (4 operational checklists) | Verify every row has Priority, Req ID, Technique, Preconditions, Steps, Expected Result, Status |
| 5 | Quantitative metrics defined and measured (pass rate, defect density, leakage, duration, coverage) | ✅ | §7 (Metrics Dashboard); `scripts/collect-test-metrics.mjs`; [metrics-summary.json](evidence/metrics-summary.json) | Run `node scripts/collect-test-metrics.mjs --write` and inspect generated JSON/Markdown |
| 6 | Qualitative findings on usability, UX, unclear flows and inconsistencies | ✅ | [qualitative-audit.md](qualitative-audit.md) (5 retrospective charters `ET-01`–`ET-05`, **1 live 35-min time-boxed session `ET-06`**, Nielsen 10 heuristics, 3 walkthroughs) | Read findings backed by `ET-06` live timestamps, `docs/adaptive/screens/`, Lighthouse reports & `dialogs-gemini.md` |
| 7 | Structured test execution report with defects, environment, retesting & artifacts | ✅ | [test-report.md](test-report.md) + [test-run-2026-12-16.md](evidence/test-run-2026-12-16.md) | Review full 39-defect register (`DEF-001`–`DEF-039`) with root causes, fix commits, open `ET-06` defects & regression links |
| 8 | At least one professional testing tool configured & documented | ✅ | **Postman** v2.1 (`tools/exo-retrieval.postman_collection.json` + env, verified live via **Newman**: `11/11` requests, `21/21` assertions, `0` failed in [newman-run-2026-12-16.txt](evidence/newman-run-2026-12-16.txt)), **k6** (`tests/load/gateway-load.k6.js`), **Playwright + axe-core**, **Lighthouse**, **Ajv**, **hadolint**, **shellcheck** | Import Postman collection/env into Postman, run `npx newman run ...`, `k6 run tests/load/gateway-load.k6.js`, or `npm run test:e2e` |
| 9 | Full project in Git with meaningful commit history & reproducible instructions | ✅ | Public repo `aleksandr-krichevtsov/exo-retrieval-platform`; §10 reproduction commands | Run `git log --oneline` and follow §10 commands |
| 10 | Concise technical report summarizing system, strategy, work, metrics & conclusions | ✅ | This document (`docs/testing/README.md`) + [test-report.md](test-report.md) | Read §1–§11 |

#### Maximum requirements

| # | Claimed | State | Where | How to check |
|---|---|---|---|---|
| 1 | Comprehensive strategy combining functional, non-functional, usability, exploratory & regression testing justified by risk | ✅ | §3 (Strategy & Risk Matrix) | Inspect mapping of BA Risks `R1`–`R9` to test layers and MoSCoW scope |
| 2 | Advanced test design techniques (EP, BVA, Decision Tables, State Transitions, Cause-Effect) demonstrating coverage & redundancy reduction | ✅ | §5 (all 5 techniques worked out on real platform domains with quantitative reduction proof) | Verify `32 → 7` Cause-Effect collapse, 8-rule RBAC/Licence Decision Table, State Transition diagram |
| 3 | Risk-based test prioritization with reasoning & measurable impact | ✅ | §3.3 (Smoke / Critical / High / Medium / Low tiers) + defect severity findings | Inspect how P0/Critical checks caught `DEF-001`, `DEF-002`, `DEF-021`, `DEF-023` before release |
| 4a | Quantitative: collect, visualize and interpret metrics (traceability, trends, defects, performance) | ✅ | §7 + 6 figures (`figures/fig1`–`fig6`) | Open `docs/testing/figures/` PNGs generated by `scripts/make-testing-charts.py` |
| 4b | Quantitative: automate metric collection through scripts | ✅ | `scripts/collect-test-metrics.mjs`, `scripts/mutation-check.mjs`, `scripts/load-test-platform.mjs`, `scripts/make-testing-charts.py` | Execute scripts directly; all charts read strictly from generated JSON evidence |
| 4c | Quantitative: compare multiple test cycles (`C1`–`C5`) with data-driven conclusions | ✅ | §7.3 & `figures/fig3_test_cycles_evolution.png` ([defects-and-cycles.json](evidence/defects-and-cycles.json)) | Inspect growth from `329` checks (0 CI jobs) in C1 to `1,323` checks (14 CI jobs) in C5 |
| 5a | Qualitative: structured exploratory charters with timelines & documented findings | ✅ | [qualitative-audit.md](qualitative-audit.md) §1 (`ET-01`–`ET-05` retrospective + **`ET-06` live 35-min time-boxed session on 16 Dec `17:02–17:37 UTC+4`**) | Review 5 retrospective charters + live `ET-06` timestamped log uncovering 5 real open defects (`DEF-035`–`DEF-039`) missed by automated mocks |
| 5b | Qualitative: heuristic evaluation (Nielsen 10) & cognitive walkthroughs (`CW-01`–`CW-03`) | ✅ | [qualitative-audit.md](qualitative-audit.md) §2–§3 | Inspect severity ratings (`0`–`4`) and Wharton Q1–Q4 tables |
| 5c | Qualitative: UX issues supported with screenshots, guidelines & live logs | ✅ | Links to `docs/adaptive/screens/` (61 screenshots), `docs/frontend/lighthouse/`, `docs/ux/ux-specification.pdf`, `docs/ai-assistant/evidence/dialogs-gemini.md` | Follow embedded evidence links in [qualitative-audit.md](qualitative-audit.md) |
| 6 | Automated checks (UI, API, load, static) with proper architecture (Page Object Model, reusable fixtures) | ✅ | `web/e2e/pages/` (4 Page Objects actively used in `retrieval.spec.ts`, `registry.spec.ts`, `assistant.spec.ts`), `web/e2e/mock-api.ts`, `tests/load/gateway-load.k6.js`, `scripts/check-containers.mjs` | Inspect `web/e2e/pages/*.page.ts` and `web/e2e/{retrieval,registry,assistant}.spec.ts` |
| 7 | CI/CD pipelines automatically executing tests and producing logs & coverage artifacts | ✅ (passed green from run `#12` on `c941f13` through `#26` on `3749aa5`) | `.github/workflows/ci.yml` (11 jobs) + `.github/workflows/integrity.yml` (3 jobs) | Check GitHub Actions logs & uploaded coverage/trace artifacts; see [docs/cicd/README.md](../cicd/README.md) |
| 8 | Advanced visualizations in a consolidated dashboard | ✅ | §7 (`fig1` coverage, `fig2` pyramid/LOC, `fig3` cycle & mutation trends, `fig4` defect analytics, `fig5` load curves, `fig6` RTM) | Inspect figures in §7 and reproduce with `ml/.venv/Scripts/python.exe scripts/make-testing-charts.py` |
| 9 | Comparisons of testing tools/methodologies with justified conclusions & future recommendations | ✅ | §9 (Tools & Methodologies Comparison + Roadmap) | Read §9 comparison matrix and prioritized recommendations |

#### Criterion 17 penalties self-audit

| Penalty Category | Status | Evidence / Justification |
|---|---|---|
| Test design (`-1`) | ✅ Clear | 42 test cases (`TC-001`–`TC-042`) with preconditions, exact steps, expected results, priorities & technique tags |
| Documentation (`-1`) | ✅ Clear | Complete strategy, RTM, qualitative audit, execution report, and raw JSON/Markdown evidence |
| Functional logic (`-2`) | ✅ Clear | All test cases traced to BA `rev_2026-11-11` and verified against live code/OpenAPI (`103` contract checks) |
| Tools & methodology (`-1`) | ✅ Clear | Current toolchains (Node 24 `node:test`, Vitest 2.1, Playwright 1.63 + axe-core, pytest, coverage.py, k6, Postman v2.1) |
| Analysis quality (`-1`) | ✅ Clear | Quantitative interpretations, root-cause & leakage analysis, and qualitative human audit of AI transcripts (`DEF-031`) |
| Testing completeness (`-2`) | ⚠️ Disclosed honestly | Unexecuted areas (live Azure cloud, NFR-6 external volunteers, Stage-1 ADC, physical foldable/Safari) explicitly documented with justification in §3.4 |
| Code quality (automation) (`-1`) | ✅ Clear | Modular Page Object Model (`web/e2e/pages/`), shared fixtures, ESLint + Prettier + `pyflakes` enforced |
| Evidence (`-1`) | ✅ Clear | All metrics, load curves, mutation logs, screenshots (61), Lighthouse HTML, and CI run links committed in repo |

#### Application commitment 17

*Verbatim commitment (`43I-00_Diploma_Application_Krichevtsov_Aleksandr.docx`, row 17, translated from Russian):*
"Dedicated testing strategy: scope and goals, entry and exit criteria, analysis of tested functionality. Manual test cases
and checklists with preconditions, steps, expected results, and priority; metrics (pass rate, defect density, execution
time); execution report with identified defects, environment description, and retesting results. The testing tool used
and its configuration are documented."

*State:* **Met** for testing strategy, 42-case RTM & 4 checklists ([test-cases.md](test-cases.md)), automated metrics &
charts (§7), 39-defect execution report ([test-report.md](test-report.md)), qualitative exploratory (`ET-01`–`ET-06`, incl. live 35-min `ET-06` session), heuristic, cognitive & transcript
audits ([qualitative-audit.md](qualitative-audit.md)), and documented + executed professional tools (live **Postman/Newman**
`11/11` requests / `21/21` assertions in [newman-run-2026-12-16.txt](evidence/newman-run-2026-12-16.txt), Playwright + `axe-core`,
Lighthouse, Ajv, k6), plus live Azure deployment and 1,000-spectrum K1/K4 verification completed 19–24 December 2026
([docs/cloud](../cloud/README.md)); **Pending** for external volunteer timed usability test (BA NFR-6, scheduled before pre-defense).

---

### 2.2 Criterion 16 — Automated Tests (70%+ Coverage)

#### Minimum requirements

| # | Claimed | State | Where | How to check |
|---|---|---|---|---|
| 1 | Structured, well-documented automated testing setup validating core business logic | ✅ | `services/`, `services/inference/`, `services/assistant/`, `ml/`, `integrity/`, `web/`, `db/`, `infra/`, `scripts/` | Run `node scripts/collect-test-metrics.mjs` or per-module commands in §10 |
| 2 | ≥ 70% code coverage measured with standard tools + numerical metrics & reports | ✅ | **All 7 gated suites ≥ 70%:** Node unit `74.1%` L / `88.9%` B / `76.4%` F (unit+int CI `86.9%` L), Web all `web/src/` `93.8%` L / `85.9%` B / `83.7%` F (`90.6%` core), Inference `93%`, Assistant `91%`, ML `92%`, Integrity `96%` Win / `97%` Linux CI | See §7 Figure 1, [metrics-summary.json](evidence/metrics-summary.json), `web/coverage/summary.txt`, `docs/backend/evidence/coverage-node-unit-and-integration.txt`, and root [README.md §Tests and coverage](../../README.md#tests-and-coverage) |
| 3 | Comprehensive unit tests following FIRST principles (common + edge cases) | ✅ | 675 unit/component/property checks across 2 languages (TypeScript/JS & Python) and 8 local suites; §4.2 FIRST table | Inspect `spectrum-csv.test.ts`, `rate-limiter.test.ts`, `registry.service.test.ts`, `web/src/{features,pages}/`, `test_api.py`, `test_dsse_keys.py` |
| 4 | Integration tests validating component interactions (API, DB, auth/RBAC, config) | ✅ | `services/*/*.int.test.ts` (16 real PG/MQ/Redis tests), `db/scripts/verify.sh` (39), `db/cloud/test-cloud-setup.sh` (15), `infra/scripts/test-scripts.sh` (79), `contract-test.mjs` (103) | Run CI `integration`, `db-cloud`, `infra` jobs or `scripts/check-all.sh` |
| 5 | Frontend UI automated tests (component + E2E) | ✅ | `web/src/**/*.test.ts(x)` (103 Vitest tests across 20 files + V8 coverage gate `≥ 70%` across all `web/src/`) + `web/e2e/*.spec.ts` (108 Playwright tests incl. 64 `axe-core` WCAG 2.1 AA checks) | `cd web && npm run coverage && npm run test:e2e` |
| 6 | All automated tests run in CI on clean infrastructure with visible logs | ✅ (all 11 `ci.yml` jobs + 3 `integrity.yml` jobs green from run `#12` through `#26`) | `.github/workflows/ci.yml` (11 jobs incl. `web` coverage + Playwright E2E) + `.github/workflows/integrity.yml` (3 jobs) | Inspect Actions runs (`c941f13`..`3749aa5`); see [docs/cicd/README.md](../cicd/README.md) |
| 7 | Testing strategy, test types, tools, local run instructions & justified coverage gaps | ✅ | §3, §4, §10, §11 | Read §3.4 (coverage gaps) and §10 (reproduction commands) |
| 8 | Clear naming convention & directory structure | ✅ | §4.1 (`*.test.ts(x)`, `*.property.test.ts`, `*.int.test.ts`, `*.spec.ts`, `test_*.py`, `e2e/pages/*.page.ts`) | Inspect repository layout |

#### Maximum requirements

| # | Claimed | State | Where | How to check |
|---|---|---|---|---|
| 1 | Comprehensive multi-layer strategy (unit, integration, component, E2E) | ✅ | §4 (5-layer pyramid: `675` unit/component/property, `149` integration, `111` contract/schema, `161` E2E/a11y/AI, `227` static/container/resilience) | See Figure 2 (`fig2_test_pyramid_and_suites.png`) |
| 2 | Cover all business-critical areas using mocking, test doubles, fixtures & in-memory/ephemeral infrastructure | ✅ | §4.3 (CSV validation, RBAC, provenance, OOD, cryptography, prompt-injection; `StubBackend`, fake SMTP, fake Gemini, fake `az`, `mock-api.ts`) | Inspect `services/assistant/tests/fakes.py`, `web/e2e/mock-api.ts`, `infra/scripts/test-scripts.sh` |
| 3 | Complex distributed integration scenarios (multi-service, DB migrations, RabbitMQ outbox/inbox, DLQ, resilience) | ✅ | `scripts/e2e.sh` (28), `scripts/resilience.mjs` (11), `services/common/src/outbox.test.ts`, `messaging.test.ts`, `handlers.test.ts` | Inspect [docs/backend/evidence/resilience.txt](../backend/evidence/resilience.txt) and CI `integration` job |
| 4 | Additional quality techniques: property-based, mutation, and contract testing | ✅ | Property tests (`spectrum-csv.property.test.ts`, `test_properties.py`), mutation testing (`scripts/mutation-check.mjs`: `23/24` = `95.8%` raw / `100%` non-equivalent), OpenAPI (`103`), AsyncAPI, JSON Export Schema & RFC 8032 golden vectors | Run `node scripts/mutation-check.mjs --write` and inspect §6.1–§6.3 |
| 5 | Full CI/CD pipeline with quality gates (coverage thresholds, lint, static analysis, audits) | ✅ | `ci.yml`: Node `≥70%` / `≥80%`, Web all `web/src/` `≥70%` (`coverage-web`), Inference `≥80%`, Assistant `≥80%`, ML `≥80%`, Integrity `≥90%`; ESLint, Prettier, `pyflakes`, `hadolint`, `shellcheck`, `npm audit`, `pip-audit`, optional SonarCloud | Inspect `.github/workflows/ci.yml` and [docs/cicd/README.md](../cicd/README.md) |
| 6 | Document architecture rationale, how tests caught real defects & future recommendations | ✅ | §4, §7.4 (Defect Case Studies), §9 (Comparisons & Recommendations) | Review how `DEF-001`–`DEF-039` drove permanent regression tests and live backlog priorities |
| 7 | Performance / load / stress testing under concurrency | ✅ | `tests/load/gateway-load.k6.js` + `scripts/load-test-platform.mjs` + [load-test-results.md](evidence/load-test-results.md) + `services/assistant/scripts/loadtest.py` | Run `node scripts/load-test-platform.mjs --write`; see Figure 5 (`fig5_load_performance_curves.png`) |

#### Criterion 16 penalties self-audit

| Penalty Category | Status | Evidence / Justification |
|---|---|---|
| Coverage (`-2`) | ✅ Clear | Every single backend, frontend, ML, assistant, and cryptography suite exceeds 70 % (`74.1 %`–`97.0 %`, including **all `web/src/` at `93.8 %` lines / `85.9 %` branches / `83.7 %` functions** via `@vitest/coverage-v8`, hard-gated at `≥ 70 %` in CI) |
| Test quality (`-1`) | ✅ Clear | Validated independently by mutation testing (`23/24` killed, `100 %` non-equivalent) and property-based fuzzing |
| CI/CD (`-1`) | ✅ Clear | All test suites run automatically in GitHub Actions; failing runs (`#2`, `#3`) block downstream builds |
| Documentation (`-1`) | ✅ Clear | Strategy, local reproduction steps, Windows/Linux differences, and coverage gaps fully documented |
| Stability (`-1`) | ✅ Clear | Deterministic PRNG seeds (`20261215`, `20261216`, `20261205`), isolated fake clocks/ports, zero flaky retries needed (`0` failed across 12 local suites) |
| Architecture (`-1`) | ✅ Clear | Full multi-layer pyramid including real PG/RabbitMQ/Redis integration, full-stack E2E, resilience, and Page Object UI tests |
| Logic (`-2`) | ✅ Clear | Real logic validated against real NumPy MAF5 weights, PostgreSQL triggers, Express middleware, Ed25519 cryptography, and Ajv schemas |
| Code use (`-1`) | ✅ Clear | Tests assert observable behaviour/contracts (HTTP status, JSON schema, DOM roles/labels, statistical bounds), not private internals |

#### Application commitment 16

*Verbatim commitment (`43I-00_Diploma_Application_Krichevtsov_Aleksandr.docx`, row 16, translated from Russian):*
"Unit tests of business logic following FIRST principles, integration tests of the API and data-access layer, component
and E2E tests of key user scenarios. Code coverage at least 70% with a coverage-tool report, full test-suite execution in
CI on a clean environment, description of testing strategy and known coverage gaps."

*State:* **Met** across all seven coverage-gated backend, frontend, ML, assistant, and cryptography suites (`services` Node unit
`74.1 %` / CI unit+integration `86.9 %`, `web/` all `web/src/` `93.8 %` L / `85.9 %` B / `83.7 %` F and core `90.6 %` L via `@vitest/coverage-v8`, `services/inference` `93 %`, `services/assistant` `91 %`, `ml/exo_ml` `92 %`,
`integrity/exo_integrity` `96 %` Win / `97 %` Linux CI), plus `103` Vitest unit/component tests, `106` passing (`+2` desktop-touch
skipped = `108` total) Playwright E2E/accessibility checks, `103` OpenAPI contract tests, and `23/24` mutation-test kill
rate. Root [`README.md` §Tests and coverage](../../README.md#tests-and-coverage) documents every local command and CI coverage artifact path; the `web` coverage gate and Playwright CI steps passed green on GitHub Actions from run `#12` (`c941f13`) onwards.

---

## 3. Testing Strategy

### 3.1 Scope, Goals and Objectives

- **System under test (SUT):** all seven runtime services (`gateway`, `identity`, `catalog`, `retrieval`, `registry`,
  `inference`, `assistant`), PostgreSQL 16 schemas (`identity`, `catalog`, `retrieval`, `registry`), RabbitMQ async
  messaging with transactional outbox/inbox, Redis visibility cache, `ml/exo_ml` training/evaluation/export pipeline,
  `integrity` SHA-256/Ed25519 verification toolkit, React 18 TypeScript SPA (`web/`), Dockerfiles/Compose stacks, and
  Azure Bicep/shell deployment automation (`infra/`).
- **Primary goals:**
  1. Verify **scientific integrity**: zero data leakage in splits, mathematically valid credible intervals and OOD flags,
     deterministic provenance, and fail-closed cryptographic checks.
  2. Enforce **access control and data licensing**: private-by-default isolation, RBAC parity (`401`/`403`/`404`), and
     strict refusal to export restricted-licence (`CC BY-NC`) data.
  3. Guarantee **operational resilience and performance**: zero lost jobs across service restarts, bounded rate limiting,
     and single-core surrogate inference well below the `1,000 ms` NFR-1 budget.
  4. Assess **user experience and accessibility**: WCAG 2.1 AA compliance across themes/viewports and qualitative
     inspection of workflows and live LLM responses.

### 3.2 Entry and Exit Criteria

| Gate | Criteria | Current Status (updated 29 Dec 2026) |
|---|---|---|
| **Entry** | Requirements frozen in revised BA (`2026-11-11`); OpenAPI/AsyncAPI specs linted; migrations & deterministic test seeds (`db/test-data/`) load cleanly; CI runner definitions committed. | ✅ Met |
| **Exit — Functional & Automated** | 100 % of offline automated suites exit `0`; every coverage-gated module meets its CI floor (`≥ 70%` / `≥ 80%` / `≥ 90%`); `0` open Critical defects; all `Must` requirements traced in RTM; `0` open High defects. | ✅ Met (`0` failed local suites; `0` open Critical, `0` open High — `DEF-035`–`DEF-039` fixed with regression tests on 29 Dec 2026; only `DEF-031` Medium concurrent free-tier latency remains open) |
| **Exit — Security & Accessibility** | `0` moderate+ vulnerabilities in audited backend/DB/Python manifests; `140/140` container security checks & `22/22` digest pins pass; `0` `axe-core` WCAG 2.1 A/AA violations across all 17 pages × 2 themes × 2 devices. | ✅ Met (`web/` npm audit limitation explicitly disclosed) |
| **Exit — Non-Functional & Live Cloud** | Per-spectrum latency `≤ 1,000 ms` (NFR-1); live 1,000-spectrum Azure batch (K1/K4), live HTTPS uptime (NFR-5), and ≥ 3 external volunteer usability sessions (NFR-6) completed. | 🟡 Partial — NFR-1 **PASS** (`180.9 ms` standalone / `322.1 ms` 1-VU HTTP p50), live Azure deployment (19 Dec) & K1 `4.3 min` / K4 `95.5 %` **PASS** (24 Dec, [docs/cloud](../cloud/README.md)); external volunteer test (NFR-6) pending |

### 3.3 Risk-Based Test Prioritization

Prioritization maps directly to the nine project risks in Business Analysis §5 (`R1`–`R9`) plus operational deployment risks:

| Tier | BA Risk Link | Target Areas | Test Techniques & Suites | Measurable Impact |
|---|---|---|---|---|
| **P0 — Smoke** | R1, R2 | Stack readiness, sign-in, UC-1 retrieval happy path, UC-2 registry browse | `scripts/e2e.sh` (28), `e2e/retrieval.spec.ts`, `db/scripts/verify.sh` (39) | Runs on every PR; catches broken wiring in < 2 min |
| **P1 — Critical** | R2, R4, R6, R7 | Privacy/RBAC/404 parity, restricted-licence export refusal, CSV validation, W3C PROV completeness, cryptographic tampering, prompt-injection defense, CI secret masking | `contract-test.mjs` (103), `integrity` (205 + 5), `services/assistant` (140), `spectrum-csv.property.test.ts`, `infra/scripts/test-scripts.sh` (79) | Prevented/caught all 4 Critical defects (`DEF-001`, `DEF-002`, `DEF-021`, `DEF-023`) before defense |
| **P2 — High** | R1, R3, R5, R8 | OOD detection (K3a), calibration coverage (K2a/K2b), RabbitMQ fault injection & DLQ, rate-limit burst isolation, surrogate single-core latency (NFR-1), WCAG 2.1 AA | `ml` tests, `resilience.mjs` (11), `load-test-platform.mjs`, `mutation-check.mjs` (24), `accessibility.spec.ts` (64 axe checks) | Raised mutation score `87.5 % → 95.8 %` (`100 %` non-equivalent); caught `DEF-012`, `DEF-013`, `DEF-029`, `DEF-034` |
| **P3 — Medium** | R8, R9 | Adaptive UI extreme viewports (200 px watch to 4K), display settings, batch mixed-file UX, cross-OS Windows/Linux path parity, live LLM & exploratory UI quality | `adaptive.spec.ts`, `adaptive-audit.mjs`, `qualitative-audit.md` (`ET-01`–`ET-06`) | Caught watch overflow (`DEF-008`), mobile CLS `0.165` (`DEF-005`), live LLM D05 polarity slip (`DEF-031`), and live `/assistant` SSE & UI defects (`DEF-035`–`DEF-039`) |
| **P4 — Low / Deferred** | R4, R5 | Stage-1 ADC 2025/2024 notebooks (Should), 2-model comparison UI (Could), raw 2,000 posterior sample CSV export (Should) | Documented as `NOT EXECUTED` / `PARTIAL` in RTM | Protected Must-have delivery under MoSCoW cut order |

### 3.4 What Is NOT Tested and Why (Explicit Scope Exclusions)

1. **Live Azure cloud deployment (`cd.yml`, `uptime.yml`, NFR-5 uptime, live K1/K4 1,000-spectrum batch):** At the 16 December Cycle 5 snapshot, the Azure subscription had not yet been renewed so those RTM items were marked `NOT EXECUTED` / `PARTIAL`. On **19–24 December 2026**, the platform was deployed live on Azure (`cd` `#27`, `#32`, `#33`), `uptime.yml` began continuous checks, and the live 1,000-spectrum benchmark passed K1 (`4.3 min ≤ 20 min`) and K4 (`95.5 %`) — see [docs/cloud/README.md](../cloud/README.md); the Cycle 5 RTM snapshot below retains the 16 December numbers unchanged for provenance.
2. **External volunteer usability test (BA NFR-6: ≥ 3 volunteers complete UC-1 in ≤ 3 min without help):** Scheduled prior to pre-defense with informed consent; no volunteer timings are invented.
3. **Stage-1 ADC 2025/2024 signal extraction (`US-1.2`, `US-3.1`–`US-3.3`):** `Should`/`Could` priority, deferred under BA MoSCoW cut order. Repository compliance (zero Kaggle raw files stored) IS verified (`TC-003`).
4. **Web Worker thread & `web/` `npm audit` gate:** `@vitest/coverage-v8` enforces a hard `≥ 70 %` line-coverage gate across **all `web/src/`** (measured **`93.8 %` lines**, `85.9 %` branches, `83.7 %` functions across 103 Vitest tests in 20 files; core `api+features+lib+stores` = `90.6 %` lines) and uploads `coverage-web` in CI. Only the 40-line browser Web Worker wrapper `web/src/features/retrieval/check.worker.ts` remains uncovered in jsdom (its CSV validation core `spectrum-csv.ts` is at `100 %` lines, and batch worker execution runs in real Chromium via Playwright `e2e/retrieval.spec.ts`). Separately, `web/` has 34 pre-existing `npm audit` findings (4 high in production dependencies, disclosed in `docs/cicd/README.md` Limitation #9) and is not yet gated on `npm audit`.
5. **Physical foldable devices, physical iOS/Android on-screen keyboards, Firefox and WebKit/Safari browsers:** Adaptive UI and Playwright E2E run on Chromium (Desktop Chrome + Pixel 7 mobile emulation) and `adaptive-audit.mjs` across 11 viewports.
6. **Live Gemini concurrent load re-test after patch 4 and Gemini-embedding RAG evaluation:** Live load test ran pre-patch-4 (`p95 = 13.03 s > 10 s`, **NOT MET**, disclosed as `DEF-031`), and Gemini-embedding evaluation stopped on free-tier quota (`docs/ai-assistant/README.md`).

---

## 4. Multi-Layer Test Architecture & Engineering Practices

```mermaid
flowchart TB
  subgraph CI["GitHub Actions CI (11 jobs in ci.yml + 3 jobs in integrity.yml)"]
    direction LR
    S1["Static & Lint\nESLint · Prettier · pyflakes\nhadolint · shellcheck · Bicep\nnpm/pip audit · check-containers"]
    S2["Unit & Property\nnode:test (112 CI / 111+1 Win) · unittest (94 + 140)\nexo_ml (17) · pytest (205 CI / 199+6 Win)\nVitest (103) · Mutation (24)"]
    S3["Integration & Contract\nReal PG + MQ + Redis (16 int)\nDB verify (39) · OpenAPI (103)\nAsyncAPI · Export Schema · Golden Vectors"]
    S4["E2E, A11y & Resilience\nscripts/e2e.sh (28) · Playwright (106+2)\naxe-core WCAG 2.1 AA (64)\nresilience.mjs (11) · Load Curves"]
  end

  subgraph Artifacts["Automated Reports & Evidence"]
    A1["Coverage XML & LCOV\n74.1–97.0 % across 7 gated suites"]
    A2["JSON Evidence & Charts\nmetrics-summary · load · mutation\ndefects-and-cycles · fig1–fig6"]
    A3["Qualitative Audits\n6 Exploratory Charters (incl. live ET-06)\nNielsen 10 · Walkthroughs · Lighthouse"]
  end

  S1 --> S2 --> S3 --> S4
  S2 --> A1
  S3 --> A2
  S4 --> A2
  S4 --> A3
```
*Figure 0 — Four-stage automated verification pipeline feeding coverage, quantitative JSON/charts, and qualitative audits. Source: [`diagrams/testing-architecture.mmd`](diagrams/testing-architecture.mmd).*

### 4.1 Naming Conventions and Directory Structure

| Layer / Runtime | Naming Convention | Locations |
|---|---|---|
| Node.js Unit & Property | `*.test.ts`, `*.property.test.ts` co-located with SUT | `services/{common,gateway,identity,catalog,retrieval,registry}/src/` |
| Node.js Real-DB/MQ Integration | `*.int.test.ts` (excluded from unit-only run) | `services/{identity,catalog,retrieval,registry}/src/` |
| Python Unit, API & Property | `test_*.py` | `services/inference/`, `services/assistant/tests/`, `ml/tests/`, `integrity/tests/` |
| Frontend Component Tests | `*.test.ts`, `*.test.tsx` | `web/src/{api,components,features,lib,pages}/` |
| Frontend E2E & Page Objects | `*.spec.ts`, `pages/*.page.ts` | `web/e2e/` (`sign-in.page.ts`, `retrieve.page.ts`, `registry.page.ts`, `assistant.page.ts`) |
| Cross-System, Load & Mutation | `*.mjs`, `*.sh`, `*.k6.js` | `scripts/`, `tests/load/`, `docs/api/tools/`, `db/scripts/`, `infra/scripts/` |

### 4.2 Adherence to FIRST Principles

| Principle | How Enforced Across Exo Retrieval Platform |
|---|---|
| **Fast** | Unit & component suites complete in seconds (`web-vitest` + V8 coverage `11.7 s`, `services/inference` `18.1 s`, `integrity` `20.0 s`, `mutation-check.mjs` 24 mutants in `3.0 s`). Heavy live-service suites (`integration`, `resilience.mjs`) are separated from fast local unit checks. |
| **Independent** | Every unit test constructs fresh in-memory repositories/doubles; `rate-limiter.test.ts` uses injected virtual clocks; Playwright uses fresh browser contexts per test; `db/scripts/load-test-data.sh` resets PostgreSQL cleanly before integration runs. |
| **Repeatable** | Property tests use deterministic PRNG seeds (`20261215` in Node `spectrum-csv.property.test.ts`, `20261215` and `20261216` in Python `test_properties.py`); ML splits lock seed `20261205`; `SurrogateBackend` derives per-spectrum RNG seed from SHA-256 of input bins; `export_heldout_csv.py` zeroes gzip `mtime` (`DEF-024`). |
| **Self-Validating** | Zero manual inspection of stdout required to decide pass/fail: strict exit codes, automated coverage thresholds (`--min-lines`, `--fail-under`), Ajv JSON Schema assertions, `axe-core` zero-violation checks, and `collect-test-metrics.mjs`. |
| **Timely** | Every criterion milestone (`C1`–`C5`) shipped tests alongside code; every closed review or runtime defect (`DEF-001`–`DEF-034`, excl. open `DEF-031`) received a permanent regression test in the same fix commit, while `ET-06` open defects (`DEF-035`–`DEF-039`) are tracked for the next sprint. |

### 4.3 Test Doubles, Fixtures and Page Object Model

- **Backend test doubles:** `FakeClock` in `rate-limiter.test.ts`; silent/rejecting SMTP transports in `identity.service.test.ts`; `StubBackend` in `services/inference` (deterministic 8-bin fixture decoupled from 52-bin NumPy weights); `FakeGeminiClient` & `FakePlatformClient` in `services/assistant/tests/fakes.py`; fake `az` CLI binary in `infra/scripts/test-scripts.sh`.
- **Browser API interception & Page Object Model (`web/e2e/`):** `web/e2e/mock-api.ts` intercepts `/api/*` deterministically (including SSE `/api/assistant/v1/chat/stream` and configurable 429 rate-limit mode) so Playwright tests run offline with zero backend flake. UI selectors and user actions are encapsulated in four Page Objects (`web/e2e/pages/sign-in.page.ts`, `retrieve.page.ts`, `registry.page.ts`, `assistant.page.ts`) using WCAG accessible roles/labels rather than brittle CSS classes, actively used across `web/e2e/retrieval.spec.ts`, `web/e2e/registry.spec.ts`, and `web/e2e/assistant.spec.ts`.

---

## 5. Advanced Test Design Techniques

All five black-box / specification-based test design techniques required for Criterion 17 Maximum #2 were applied to
business-critical modules, quantifiably improving edge-case coverage while minimizing test redundancy.

### 5.1 Equivalence Partitioning (EP) — Transit Spectrum CSV Validation

Input domain: CSV rows `(wavelength_um, depth, depth_err)` for an `N`-bin model grid (`N = 8` fixture, `N = 52` ABC).

| Partition ID | Input Class | Validity | Representative Test Input | Expected Outcome | Backing Test |
|---|---|---|---|---|---|
| **EP-1** | Valid `N` rows, any row/col order, optional BOM/CRLF, `0 < d < 1`, `e > 0`, `|Δλ| ≤ 1e-3` | Valid | Canonical, shuffled, BOM+CRLF spectra | Parsed & sorted `binIndex 0..N-1` | `spectrum-csv.property.test.ts` |
| **EP-2** | Empty file or header-only | Invalid | `""`, `"wavelength_um,depth,depth_err"` | HTTP 422 / UI error `"empty"` | `spectrum-csv.test.ts`, `M01` |
| **EP-3** | Missing required column | Invalid | Drops `depth_err` header | HTTP 422 naming missing column | `spectrum-csv.test.ts`, `M03` |
| **EP-4** | Wrong bin count (`< N` or `> N`) | Invalid | 6 bins or 9 bins for 8-bin grid | HTTP 422 reporting actual vs required bins | `e2e/retrieval.spec.ts`, `M04` |
| **EP-5** | Non-numeric / `NaN` / `Infinity` cell | Invalid | `"NaN"`, `"Infinity"`, `"abc"` | HTTP 422 naming offending row & column | `spectrum-csv.property.test.ts`, `M05` |
| **EP-6** | Unphysical transit depth (`d ≤ 0` or `d ≥ 1`) | Invalid | `-0.01`, `0`, `1`, `1.000001`, `1.5` | HTTP 422 naming row & `(0, 1)` range | `spectrum-csv.property.test.ts`, `spectrum-csv.test.ts`, `M06`/`M07` |
| **EP-7** | Non-positive uncertainty (`e ≤ 0`) | Invalid | `-1e-5`, `0` | HTTP 422 naming row & `> 0` rule | `spectrum-csv.property.test.ts`, `M08` |
| **EP-8** | Off-grid wavelength (`|Δλ| > 1e-3 µm`) or duplicate bin | Invalid | `λ ± 0.00101 µm` or two rows at same `λ` | HTTP 422 naming mismatched wavelength | `spectrum-csv.property.test.ts`, `M10` |

*Redundancy reduction:* Replacing ad-hoc hand-crafted files with 8 clean partitions + 200 seeded property variations achieves
**100 % line/branch/function coverage** on `services/retrieval/src/spectrum-csv.ts` and **10/10 non-equivalent mutants killed**.

### 5.2 Boundary Value Analysis (BVA)

| Domain Parameter | Specification Boundary | Values Tested (Below / On / Above) | Backing Tests |
|---|---|---|---|
| Transit depth `d` | `0 < d < 1` | `-0.01` (reject), `0` (reject), `1e-9` (accept), `0.5` (accept), `0.999999` (accept), `1` (reject), `1.000001` (reject), `1.5` (reject) | `spectrum-csv.property.test.ts`, `spectrum-csv.test.ts`, `M06`, `M07` |
| Uncertainty `depth_err` | `e > 0` | `-1e-5` (reject), `0` (reject), `1e-12` (accept), `1e-4` (accept), `0.5` (accept) | `spectrum-csv.property.test.ts`, `M08` |
| Wavelength tolerance `|Δλ|` | `≤ 1e-3 µm` | `±0.00099 µm` (accept), `0 µm` (accept), `±0.00101 µm` (reject), `+0.05 µm` (reject) | `spectrum-csv.property.test.ts`, `M10` |
| Token bucket allow & `Retry-After` | `tokens ≥ 1`; `ceil((1 - tokens)/rate)` | Burst exhaustion (`tokens < 1` → 429, kills `M13`); `120 rpm` fractional `0.5 s` wait → `Retry-After: 1` (kills `Math.floor` `M15`) | `rate-limiter.test.ts`, `M13`, `M15` |
| OOD Mahalanobis threshold `τ` | `ood_score ≤ 11.6532` ⇒ in-distribution | In-dist `8.68`, threshold `11.6532`, unphysical depth `0.50` (~33× nominal `0.015` → `ood_score > ood_threshold`) | `test_features_ood_metrics.py`, `test_properties.py` |
| NFR-1 inference latency | Single-core median `≤ 1,000 ms` | Sustained 20-req/stage runs: 1 VU p50 `322 ms` / p95 `344 ms` (PASS); 2 VUs p50 `648 ms` / p95 `673 ms` (PASS); 4 VUs p50 `1,306 ms` / p95 `1,342 ms` (single-worker queue threshold exceeded — proves horizontal scaling boundary) | `load-test-platform.mjs`, `benchmark_latency.py` |

### 5.3 Decision Table — Registry Access Control, Visibility & Licence Export

Combining **Role** (`guest`, `researcher`, `curator`), **Result visibility** (`private` vs `shared/public`), **Dataset export licence** (`CC BY 4.0` allowed vs `CC BY-NC` restricted), and **Catalog availability** (`up` vs `down`):

| Rule | Caller Role | Result Ownership / Visibility | Dataset Export Allowed? | Catalog Service | `GET /results/:id` | `POST /exports` Outcome | Verified By |
|---|---|---|---|---|---|---|---|
| **R1** | Guest (no JWT) | Private or Shared | Any | Up | `401 UNAUTHORIZED` | `401 UNAUTHORIZED` | `contract-test.mjs` (17×401) |
| **R2** | Guest (no JWT) | Public (`/public/:publicId`) | Any | Up | `200` (no `agentUserId`) | N/A | `registry.service.test.ts`, `DEF-002` |
| **R3** | Researcher (owner) | Own Private | Any | Up | `200` (full provenance) | `403 FORBIDDEN` (curator/admin only) | `contract-test.mjs`, `e2e/registry.spec.ts` |
| **R4** | Researcher (other) | Another's Private | Any | Up | `404 NOT FOUND` | `403 FORBIDDEN` | `registry.service.test.ts` |
| **R5** | Curator | Another's Private | Any | Up | `404 NOT FOUND` (no enum!) | `404 NOT FOUND` (identical to missing ID!) | `registry.service.test.ts`, `DEF-004` |
| **R6** | Curator | Shared | `true` (`CC BY 4.0`) | Up | `200` | `201`: `included: [id]`, `refused: []` | `e2e/registry.spec.ts`, `scripts/e2e.sh` |
| **R7** | Curator | Shared (mixed batch) | 1 `true` + 1 `false` (`CC BY-NC`) | Up | `200` | `201`: `included: [R1]`, `refused: [R2]` (reason logged) | `export-dialog.test.tsx`, `e2e/registry.spec.ts` |
| **R8** | Curator | Shared | Any | **Down** | `200` | `503 SERVICE UNAVAILABLE` (fail-closed; nothing exported) | `registry.service.test.ts` |

*Coverage gain:* Rules **R2**, **R5**, and **R8** directly exposed and locked down critical privacy and fail-closed
requirements (`DEF-002`, `DEF-004`). Instead of 24+ redundant Cartesian combinations, 8 rules exhaustively cover every
distinct authorization/export branch.

### 5.4 State Transition Testing — Asynchronous Retrieval Job Lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued : POST /retrieval/jobs\n(transactional outbox: InferenceRequested)
  queued --> running : InferenceStarted\n(worker consumes queue)
  queued --> failed : InferenceFailed / invalid command DLQ\n(onInvalid handler)
  running --> running : InferenceCompleted -> ResultProduced\n(awaits registry persistence)
  running --> succeeded : ResultStored\n(registry committed + inbox idempotent)
  running --> failed : InferenceFailed / ResultRejected\n/ 15-min stale timeout / DLQ exhausted
  failed --> queued : POST /retrieval/jobs (Retry)\n(idempotent re-queue on same spectrum+model)
  failed --> succeeded : Late ResultStored\n(registry already persisted result; DEF-014)
  succeeded --> succeeded : Duplicate event ignored\n(inbox deduplication; terminal state)
```
*State transition diagram of `retrieval.jobs.status`. Source: [`diagrams/job-state-transitions.mmd`](diagrams/job-state-transitions.mmd).*

| Transition Type | From → Event → To | Expected Behaviour | Backing Test |
|---|---|---|---|
| Valid nominal | `queued → InferenceStarted → running → ResultStored → succeeded` | Result linked, duration recorded, outbox marked sent | `scripts/e2e.sh`, `handlers.test.ts` |
| Valid recovery | `failed → POST /jobs (same spectrum+model) → queued` | Idempotent retry without HTTP 409 re-upload (`DEF-003`) | `retrieval.service.test.ts`, `e2e/retrieval.spec.ts` |
| Valid race fix | `failed → late ResultStored → succeeded` | Finalizes job when registry already saved result (`DEF-014`) | `handlers.test.ts` |
| Valid fault | `running → stale 15-min sweeper / ResultRejected / invalid DLQ → failed` | Job never hangs indefinitely (`DEF-013`) | `handlers.test.ts`, `scripts/resilience.mjs` |
| Forbidden / Idempotent | `succeeded → InferenceFailed` or duplicate `InferenceStarted` | Ignored via inbox event-ID deduplication; `succeeded` stays immutable | `handlers.test.ts`, `outbox.test.ts` |

### 5.5 Cause-Effect Graph — UC-1 Spectrum Upload & Job Acceptance

Boolean causes for `POST /retrieval/spectra` + `POST /retrieval/jobs`:
- **C1:** Valid researcher/admin JWT · **C2:** Within gateway rate limit (`tokens ≥ 1`) · **C3:** CSV passes schema & physical bounds · **C4:** Model version is active, calibrated & `stage2` · **C5:** New checksum (not duplicate) OR idempotent retry of failed job.

Observable effects: **E1** = `401` · **E2** = `429 + Retry-After` · **E3** = `422` / `409` rejection (nothing queued) · **E4** = `201` job queued + `InferenceRequested` outbox row.

Full truth table has $2^5 = 32$ rows; exploiting short-circuit cause dependencies (`C1 = 0 ⇒ E1` regardless of `C2..C5`; `C2 = 0 ⇒ E2` regardless of `C3..C5`) collapses **32 combinations into 7 minimal test vectors** (a **78 % reduction** in redundant test cases while retaining 100 % branch coverage):

| Case | C1 (JWT) | C2 (Rate) | C3 (CSV) | C4 (Model) | C5 (New/Retry) | Effect | Automated Check |
|---|---|---|---|---|---|---|---|
| CE-1 | `0` | `–` | `–` | `–` | `–` | **E1** (`401`) | `contract-test.mjs` |
| CE-2 | `1` | `0` | `–` | `–` | `–` | **E2** (`429 + Retry-After`) | `gateway/src/app.test.ts`, `load-test-platform.mjs` |
| CE-3 | `1` | `1` | `0` | `–` | `–` | **E3** (`422` CSV error) | `spectrum-csv.property.test.ts`, `e2e/retrieval.spec.ts` |
| CE-4 | `1` | `1` | `1` | `0` | `–` | **E3** (`422` uncalibrated/stage-1 model) | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| CE-5 | `1` | `1` | `1` | `1` | `0` (dup upload) | **E3** (`409` naming existing `spectrumId`) | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| CE-6 | `1` | `1` | `1` | `1` | `1` (fresh) | **E4** (`201` queued + outbox) | `scripts/e2e.sh`, `e2e/retrieval.spec.ts` |
| CE-7 | `1` | `1` | `1` | `1` | `1` (retry failed) | **E4** (`201` re-queued, `DEF-003`) | `retrieval.service.test.ts`, `e2e/retrieval.spec.ts` |

---

## 6. Advanced Automated Verification & Tooling

### 6.1 Property-Based Testing

1. **Node.js (`services/retrieval/src/spectrum-csv.property.test.ts`):** Deterministic PRNG (`seed = 20261215`) generates
   **200 valid transit spectra** with random row shuffles, all 6 column permutations, optional UTF-8 BOM, mixed LF/CRLF
   line endings, and wavelength jitter within `±0.0009 µm` — verifying every output matches canonical sorted bins
   byte-for-byte — plus exhaustive boundary-violation fuzzing (`d ∈ {-0.01, 0, 1, 1.000001}`, `e ∈ {-1e-5, 0}`, `NaN`,
   `Infinity`, `±0.00101 µm` off-grid).
2. **Python (`services/inference/test_properties.py`):** Verifies statistical & scientific invariants across **100 random
   8-bin spectra** (`StubBackend`, `seed = 20261215`) and **20 random 52-bin spectra** on the real trained
   **`SurrogateBackend`** (`surrogate-maf5-0.1.0`, `seed = 20261216`): monotonic interval ordering
   `ci95_low ≤ ci68_low ≤ median ≤ ci68_high ≤ ci95_high`, finite outputs, `ood_score ≥ 0`, exact determinism and
   row-permutation invariance on 5 of the 20 `SurrogateBackend` trials, and automatic OOD flagging (`ood_score > ood_threshold`)
   on extreme unphysical transit depth `0.50` (~33× nominal `0.015`).

### 6.2 Mutation Testing (`scripts/mutation-check.mjs`)

To verify that unit tests actually assert real logic rather than executing lines passively, `scripts/mutation-check.mjs`
injects **24 targeted mutants** (guard removals, boundary operator flips, constant shifts, rounding errors, escaping bugs,
provenance omissions) into isolated temporary copies of three high-risk compiled modules without modifying source files:

| Module | Mutants | Initial Run (Before S7 Fix) | Final Run (After S7 Fix) | Notes |
|---|---:|---:|---:|---|
| `services/retrieval/src/spectrum-csv.ts` | 11 | 10 / 11 (`90.9 %`) | **10 / 11 (`90.9 %`)** | Only survivor `M02` is an **equivalent mutant** (`.trim()` strips UTF-8 BOM `\uFEFF` in ECMAScript) |
| `services/gateway/src/rate-limiter.ts` | 7 | 6 / 7 (`85.7 %`) | **7 / 7 (`100.0 %`)** | Killed `M15` (`Math.ceil` → `Math.floor` on fractional `Retry-After`) via new regression test (`DEF-033`) |
| `services/registry/src/export-format.ts` | 6 | 5 / 6 (`83.3 %`) | **6 / 6 (`100.0 %`)** | Killed `M23` (blanked `modelSha256` in W3C PROV JSON) via new regression test (`DEF-033`) |
| **Total** | **24** | **21 / 24 (`87.5 %`)** | **23 / 24 (`95.8 %` raw / `100.0 %` non-equivalent)** | Runs in `3.0 s` (`3,036 ms`); full log in [mutation-results.md](evidence/mutation-results.md) |

### 6.3 Contract, Schema, Cryptographic & Resilience Suites

- **OpenAPI 3.0 HTTP contract (`docs/api/tools/contract-test.mjs`):** `103` live + recorded schema checks (Ajv) covering
  all 17 GET operations, 17 × `401`, 10 × `403`, and 57 recorded response examples.
- **AsyncAPI 3.0 (`docs/api/tools/asyncapi-validate.mjs`):** validates all 4 RabbitMQ channels, 8 operations, and 7 message schemas.
- **W3C PROV Export JSON Schema (`scripts/check-export-schema.mjs`):** validates compiled `registry/dist/export-format.js`
  against `docs/api/export/export-record.schema.json` (`2/2` records valid, gated in CI `node` job).
- **Cryptographic parity (`integrity/`):** `205` Python tests (`97 %` Linux CI branch coverage, `199 passed + 6 POSIX/symlink skipped` on non-elevated Windows) + `5` Node.js golden-vector tests verifying cross-language RFC 8032 / DSSE PAE / canonical JSON parity and 100 % bit-flip tampering rejection (`docs/cryptography/evidence/attacks.json`).
- **Fault-injection resilience (`scripts/resilience.mjs`):** `11/11` checks stopping `inference`, `registry`, `retrieval`,
  and `rabbitmq` mid-flight and injecting malformed messages; plus Redis-down fail-open (`28/28` E2E still pass).

### 6.4 Performance, Load & Stress Testing (`tests/load/gateway-load.k6.js` & `scripts/load-test-platform.mjs`)

We provide both a **production k6 load script** (`tests/load/gateway-load.k6.js`, defining `steady_read_mix` ramping up to
25 VUs + `rate_limit_burst` with p95/error thresholds) and a **self-contained zero-dependency Node load harness**
(`scripts/load-test-platform.mjs`) executed on 15 Dec 2026 against the real Express gateway (`services/gateway/dist/app.js`)
and real FastAPI inference server (`StubBackend` and 52-bin `SurrogateBackend`, `OMP_NUM_THREADS=1`):

| Target | Concurrency | Requests | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 / Max (ms) | Errors | Outcome |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Express Gateway** (auth + proxy + RL) | 1 VU | 100 | `249.8` | `3.65` | `7.20` | `8.73` / `11.52` | `0 %` | ✅ |
| **Express Gateway** | 10 VUs | 100 | `410.1` | `23.24` | `30.44` | `30.96` / `31.04` | `0 %` | ✅ |
| **Express Gateway** | 20 VUs | 100 | `443.5` | `44.11` | `56.46` | `57.20` / `57.45` | `0 %` | ✅ |
| **Express Gateway** | 40 VUs | 200 | **`509.5`** | `76.98` | `91.27` | `91.73` / `91.82` | `0 %` | ✅ |
| **Gateway Rate-Limit Stress** (120 rpm, burst 30) | Flood 60 + Iso 10 | 70 | — | — | — | `Retry-After: 1 s` | Exact `30×200 + 30×429`; Iso `10/10×200` | ✅ |
| **FastAPI Inference (`StubBackend`, 8-bin)** | 10 VUs | 40 | **`648.4`** | `14.49` | `17.05` | `17.86` / `17.86` | `0 %` | ✅ |
| **FastAPI Inference (`SurrogateBackend`, 52-bin MAF5, 2,000 samples, 1 core)** | 1 VU | 20 | `3.0` | **`322.05`** | `343.50` | `355.87` / `355.87` | `0 %` | ✅ ≤ 1,000 ms (NFR-1) |
| **FastAPI Inference (`SurrogateBackend`, 1 core)** | 2 VUs | 20 | `3.1` | `648.01` | `672.60` | `685.76` / `685.76` | `0 %` | ✅ ≤ 1,000 ms |
| **FastAPI Inference (`SurrogateBackend`, 1 core)** | 4 VUs | 20 | `3.0` | `1,306.45` | **`1,341.80`** | `1,357.41` / `1,357.41` | `0 %` | ⚠️ Queue > 1 s (1 worker) |

*Interpretation:* Under sustained 20-request bursts with `OMP_NUM_THREADS=1`, single-core NumPy MAF5 inference stabilizes
at `~3.0–3.1 req/s` (`~322 ms` p50, `343.5 ms` p95, `355.9 ms` max at 1 VU — well inside the `1,000 ms` NFR-1 ceiling;
standalone benchmark `180.9 ms` without HTTP/JSON overhead). At 2 VUs latency remains below `1,000 ms` (`672.6 ms` p95);
at **4 concurrent requests against a single-core worker**, deterministic lock serialization pushes queueing latency to
`1,306 ms` p50 / `1,342 ms` p95 with `0 %` errors — empirically demonstrating the exact knee where horizontal inference
replica scaling (and RabbitMQ queueing) is required. Projected single-core 1,000-spectrum K1 batch duration is **~5.5
minutes** (well inside the 20-minute budget, excluding DB/queue overhead to be verified on Azure). Full output:
[load-test-results.md](evidence/load-test-results.md).

### 6.5 Professional Tool Configuration & Live Execution: Postman Collection (Newman)

`docs/testing/tools/exo-retrieval.postman_collection.json` + `exo-retrieval.postman_environment.json` provide a ready-to-import
**Postman v2.1** suite organized into **3 folders and 11 executable requests** (`1. Health & Security Boundaries`,
`2. Authentication & RBAC`, `3. Catalog, Registry & Public Access`) with **21 automated `pm.test(...)` assertions**
(status, schema, correlation header, RBAC `401`/`403`/`404` boundaries, public `agentUserId` redaction) and environment
variable chaining (`researcherToken`, `curatorToken`, `usableModelVersionId`).

**Live execution result (16 December 2026 against local Docker Compose stack on `http://localhost:8080`):**
`11/11` requests executed, `11/11` test scripts, **`21/21` assertions passed, `0` failed** in **`1,785 ms`**
(average response time `79 ms`, min `5 ms`, max `375 ms` on Argon2id login; `8.81 kB` received). Full CLI transcript:
[`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt).

---

## 7. Consolidated Quantitative Metrics Dashboard

All numbers below come directly from `node scripts/collect-test-metrics.mjs --write` ([metrics-summary.json](evidence/metrics-summary.json)),
`scripts/mutation-check.mjs --write` ([mutation-results.json](evidence/mutation-results.json)),
`scripts/load-test-platform.mjs --write` ([load-test-results.json](evidence/load-test-results.json)), and
[defects-and-cycles.json](evidence/defects-and-cycles.json).

### 7.1 Headline Quality Indicators (16 December 2026)

| Metric | Measured Value | Target / Gate | Interpretation |
|---|---:|---:|---|
| **Local fresh automated suites** | **920 passed, 0 failed, 9 skipped** (12 suites) | 0 failures | 100.0 % pass rate on Windows; all 7 Windows-only skips run & pass on Linux CI |
| **Combined automated checks (Local + CI/Stack ref)** | **1,323 passed / 1,326 executed (`99.77 %`)** across 24 suites | Growing trend | 4.0× growth from Cycle 1 (`329`) to Cycle 5 (`1,323` passing); only 3 failures are live free-tier Gemini dialog checks (`DEF-031`) |
| **Code coverage range (7 gated suites)** | **`74.1 %` – `97.0 %`** (`web/` all `web/src/` **`93.8 %`**, core `90.6 %`) | `≥ 70 %` (gates `70/80/90 %`) | Every gated backend, frontend, ML, assistant, and cryptography suite clears its threshold with margin |
| **Mutation kill score (24 targeted mutants)** | **`95.8 %` raw (`23/24`) / `100.0 %` non-equivalent** | `≥ 85 %` | Up from `87.5 %` after fixing M15 & M23 assertion gaps (`DEF-033`) |
| **WCAG 2.1 Level AA automated checks** | **64 / 64 checks (`0` violations)** | `0` violations | 16 pages (incl. `/assistant`) × 2 themes × 2 viewports via `@axe-core/playwright` |
| **Real defects logged (`C1`–`C5`)** | **39 total · 38 Fixed & Retested (`97.4 %`) · 1 Open (`DEF-031` Medium)** | `0` open Critical / High | 97.4 % closure rate (`0` open Critical, `0` open High); `DEF-035`–`DEF-039` caught in live `ET-06` on 16 Dec were fixed with regression tests on 29 Dec 2026 |
| **Defect density** | **`1.36` / KLOC** (app code, `28.7 KLOC`) · **`1.23` / KLOC** (full repo, `31.7 KLOC`) | Industry benchmark 1–5 / KLOC | Healthy defect density; test-to-code ratio averages `0.42` (`13,276` test LOC / `31,719` prod LOC), peaking at `0.85` (`integrity`) and `0.82` (`inference`) |
| **Defect leakage to CI / Live Runtime** | **3 CI (`7.7 %`) + 8 Live Runtime (`20.5 %`)** | Minimize late leakage | **71.8 %** (`28/39`) caught before CI/runtime (Code Review `16` = `41.0 %`, Unit/Local `6` = `15.4 %`, Cross-OS `6` = `15.4 %`); live human exploration `ET-06` caught `5` defects (`12.8 %`) missed by mocked automated suites |

### 7.2 Visual Metrics Dashboard

![Measured Code Coverage by Subsystem vs Automated CI Quality Gates](figures/fig1_coverage_by_component.png)
*Figure 1 — Measured code coverage across all 7 coverage-gated subsystems (including full `web/src/` at `93.8 %` lines, with core business logic `90.6 %` noted on axis) versus per-suite CI thresholds (red markers) and the 70 % diploma application minimum. Source: `scripts/make-testing-charts.py` reading `metrics-summary.json`.*

![Automated Checks by Test Layer and Test-to-Code Ratio](figures/fig2_test_pyramid_and_suites.png)
*Figure 2 — Left: distribution of 1,323 passing automated checks across five testing layers (healthy pyramid anchored by 675 unit/component/property checks). Right: Test LOC / Production LOC ratio across all nine subsystems (`0.10` in ML scripts up to `0.85` in Cryptography and `0.82` in Inference; `web/` at `0.42`).*

![Multi-Cycle Growth and Mutation Testing Impact](figures/fig3_test_cycles_evolution.png)
*Figure 3 — Left: growth of automated checks (`329 → 1,323`) and GitHub Actions CI jobs (`0 → 14`) across five development/testing cycles (`C1`–`C5`). Right: mutation kill score jump from `87.5 %` to `95.8 %` raw (`100.0 %` of 23 non-equivalent mutants) after closing two assertion gaps.*

![Real Defect Analytics: Subsystem, Severity and Discovery Phase](figures/fig4_defect_distribution.png)
*Figure 4 — Analysis of 39 real defects mined from project git commit history (`97fd68c`..S7), engineering logs, and live exploratory session `ET-06`: (a) concentrated in `services-node` (12), `web` (10), and `assistant` (5); (b) 4 Critical, 14 High, 14 Medium, 7 Low; (c) 71.8 % intercepted before CI or live runtime (`16` Code Review, `6` Unit/Local, `6` Cross-OS/Windows), while live runtime & exploratory session `ET-06` caught 8 defects (`20.5 %`) that offline mocks missed.*

![Load and Performance Curves: Express Gateway and FastAPI Surrogate](figures/fig5_load_performance_curves.png)
*Figure 5 — Left: Express Gateway concurrency scaling (1→40 VUs) reaching `509.5 req/s` at 40 VUs (p95 `91.3 ms`, 0 % errors). Right: Real 52-bin `SurrogateBackend` (`surrogate-maf5-0.1.0`, 2,000 samples, `OMP_NUM_THREADS=1`, 20 requests/stage) staying under 1,000 ms NFR-1 at 1–2 VUs (`344 ms` / `673 ms` p95) and crossing the single-worker queue ceiling at 4 VUs (`1,342 ms` p95, 0 % errors).*

![Requirements Traceability Verification Status](figures/fig6_rtm_coverage.png)
*Figure 6 — Verification status across all 30 tracked requirements (21 User Stories `EP1`–`EP6`, 8 `NFR`s, and `S6` AI Assistant): `15 PASS`, `8 PARTIAL` (core logic verified; cloud batch/10k search/live p95/H1 temp noted), `7 NOT EXECUTED` (4 deferred Stage-1/Could features + NFR-5 cloud uptime + NFR-6 volunteers + US-1.2).*

### 7.3 Multi-Cycle Comparison (`C1` – `C5`)

| Cycle | Dates | Milestone | CI Jobs | Automated Checks | Defects Found / Fixed | Key Coverage Milestones | Data-Driven Conclusion |
|---|---|---|---:|---:|---:|---|---|
| **C1** | 27–30 Nov | Stage 3: Frontend, Adaptive UI, API Docs | 0 | `329` | `11 / 11` | Not yet gated | Early code reviews & exploratory checks caught Critical privacy leaks (`DEF-001`, `DEF-002`) before any public deploy. |
| **C2** | 4 Dec | Async RabbitMQ, Outbox/Inbox, Observability | 0 | `387` | `5 / 5` | Not yet gated | Adding async messaging introduced failure modes (`DEF-012`–`DEF-015`), proving the need for fault-injection testing (`resilience.mjs`). |
| **C3** | 5–8 Dec | S1 Back-end + S2 Containerization + CI | 6 | `685` | `4 / 4` | Node `72.6 %` (`87.6 %` int), Inf `90 %` | First GitHub Actions runs (`#2`, `#3`) immediately caught lint/hadolint regressions; coverage gates locked floor at `70 %`/`80 %`. |
| **C4** | 11–14 Dec | S3 ML + S4 Cryptography + S5 Cloud/CI-CD | 13 | `1,076` | `7 / 7` | ML `92 %`, Int `97 %`, Inf `92 %` | Windows-with-spaces testing caught Critical fail-open verifier (`DEF-021`); code review caught CI password leak (`DEF-023`). |
| **C5** | 15–16 Dec *(R2 fixes 29 Dec)* | S6 AI Assistant + S7 Testing Consolidation | **14** | **`1,323`** *(of 1,326)* | `12 / 11` *(1 open)* | Node `74.1 %` (`86.9 %` int), Web `93.8 %` all (`90.6 %` core), Inf `93 %`, Asst `91 %`, ML `92 %`, Int `97 %` CI | Live Gemini testing exposed hidden thinking truncation (`DEF-029`) & fallback polarity error (`DEF-031`); mutation testing tightened assertions (`DEF-033`); `@vitest/coverage-v8` (`93.8 %` all `web/src/`), Playwright E2E/axe, and live Newman (`11/11`, `21/21`) verified; live `ET-06` caught 5 real runtime/UI defects (`DEF-035`–`DEF-039`), all 5 fixed with regression tests on 29 Dec 2026. |

### 7.4 How Automated Testing & Reviews Improved Code Quality (Selected Case Studies)

1. **Preventing cross-user PII leakage (`DEF-001`, `DEF-002`, `DEF-028`):** Exploratory tab-switching and read-only reviews exposed cached private queries on sign-out and unstripped `provenance.agentUserId` in both the public route and AI assistant tools. Permanent assertions in `e2e/registry.spec.ts`, `registry.service.test.ts`, and `assistant/tests/test_api.py` guarantee zero regression.
2. **Catching a fail-open cryptographic verifier (`DEF-021`):** Running `integrity/verify/verify.mjs` from a Windows path containing a space (`DIPLOMA PROJECT`) caused the CLI main-guard to silently exit `0` without checking signatures! Fixing URL/path resolution and adding `test_review_fixes.py` permanently eliminated the bug.
3. **Eliminating CI secret leakage (`DEF-023`):** Testing `infra/scripts/deploy.sh` with `GITHUB_ACTIONS=true` proved that redirecting `::add-mask::` into `deploy.log` leaked the DB password into an unmasked artifact; `infra/scripts/test-scripts.sh` now asserts password absence across all 79 checks.
4. **Exposing unit-test blind spots via mutation testing (`DEF-033`):** `services/gateway/src/rate-limiter.ts` already had **100 % line and branch coverage**, yet mutation testing proved that replacing `Math.ceil` with `Math.floor` on `Retry-After` (`M15`) survived because tests only used whole-second refill rates! Adding a fractional refill test killed `M15` and demonstrated why mutation testing complements line coverage.
5. **Exposing fake-double blind spots via live API & exploratory testing (`DEF-029`, `DEF-031`, `DEF-035`–`DEF-039`):** All 140 offline assistant tests and 106 mocked Playwright E2E checks passed, yet live Gemini 3 calls exposed hidden-thinking truncation (`DEF-029`) and a fallback polarity inversion (`DEF-031`), while the live 35-minute Docker Compose exploratory session **`ET-06`** uncovered a live `/v1/chat/stream` failure (`DEF-035`, `api.py:298`) and four visual/layout bugs (`DEF-036`–`DEF-039`: desktop auth scroll, flush `<Select>` arrows, misaligned Send button, unstyled `<Input type="file">`) that mocked DOM/axe checks never flagged.

---

## 8. Qualitative Testing Summary

Five retrospective inspection charters (`ET-01`–`ET-05`), **one live 35-minute time-boxed exploratory session (`ET-06`,
16 Dec 2026 `17:02–17:37 UTC+4` against Docker Compose `http://localhost:8082`)**, Nielsen's 10 Usability Heuristics
table, and three step-by-step Wharton cognitive walkthroughs (`CW-01`–`CW-03`) are documented in
[**qualitative-audit.md**](qualitative-audit.md). Key takeaways:

- **Strengths verified by visual & interactive evidence:** clear workflow feedback (stepper, CSV error blocking, placeholder
  banners), domain-appropriate typography (`a to b` intervals avoiding minus-sign confusion), strong client-side error
  prevention, clean parameter table readability (confirmed in `ET-06` `17:12`), zero `axe-core` WCAG 2.1 A/AA violations
  across all 64 page-theme-viewport checks, and 100/100 Lighthouse Accessibility scores (`docs/frontend/lighthouse/summary.md`).
- **UX defects found and fixed (Cycles 1–5):** mobile Result page CLS `0.165 → 0.000` (`DEF-005`), 200 px watch overflow (`DEF-008`),
  Tailwind touch-target collision on desktop (`DEF-010`), and missing `/assistant` Playwright E2E/a11y coverage (`DEF-034`).
- **Qualitative & live-runtime follow-up (`ET-05` & `ET-06`, updated 29 Dec 2026):** all five defects discovered during live session `ET-06` (`DEF-035` High live `/assistant` restart `LocalEmbedder` error and `DEF-036`–`DEF-039` Low UI polish defects) plus the grouped-citation & tool-label fixes for `DEF-031` (`83b8007` + `rich-text.tsx`, 25 Dec live dialog re-run `15/15` with no errors in D02/D05) have been fixed and verified with regression tests. Remaining open items: NFR-6 external volunteer test (`≥ 3` users, UC-1 ≤ 3 min) scheduled before pre-defense, and live free-tier concurrent latency `p95 = 13.03 s > 10 s` (`DEF-031`).

---

## 9. Comparison of Testing Tools & Methodologies + Future Recommendations

### 9.1 Tool & Methodology Trade-Off Analysis

| Domain | Chosen Tool / Approach | Alternatives Evaluated | Why Chosen & Trade-Offs |
|---|---|---|---|
| **Backend Node unit & coverage** | Built-in `node:test` + V8 `--experimental-test-coverage` (`coverage.mjs`) | Jest, Vitest, Istanbul/nyc | Zero extra runtime dependencies on Node 24, fast startup, native LCOV for SonarCloud. Trade-off: requires custom `coverage.mjs` wrapper for Windows path normalization (`DEF-020`) and branch/function gates. |
| **Frontend component & E2E** | **Vitest** + `@vitest/coverage-v8` + Testing Library (unit/component, `103` tests) + **Playwright** + `@axe-core/playwright` (E2E/a11y) | Jest + Cypress, Selenium WebDriver | Vitest shares Vite's transform config seamlessly and emits V8 LCOV/JSON summaries (**`93.8 %` across all `web/src/`**, `90.6 %` core); Playwright natively emulates Pixel 7 mobile + coarse pointers + SSE route mocking in one parallel run (`58.4 s` for `106` passed + `2` desktop-touch skipped = `108` total checks), whereas Cypress lacks native multi-device touch emulation. |
| **Mutation testing** | Custom targeted AST/source mutator (`scripts/mutation-check.mjs`, 24 mutants in `3.0 s`) | StrykerJS, mutmut | StrykerJS adds heavy devDependencies and slow full-monorepo builds; a targeted zero-dependency mutator on compiled JS verifies critical security/validation/provenance invariants in `3.0 s`. Trade-off: covers 3 core modules rather than every service file. |
| **Load & stress testing** | **k6** script (`tests/load/gateway-load.k6.js`) + self-contained Node harness (`scripts/load-test-platform.mjs`) | Apache JMeter, Locust | k6 expresses ramped VU scenarios and SLA thresholds cleanly as versioned JS code; pairing it with a zero-install Node harness allows deterministic offline execution against real local Express & FastAPI servers on any machine without Go/JVM installs. |
| **API contract & manual exploration** | **Ajv** OpenAPI contract runner (`103` checks) + **Postman v2.1** collection | Dredd, Schemathesis, Swagger UI only | Ajv enforces strict CI schema parity against recorded and live responses; Postman gives reviewers and human testers interactive exploratory workflows with chained JWTs and automated `pm.test()` checks. |
| **Qualitative vs Quantitative** | Combined strategy (quantitative gates + exploratory charters + Nielsen heuristics + human transcript inspection) | Automated-only testing | Automated suites caught structural/regression bugs fast (`1,323` checks), yet **human qualitative audit** was the only layer that caught mobile visual jitter (`DEF-005`), watch clipping (`DEF-008`), the AI Assistant D05 polarity error (`DEF-031`), and five live Docker Compose defects in `ET-06` (`DEF-035`–`DEF-039`) that passed mocked automated suites. |

### 9.2 Prioritized Recommendations for Future Improvements

1. **Execute NFR-6 external usability study (Pre-Defense Priority 1):** Recruit ≥ 3 unassisted volunteers (with consent form) to time UC-1 (`≤ 3 min`). *(Live Azure deployment `cd.yml`, `uptime.yml`, and the 1,000-spectrum K1/K4 benchmark were completed on 19–24 December 2026 — see [docs/cloud](../cloud/README.md).)*
2. **Re-test AI Assistant concurrent latency under paid/higher-RPM quotas (`DEF-031`):** `DEF-035`–`DEF-039` and grouped `[S1, S2]` citation parsing (backend `83b8007` + frontend `rich-text.tsx`) were resolved on 25–29 December 2026; only the free-tier concurrent p95 (`13.03 s > 10 s`) remains open.
3. **Resolve `web/` dependency audit:** Upgrade transitive frontend dependencies to clear the 34 `npm audit` advisories (4 high in prod deps) so `npm audit` can be promoted to a hard CI gate alongside `services/` and `db/`.
4. **Expand cross-browser & Stryker/Hypothesis coverage:** Add WebKit/Firefox projects to Playwright CI on nightly runs,
   replace hand-rolled PRNG loops with `fast-check` / `hypothesis` shrinking, and enable `SONAR_TOKEN` so SonarCloud acts
   as a hard PR quality gate.

---

## 10. How to Reproduce Every Check Locally

All commands assume the repository root (`exo-retrieval-platform/`). On Windows, clear proxy variables (`NO_PROXY=127.0.0.1,localhost`) if running behind a corporate or sandbox proxy.

```bash
# 1. Run ALL 12 offline automated suites + LOC counter and refresh JSON/Markdown evidence:
node scripts/collect-test-metrics.mjs --write

# 2. Run targeted mutation testing (24 mutants across spectrum-csv, rate-limiter, export-format):
node scripts/mutation-check.mjs --write

# 3. Run real Express Gateway + FastAPI Inference (Stub & 52-bin Surrogate) load & rate-limit benchmarks:
node scripts/load-test-platform.mjs --write
# Or with k6 against a running Docker Compose stack:
k6 run -e BASE_URL=http://localhost:8080 tests/load/gateway-load.k6.js

# 4. Regenerate all 6 visualization charts directly from JSON evidence:
ml/.venv/Scripts/python.exe scripts/make-testing-charts.py   # or ml/.venv/bin/python on Linux/macOS

# 5. Individual suite quick commands (matching GitHub Actions CI; on Windows replace `.venv/bin/python` with `.venv/Scripts/python.exe`):
(cd services && npm run lint && npm run format:check && npm run build && npm run coverage)
(cd services/inference && .venv/bin/python -m coverage run -m unittest && .venv/bin/python -m coverage report)
(cd services/assistant && .venv/bin/python -m coverage run -m unittest discover -s tests -t . && .venv/bin/python -m coverage report)
(cd ml && .venv/bin/python -m coverage run -m unittest discover -s tests && .venv/bin/python -m coverage report && .venv/bin/python scripts/check_model_sync.py)
(cd integrity && .venv/bin/python -m coverage run --branch --source=exo_integrity -m pytest tests -q && .venv/bin/python -m coverage report --fail-under=90 && node --test verify/verify.test.mjs)
(cd web && npm run lint && npx prettier --check . && npm run build && npm run coverage && npm run test:e2e)
node scripts/check-containers.mjs && node scripts/pin-digests.mjs --check

# 6. Full Docker Compose integration, E2E, OpenAPI contract & fault-injection resilience stack:
bash scripts/check-all.sh
RABBITMQ_PASSWORD=<from .env> node scripts/resilience.mjs
```

---

## 11. Known Limitations, Decisions & Use of AI Tools

- **Known limitations:** Summarized in §3.4 (NFR-6 external volunteer test pending;
  Stage-1 ADC deferred per MoSCoW; `web/` has 34 pre-existing `npm audit` advisories not yet gated in CI and its 40-line `check.worker.ts` wrapper is covered in Playwright Chromium rather than jsdom; live Gemini
  concurrent p95 `13.03 s > 10 s` remains open as `DEF-031` while `DEF-035`–`DEF-039` were fixed on 29 Dec 2026; H1 `temperature` K2a `2.890 > 1.0` disclosed
  in `docs/ml/README.md`; physical foldable/Safari/Firefox untested; live Azure deployment and K1/K4 benchmark were completed 19–24 Dec 2026 after the Cycle 5 snapshot).
- **Decisions recorded:** All architectural choices (Page Object Model scope, targeted mutation engine, Windows/Linux
  parity skips, excluding `docs/testing/evidence/` from the RAG corpus snapshot while indexing `docs/testing/README.md`,
  wiring Playwright Chromium E2E into CI `web` job) are traceable directly in repository commit history (`git log`) and
  in the author's external Stage-4 decision log (`S7-D1`–`S7-D7`).
- **References:**
  - ISTQB CTFL Syllabus v4.0 (2023) — EP, BVA, Decision Tables, State Transitions, Risk-Based Testing.
  - Martin, R. C. (2008) *Clean Code* — FIRST principles for unit tests.
  - Nielsen, J. (1994) *10 Usability Heuristics for User Interface Design*; Wharton et al. (1994) *The Cognitive Walkthrough Method*.
  - W3C WCAG 2.1 Level AA (2018) & W3C PROV-DM (2013).
  - Diploma Project Knowledge Base rubrics: *Auto Tests* & *Testing* (EHU / ESDC).
- **Use of AI tools:** Claude (Anthropic) and Antigravity (Google) assisted the author in drafting test harnesses,
  property/mutation/load scripts, Page Objects, documentation, and verification reviews. All test executions, metrics,
  and defect records come verbatim from executed tool outputs and project git/decision history; no synthetic results or
  volunteer timings were invented. The author reviews and approves every change before committing.
