# Testing: Automated Suites & Quality Assurance (Criteria 16 & 17)

[![CI](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/ci.yml)
[![Integrity](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml/badge.svg?branch=main)](https://github.com/aleksandr-krichevtsov/exo-retrieval-platform/actions/workflows/integrity.yml)

This guide indexes the testing documentation for **Exo Retrieval Platform** (Criteria 16 *Auto Tests* and 17 *Testing*). It covers all eight runtime services (`gateway`, `identity`, `catalog`, `retrieval`, `registry`, `analytics`, `inference`, `assistant`), PostgreSQL schemas, RabbitMQ/Redis messaging, `ml/exo_ml`, `integrity/` cryptography, the React SPA (`web/`), containers, and Azure `infra/`.

## Five Key Numbers (1 January 2027)

1. **1,101 checks passed, 0 failed** in one run of 12 suites (3 skipped: they apply to the other device). Another 446 results come from suites that need a database, a broker, Docker or a Gemini key.
2. **78.5 % to 97 % coverage** in the seven gated suites, measured with the versions of the CI (Node 22, Python 3.12). Every gate is above the 70 % of the application.
3. **59 of 60 recorded defects are fixed**; no Critical or High defect is open. The open one is `DEF-031` (Medium, latency on the free Gemini tier).
4. **23 of 24 injected faults are found** by the tests (95.8 %); the last one does not change the behaviour.
5. **0 accessibility violations** in 68 `axe-core` checks (17 pages, 2 themes, 2 devices).

All other numbers, the six charts and the comparison of the six cycles are in **[metrics.md](metrics.md)**.

## Read in This Order

| # | Document | What Question It Answers |
|---:|---|---|
| 1 | **[strategy.md](strategy.md)** | What is tested, how BA risks map to test levels and run cadence, and why 8 key testing choices were made |
| 2 | **[tools-and-environments.md](tools-and-environments.md)** | Which tool covers each layer, CI jobs vs local/on-demand scripts, and Linux CI vs Windows workstation differences |
| 3 | **[coverage.md](coverage.md)** | How each runtime measures coverage, exclusions, empirical `covered / (total + new)` scaling proof, tightened gates, and new-service checklist |
| 4 | **[ci-artifacts.md](ci-artifacts.md)** | JUnit XML, failure coverage, Playwright HTML report & retried traces, 90-day retention, and live examples of a green run (`#34`) and red runs (`#36`, `#21`, `#22`) |
| 5 | **[test-design.md](test-design.md)** | Black-box techniques with worked examples: Equivalence Partitioning, Boundary Value Analysis and Decision Tables |
| 6 | **[state-transitions.md](state-transitions.md)** | UML job state machine (`event [guard] / action`), SQL status guards vs inbox dedup, code line → test table, and diagram tools |
| 7 | **[advanced-checks.md](advanced-checks.md)** | Contract, `fast-check` & `Hypothesis` property tests, mutation testing + StrykerJS trial, fault-injection resilience, load/stress, and Postman/Newman |
| 8 | **[metrics.md](metrics.md)** | Consolidated headline dashboard, `fig1`–`fig6`, Cycles `C1`–`C6` trends, and defect-discovery case studies |
| 9 | **[test-cases.md](test-cases.md)** | Requirements Traceability Matrix (`17 PASS / 8 PARTIAL / 5 NOT EXECUTED`), 42 structured test cases (`TC-001`–`TC-042`), and 4 checklists |
| 10 | **[qualitative-audit.md](qualitative-audit.md)** | Exploratory charters (`ET-01`–`ET-05` + live 35-min `ET-06`), Nielsen's 10 Usability Heuristics, and 3 cognitive walkthroughs |
| 11 | **[test-report.md](test-report.md)** | Execution report (1 January 2027) and the register of 60 defects (`DEF-001`–`DEF-060`) with root causes and fix commits |
| 12 | **[how-to-run.md](how-to-run.md)** | Copy-paste commands to reproduce every suite, scaling proof, mutation check, load benchmark, chart, and link check |
| 13 | **[limitations.md](limitations.md)** | Honest scope exclusions (NFR-6 with a reservation, NFR-5 active window, `web/` npm audit, Chromium-only, H1 temp), references, and AI disclosure |
| 14 | **[rubric-checklist.md](rubric-checklist.md)** | Full Criterion 16 & Criterion 17 Minimum, Maximum, Penalties, and Application Commitment mapping |

## Supporting Artifacts & Evidence

- **Raw JSON & transcripts ([`evidence/`](evidence/)):** [`metrics-summary.json`](evidence/metrics-summary.json), [`test-run-2027-01-01.md`](evidence/test-run-2027-01-01.md), [`stack-run-2027-01-01.txt`](evidence/stack-run-2027-01-01.txt), [`test-run-2026-12-31.md`](evidence/test-run-2026-12-31.md) and [`stack-run-2026-12-31.txt`](evidence/stack-run-2026-12-31.txt) *(the day before, 37 checks fewer)*, [`test-run-2026-12-30.md`](evidence/test-run-2026-12-30.md) *(Windows, Node 24)*, [`test-run-2026-12-16.md`](evidence/test-run-2026-12-16.md) *(Cycle 5 baseline)*, [`coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt), [`mutation-results.md`](evidence/mutation-results.md), [`stryker-trial-2026-12-31.txt`](evidence/stryker-trial-2026-12-31.txt), [`load-test-results.md`](evidence/load-test-results.md), [`defects-and-cycles.json`](evidence/defects-and-cycles.json), [`newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt).
- **Charts & diagrams:** [`figures/`](figures/) (`fig1`–`fig6`) · [`diagrams/job-state-transitions.mmd`](diagrams/job-state-transitions.mmd) · [`diagrams/testing-architecture.mmd`](diagrams/testing-architecture.mmd).
- **External tool configs:** [`tools/exo-retrieval.postman_collection.json`](tools/exo-retrieval.postman_collection.json) · [`tools/exo-retrieval.postman_environment.json`](tools/exo-retrieval.postman_environment.json) · [`tests/load/gateway-load.k6.js`](../../tests/load/gateway-load.k6.js).
- **Machine-readable RTM:** [`test-cases.json`](test-cases.json).
