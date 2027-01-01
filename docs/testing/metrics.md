# Quantitative Metrics Dashboard, Multi-Cycle Trends and Defect Impact

This document holds all quantitative testing metrics, the six generated charts (`fig1`–`fig6`), the six-cycle evolution table (`C1`–`C6`), and concrete defect case studies. Raw machine-generated sources live in [`evidence/metrics-summary.json`](evidence/metrics-summary.json), [`evidence/mutation-results.json`](evidence/mutation-results.json), [`evidence/load-test-results.json`](evidence/load-test-results.json), [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json), and [`test-cases.json`](test-cases.json).

## 1. Headline Quality Indicators (1 January 2027)

| Metric | Measured value | Gate or target | What it means |
|---|---:|---:|---|
| **Suites of one run** (`collect-test-metrics.mjs`) | **1,133 passed, 0 failed, 3 skipped** (12 suites, 343 s) | 0 failures | Linux, Node 22 and Python 3.12 as in the CI; the 3 skipped checks belong to the other device (phone or desktop) |
| **Recorded stack results** | **477 passed, 0 failed** (13 suites) | 0 failures | Need PostgreSQL, RabbitMQ, Docker or Gemini; 12 suites recorded on 1 and 2 January, the live Gemini dialogs on 25 and 30 December ([test-report.md](test-report.md) §1.2). Not added to a pass rate |
| **Code coverage** (7 gated suites) | **78.4 %–97 %**; Node 78.4 % unit, 87.8 % with integration; `web/src/` 95.9 %, its core 94.5 % | gates 75 %–94 % | Every gate for lines (Python: for the total) is 2–8 points below the measured value ([coverage.md](coverage.md)) |
| **Injected faults found** (`mutation-check.mjs`) | **23 of 24 (95.8 %)** | own target ≥ 85 % | The survivor does not change the behaviour. StrykerJS trial, all generated faults: 139 of 199 (69.85 %) ([advanced-checks.md](advanced-checks.md)) |
| **WCAG 2.1 AA, automated** | **68 checks, 0 violations** | 0 violations | 17 pages × 2 themes × 2 devices with `axe-core` |
| **Defects, C1–C6** | **64 recorded, 63 fixed (98.4 %), 1 open** | no open Critical or High | Open: `DEF-031`, Medium |
| **Defect density** | **1.82 per KLOC** of the application (35.2 KLOC), 1.58 with tooling (40.5 KLOC) | – | Non-empty lines, among them 1,010 lines with checksums of ABC files in migration `0013`; only for the trend inside this project |
| **Test code / production code** | **0.46** (18,440 / 40,458 lines) | – | Highest in `integrity` (0.85) and `inference` (0.83) |
| **Where defects were found** | before the CI 36 (56.3 %), in the CI 9 (14.1 %), on a live system 19 (29.7 %) | as early as possible | The first deployment to Azure added most of the live ones: they passed every local check |
| **Requirements traced** (30) | 19 PASS, 6 PARTIAL, 5 NOT EXECUTED | every `Must` traced | [test-cases.md](test-cases.md) |

## 2. Visual Metrics Dashboard (`scripts/make-testing-charts.py`)

![Measured Code Coverage by Subsystem vs Automated CI Quality Gates](figures/fig1_coverage_by_component.png)
*Figure 1 — Measured coverage of the 7 gated suites (78.4 %–97 %, Node 22 and Python 3.12) against the CI gates (red) and the 70 % minimum of the application.*

![Automated Checks by Test Layer and Test-to-Code Ratio](figures/fig2_test_pyramid_and_suites.png)
*Figure 2 — Left: the checks by layer, one run plus recorded stack results (846 unit/component/property, 179 integration, 116 contract, 202 E2E/accessibility/AI, 267 static/container/resilience; together 1,610). Right: Test/Prod LOC ratio across all 9 subsystems.*

![Multi-Cycle Growth and Mutation Testing Impact](figures/fig3_test_cycles_evolution.png)
*Figure 3 — Left: recorded checks from 329 (no CI) in C1 to 1,610 (14 CI jobs) in C6. Right: targeted mutation score before/after `DEF-033` (`87.5 % → 95.8 %` raw / `100.0 %` non-equivalent).*

![Real Defect Analytics: Subsystem, Severity and Discovery Phase](figures/fig4_defect_distribution.png)
*Figure 4 — 64 defects (`DEF-001`–`DEF-064`): (a) by subsystem, (b) by severity (4 Critical, 25 High, 24 Medium, 11 Low), (c) by the phase in which they were found.*

![Load and Performance Curves: Express Gateway and FastAPI Surrogate](figures/fig5_load_performance_curves.png)
*Figure 5 — Express gateway scaling (`509.5 req/s` at 40 VUs, `p95 91.3 ms`) and 52-bin `SurrogateBackend` (`OMP_NUM_THREADS=1`) staying `≤ 1,000 ms` at 1–2 VUs (`344 ms` / `673 ms` p95) before hitting the 4-VU single-worker queue ceiling (`1,342 ms` p95).*

![Requirements Traceability Verification Status](figures/fig6_rtm_coverage.png)
*Figure 6 — Verification status across 30 tracked requirements (`19 PASS`, `6 PARTIAL`, `5 NOT EXECUTED`).*

## 3. Multi-Cycle Comparison (`C1` – `C6`)

| Cycle | Dates | Milestone | CI Jobs | Passing Checks | Found / Fixed | Coverage Highlights | Key Takeaway |
|---|---|---|---:|---:|---:|---|---|
| **C1** | 27–30 Nov | Front end, adaptive UI, API documentation | 0 | `329` | `11 / 11` | Not yet gated | Early reviews caught Critical privacy leaks (`DEF-001`, `DEF-002`). |
| **C2** | 4 Dec | Async RabbitMQ, Outbox/Inbox, Observability | 0 | `387` | `5 / 5` | Not yet gated | Async messaging bugs (`DEF-012`–`DEF-015`) justified fault-injection tests. |
| **C3** | 5–8 Dec | Back end, containers, first CI | 6 | `685` | `4 / 4` | Node `72.6 %` (`87.6 %` int), Inf `90 %` | First CI runs (`#2`, `#3`) immediately blocked lint/hadolint regressions. |
| **C4** | 11–14 Dec | ML, cryptography, cloud and CI/CD | 13 | `1,076` | `7 / 7` | Node `72.5 %` (`86.9 %` int), ML `92 %`, Int `97 %`, Inf `92 %` | Windows-with-space testing caught fail-open verifier (`DEF-021`); review caught CI secret leak (`DEF-023`). |
| **C5** | 15–16 Dec | AI assistant, testing criteria | 14 | `1,323` *(of 1,326)* | `12 / 6` | Node `71.8 %`, Web `93.8 %`, Asst `91 %` | Live Gemini exposed hidden thinking cut-offs (`DEF-029`) & `DEF-031`; live `ET-06` found 5 UI/runtime defects (`DEF-035`–`DEF-039`) missed by mocks. |
| **C6** | 16 Dec – 1 Jan | Analytics, Azure, preparation for the pre-defence | 14 | `1,610` | `25 / 30` *(1 open)* | Node `78.4 %` (`87.8 %` int), Web `95.9 %` (`94.5 %` core), Inf `93 %`, Asst `91 %`, ML `92 %`, Int `97 %` | The first deployment and the KPI run found faults that no local check had shown (`DEF-041`–`DEF-044`, `DEF-047`, `DEF-048`, `DEF-060`); K1 (4.3 min) and K4 (95.5 %) were met on 24 December; the CVE scan, JUnit reports and closer gates were added, and the review of 31 December corrected the gates and this register; 25 unit tests followed on 1 January, and after the last corrections of the code the tag `predefense-freeze-2` was measured. |

*Passing Checks* adds results of one run and recorded stack results, so it shows the size of the test base, not a pass rate. *Node* is the line coverage of the unit tests on Node 22; the value first published for C5 (74.1 %) had been measured on Node 24.

## 4. Defect-Discovery Case Studies

1. **Cross-user privacy (`DEF-001`, `DEF-002`, `DEF-028`):** Exploratory sign-out switching and code review caught stale TanStack Query cache and leaked `provenance.agentUserId` in public results and assistant tools; locked with permanent E2E and unit assertions.
2. **Fail-open verifier on paths with spaces (`DEF-021`):** Running `integrity/verify/verify.mjs` inside `DIPLOMA PROJECT` silently exited `0` without checking signatures; fixed and guarded in `test_review_fixes.py`.
3. **CI password leak (`DEF-023`):** Testing `deploy.sh` with `GITHUB_ACTIONS=true` proved `::add-mask::` leaked into `deploy.log`; guarded by `infra/scripts/test-scripts.sh` (`99` checks).
4. **Mutation testing beating 100 % coverage (`DEF-033`):** `rate-limiter.ts` had `100 %` line/branch coverage yet missed `Math.ceil → Math.floor` (`M15`) until a fractional-second test was added.
5. **Live exploration beating mocks (`DEF-029`, `DEF-035`–`DEF-039`):** All offline unit and mocked Playwright tests passed while live Gemini exposed thinking-token truncation and live Docker Compose `ET-06` exposed the `LocalEmbedder` restart crash (`DEF-035`) plus four UI alignment bugs.
6. **What only the real cloud showed (`DEF-048`):** the gateway asked the services to close each connection, and the Azure ingress then cut large responses. Every local test passed. The 1,000-spectrum run of 24 December found it; three tests now check the kept-alive connection.
7. **A gate set on the wrong version (`DEF-058`):** the 75 % gate came from Node 24 (79.0 %), while the same code gives 75.1 % on Node 22, the version of the CI: five lines above the gate. The gate, the documents and the CI now use one version. The gate was first lowered to 73 %, then 25 tests were written for rules that no unit test had checked, and it is 75 % again with a margin of 3.5 points ([coverage.md](coverage.md) §4).
