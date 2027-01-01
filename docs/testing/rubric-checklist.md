# Rubric Traceability Checklist (Criteria 16 & 17)

This document answers how every Minimum requirement, Maximum requirement, penalty check, and approved diploma application commitment for **Criterion 16 (Auto Tests)** and **Criterion 17 (Testing)** maps to repository files and runnable checks. Marks: ✅ = verified by command or recorded evidence · 🟡 = logic verified offline, live window or external user session pending · ⚠️ = known limitation disclosed in [limitations.md](limitations.md).

## 1. Criterion 16 — Automated Tests (70%+ Coverage)

### Minimum Requirements

| # | Requirement | State | Evidence & Where to Check |
|---|---|---|---|
| 1 | Structured, documented automated setup validating core logic | ✅ | `services/`, `web/`, `services/{inference,assistant}/`, `ml/`, `integrity/`, `db/`, `infra/`, `scripts/` ([tools-and-environments.md](tools-and-environments.md)) |
| 2 | ≥ 70 % coverage with standard tools + reports | ✅ | All 7 gated suites `78.5 %`–`97 %` (gates `75 %`–`94 %`, [coverage.md](coverage.md), [metrics.md](metrics.md)) |
| 3 | Unit tests following FIRST principles (common + edge cases) | ✅ | `826` unit/component/property checks across TS/JS & Python; FIRST summary in [strategy.md](strategy.md) |
| 4 | Integration tests (API, DB, auth/RBAC, config) | ✅ | `*.int.test.ts` (17), `db/scripts/verify.sh` (40), `db/cloud` (17), `infra` (99), `contract-test.mjs` (103) |
| 5 | Frontend UI automated tests (component + E2E) | ✅ | `127` Vitest tests (`95.8 %` all `web/src/`, `94.2 %` core) + `119` passing (`+3` viewport-skipped) Playwright + `68` `axe-core` checks |
| 6 | Automated tests run in CI on clean infra with visible logs & artifacts | ✅ | `.github/workflows/ci.yml` (11 jobs) + `integrity.yml` (3 jobs); JUnit XML, coverage, Playwright report & traces ([ci-artifacts.md](ci-artifacts.md)) |
| 7 | Strategy, test types, tools, local commands & justified coverage gaps | ✅ | [strategy.md](strategy.md), [coverage.md](coverage.md), [how-to-run.md](how-to-run.md), [limitations.md](limitations.md) |
| 8 | Clear naming convention & directory structure | ✅ | [tools-and-environments.md](tools-and-environments.md) §3 (`*.test.ts`, `*.property.test.ts`, `*.int.test.ts`, `*.spec.ts`, `pages/*.page.ts`, `test_*.py`) |

### Maximum Requirements

| # | Requirement | State | Evidence & Where to Check |
|---|---|---|---|
| 1 | Comprehensive multi-layer strategy (unit, integration, component, E2E) | ✅ | 5 layers (`1,101` checks in one run + `446` recorded stack results, [metrics.md](metrics.md) Figure 2, [strategy.md](strategy.md)) |
| 2 | Cover critical areas with mocking, doubles, fixtures & ephemeral infra | ✅ | `FakeClock`, silent SMTP, `StubBackend`, `FakeGeminiClient`, fake `az`, `web/e2e/mock-api.ts`, CI PG/MQ/Redis containers |
| 3 | Complex distributed scenarios (migrations, outbox/inbox, DLQ, resilience) | ✅ | `scripts/e2e.sh` (28), `scripts/resilience.mjs` (11), `handlers.test.ts`, `outbox.test.ts`, `messaging.test.ts` ([state-transitions.md](state-transitions.md)) |
| 4 | Additional quality techniques (property-based, mutation, contract) | ✅ | `fast-check` v4 + `Hypothesis` 6.179, `mutation-check.mjs` (`23/24`; StrykerJS 10.3.0 trial `139/199`), OpenAPI/AsyncAPI/Export/RFC 8032 ([advanced-checks.md](advanced-checks.md)) |
| 5 | Full CI/CD pipeline with quality gates (coverage, lint, static, audits) | ✅ | Coverage gates (`75 %`–`94 %`), workspace-sync guard, ESLint, Prettier, `pyflakes`, `hadolint`, `shellcheck`, `npm`/`pip` audit, Trivy `11/11` CVE gate |
| 6 | Document architecture rationale, defects caught & future recommendations | ✅ | 8 decision cards ([strategy.md](strategy.md)), 5 case studies ([metrics.md](metrics.md)), roadmap ([limitations.md](limitations.md)) |
| 7 | Performance / load / stress testing under concurrency | ✅ | `tests/load/gateway-load.k6.js` + `scripts/load-test-platform.mjs` ([advanced-checks.md](advanced-checks.md), [metrics.md](metrics.md) Figure 5) |

**Criterion 16 penalties audit:** Coverage ✅ · Test quality ✅ · CI/CD ✅ · Documentation ✅ · Stability ✅ (fixed seeds, `retries: 2` + retried traces on CI) · Architecture ✅ · Logic ✅ · Code use ✅.
**Application commitment 16:** **Met** — unit (FIRST), integration, component, E2E, `≥ 70 %` coverage with tool reports across all 7 gated suites (`78.5 %`–`97 %`), clean CI execution, strategy and coverage gaps documented.

## 2. Criterion 17 — Qualitative / Quantitative Testing

### Minimum Requirements

| # | Requirement | State | Evidence & Where to Check |
|---|---|---|---|
| 1 | Structured workflow with explicit qualitative + quantitative focus | ✅ | [strategy.md](strategy.md), [metrics.md](metrics.md), [qualitative-audit.md](qualitative-audit.md), 6 recorded cycles (`C1`–`C6`) |
| 2 | Scope, goals, entry/exit criteria justified by risks | ✅ | [strategy.md](strategy.md) §1–§2 + [limitations.md](limitations.md) |
| 3 | Requirements analysis / feature breakdown as basis for testing | ✅ | [test-cases.md](test-cases.md) §1 (30 requirements: 21 US, 8 NFR, AI-ASST; `17 PASS / 8 PARTIAL / 5 NOT EXECUTED`) |
| 4 | Manual test cases & checklists with preconditions, steps, expected results, priority | ✅ | [test-cases.md](test-cases.md) §2 (`TC-001`–`TC-042`) & §3 (4 checklists) |
| 5 | Quantitative metrics defined & measured | ✅ | [metrics.md](metrics.md) + `scripts/collect-test-metrics.mjs` + `evidence/metrics-summary.json` |
| 6 | Qualitative findings on usability, UX, flows & inconsistencies | ✅ | [qualitative-audit.md](qualitative-audit.md) (`ET-01`–`ET-05` + live 35-min `ET-06`, Nielsen 10, `CW-01`–`CW-03`) |
| 7 | Structured test execution report with defects, environment & retesting | ✅ | [test-report.md](test-report.md) (`60` defects `DEF-001`–`DEF-060`, `59` closed, no Critical or High open) |
| 8 | Professional testing tool configured & documented | ✅ | Postman v2.1 + live Newman (`11/11`, `21/21`), k6, Playwright + `axe-core`, Lighthouse, Ajv, `hadolint`, `shellcheck` |
| 9 | Full project in Git with history & reproducible instructions | ✅ | Public GitHub repo + [how-to-run.md](how-to-run.md) |
| 10 | Concise technical report summarizing system, strategy, metrics & conclusions | ✅ | Modular guide [README.md](README.md) + focused section documents |

### Maximum Requirements

| # | Requirement | State | Evidence & Where to Check |
|---|---|---|---|
| 1 | Comprehensive strategy combining functional, non-functional, usability, exploratory & regression | ✅ | [strategy.md](strategy.md) + [qualitative-audit.md](qualitative-audit.md) |
| 2 | Advanced test design techniques demonstrating coverage & redundancy reduction | ✅ | 7 techniques applied: EP, BVA, Decision Tables (`20 → 5` rules), State Transitions ([test-design.md](test-design.md), [state-transitions.md](state-transitions.md)) + Contract, Property, Mutation ([advanced-checks.md](advanced-checks.md)) |
| 3 | Risk-based prioritization with measurable impact | ✅ | [strategy.md](strategy.md) §2 (mapped to BA R1–R9; all 4 Critical defects were found before the first deployment) |
| 4 | Quantitative: automated metric collection, 6 visualizations & 6-cycle comparison | ✅ | `collect-test-metrics.mjs`, `make-testing-charts.py`, `C1`–`C6` ([metrics.md](metrics.md)) |
| 5 | Qualitative: exploratory charters with timelines, Nielsen 10, cognitive walkthroughs & evidence | ✅ | [qualitative-audit.md](qualitative-audit.md) (incl. live `ET-06` catching `DEF-035`–`DEF-039`, 61 adaptive screenshots, Lighthouse, live Gemini logs) |
| 6 | Automated UI, API, load & static checks with Page Object Model & fixtures | ✅ | `web/e2e/pages/*.page.ts`, `mock-api.ts`, `gateway-load.k6.js`, `check-containers.mjs` |
| 7 | CI/CD executing tests with logs, coverage, JUnit XML & trace artifacts | ✅ | [ci-artifacts.md](ci-artifacts.md) (green `#34`, red `#36`, `#21`, `#22`, read through the GitHub API) |
| 8 | Consolidated visual dashboard | ✅ | `fig1`–`fig6` in [metrics.md](metrics.md) |
| 9 | Tool & methodology comparisons with justified conclusions & roadmap | ✅ | 8 decision cards ([strategy.md](strategy.md) §3), StrykerJS trial ([advanced-checks.md](advanced-checks.md)), next steps ([limitations.md](limitations.md)) |

**Criterion 17 penalties audit:** Test design ✅ · Documentation ✅ · Functional logic ✅ · Tools & methodology ✅ · Analysis quality ✅ · Testing completeness ⚠️ (exclusions disclosed honestly in [limitations.md](limitations.md)) · Code quality ✅ · Evidence ✅.
**Application commitment 17:** **Met** for strategy, 42-case RTM & checklists, metrics/charts, 60-defect report, qualitative audit, live Postman/Newman & Azure K1/K4 verification; **pending** for NFR-6 (not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known) and for the final NFR-5 uptime window summary.
