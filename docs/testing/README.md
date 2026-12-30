# Testing: Automated Suites & Quality Assurance (Criteria 16 & 17)

[![CI](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml)
[![Integrity](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml)

This guide indexes the testing documentation for **Exo Retrieval Platform** (Criteria 16 *Auto Tests* and 17 *Testing*). It covers all eight runtime services (`gateway`, `identity`, `catalog`, `retrieval`, `registry`, `analytics`, `inference`, `assistant`), PostgreSQL schemas, RabbitMQ/Redis messaging, `ml/exo_ml`, `integrity/` cryptography, the React SPA (`web/`), containers, and Azure `infra/`.

## Five Key Numbers (Cycle 6 — 30 December 2026)

1. **`1,472 / 1,472` passing automated checks (`100.0 %`)** across 25 suites (`1,027` executed locally in `229.1 s` + `445` CI/stack reference checks).
2. **`79.0 %` – `97.0 %` code coverage** across all 7 gated suites (`web/` all `web/src/` **`95.4 %`**, core `93.5 %`), all clearing tightened CI gates (`75 %`–`94 %`).
3. **`38 / 39` real defects closed (`97.4 %`)** across 6 cycles with **`0` Critical and `0` High open** (only `DEF-031` Medium free-tier Gemini concurrent latency remains open).
4. **`23 / 24` targeted mutants killed (`95.8 %` raw / `100.0 %` non-equivalent)** in `3.3 s`, supplemented by an empirical StrykerJS 10.3.0 trial (`139 / 199 = 69.85 %`).
5. **`68 / 68` `axe-core` WCAG 2.1 AA checks (`0` violations)** across 17 pages × 2 themes × 2 devices, plus live Azure **K1 `4.3 min ≤ 20 min`** and **K4 `95.5 % ≥ 90 %`** (24 Dec 2026).

Full tables, six charts (`fig1`–`fig6`), and historical cycle comparisons live in **[metrics.md](metrics.md)** (single source of truth).

## Read in This Order

| # | Document | What Question It Answers |
|---:|---|---|
| 1 | **[strategy.md](strategy.md)** | What is tested, how BA risks map to test levels and run cadence, and why 8 key testing choices were made |
| 2 | **[tools-and-environments.md](tools-and-environments.md)** | Which tool covers each layer, CI jobs vs local/on-demand scripts, and Linux CI vs Windows workstation differences |
| 3 | **[coverage.md](coverage.md)** | How each runtime measures coverage, exclusions, empirical `covered / (total + new)` scaling proof, tightened gates, and new-service checklist |
| 4 | **[ci-artifacts.md](ci-artifacts.md)** | JUnit XML, failure coverage, Playwright HTML report & retried traces, 90-day retention, and two live verified CI runs (`#34` green, `#21`/`#22` red) |
| 5 | **[test-design.md](test-design.md)** | Black-box techniques with worked examples: Equivalence Partitioning, Boundary Value Analysis, and 2 Decision Tables |
| 6 | **[state-transitions.md](state-transitions.md)** | UML job state machine (`event [guard] / action`), SQL status guards vs inbox dedup, exact code-line → test table, and diagram tools |
| 7 | **[advanced-checks.md](advanced-checks.md)** | Contract, `fast-check` & `Hypothesis` property tests, mutation testing + StrykerJS trial, fault-injection resilience, load/stress, and Postman/Newman |
| 8 | **[metrics.md](metrics.md)** | Consolidated headline dashboard, `fig1`–`fig6`, Cycles `C1`–`C6` trends, and defect-discovery case studies |
| 9 | **[test-cases.md](test-cases.md)** | Requirements Traceability Matrix (`17 PASS / 7 PARTIAL / 6 NOT EXECUTED`), 42 structured test cases (`TC-001`–`TC-042`), and 4 checklists |
| 10 | **[qualitative-audit.md](qualitative-audit.md)** | Exploratory charters (`ET-01`–`ET-05` + live 35-min `ET-06`), Nielsen's 10 Usability Heuristics, and 3 cognitive walkthroughs |
| 11 | **[test-report.md](test-report.md)** | Structured execution report (`30 Dec 2026`) and complete 39-defect register (`DEF-001`–`DEF-039`) with root causes and fix commits |
| 12 | **[how-to-run.md](how-to-run.md)** | Copy-paste commands to reproduce every suite, scaling proof, mutation check, load benchmark, chart, and link check |
| 13 | **[limitations.md](limitations.md)** | Honest scope exclusions (NFR-6 volunteers, NFR-5 active window, `web/` npm audit, Chromium-only, H1 temp), references, and AI disclosure |
| 14 | **[rubric-checklist.md](rubric-checklist.md)** | Full Criterion 16 & Criterion 17 Minimum, Maximum, Penalties, and Application Commitment mapping |

## Supporting Artifacts & Evidence

- **Raw JSON & transcripts ([`evidence/`](evidence/)):** [`metrics-summary.json`](evidence/metrics-summary.json), [`test-run-2026-12-30.md`](evidence/test-run-2026-12-30.md), [`test-run-2026-12-16.md`](evidence/test-run-2026-12-16.md) *(Cycle 5 baseline)*, [`coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt), [`mutation-results.md`](evidence/mutation-results.md), [`load-test-results.md`](evidence/load-test-results.md), [`defects-and-cycles.json`](evidence/defects-and-cycles.json), [`newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt).
- **Charts & diagrams:** [`figures/`](figures/) (`fig1`–`fig6`) · [`diagrams/job-state-transitions.mmd`](diagrams/job-state-transitions.mmd) · [`diagrams/testing-architecture.mmd`](diagrams/testing-architecture.mmd).
- **External tool configs:** [`tools/exo-retrieval.postman_collection.json`](tools/exo-retrieval.postman_collection.json) · [`tools/exo-retrieval.postman_environment.json`](tools/exo-retrieval.postman_environment.json) · [`tests/load/gateway-load.k6.js`](../../tests/load/gateway-load.k6.js).
- **Machine-readable RTM:** [`test-cases.json`](test-cases.json).
