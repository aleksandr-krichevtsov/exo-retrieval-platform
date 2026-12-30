# Quantitative Metrics Dashboard, Multi-Cycle Trends and Defect Impact

This document is the single authoritative home for all quantitative testing metrics, all six generated visualisations (`fig1`–`fig6`), the six-cycle evolution table (`C1`–`C6`), and concrete defect case studies. Raw machine-generated sources live in [`evidence/metrics-summary.json`](evidence/metrics-summary.json), [`evidence/mutation-results.json`](evidence/mutation-results.json), [`evidence/load-test-results.json`](evidence/load-test-results.json), [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json), and [`test-cases.json`](test-cases.json).

## 1. Headline Quality Indicators (Cycle 6 — 30 December 2026)

| Metric | Measured Value | Gate / Benchmark | Interpretation |
|---|---:|---:|---|
| **Local fresh offline suites** | **`1,027` passed, `0` failed, `10` skipped** (12 suites, `229.1 s`) | `0` failures | `100.0 %` pass rate on Windows; all `7` Windows-only skips run on Linux CI, `3` viewport-specific Playwright skips run on the paired device |
| **Combined automated checks** | **`1,472` passed / `1,472` executed (`100.0 %`)** across 25 suites | Growing trend | `4.5×` growth from Cycle 1 (`329`) to Cycle 6 (`1,472`: `1,027` local + `445` CI/stack reference) |
| **Code coverage (7 gated suites)** | **`79.0 %` – `97.0 %`** (`web/` all `web/src/` **`95.4 %`**, core `93.5 %`) | Tightened gates `75 %`–`94 %` | Every subsystem clears its tightened gate (`4–7 pp` below measured floor; [coverage.md](coverage.md)) |
| **Mutation kill score** | **`95.8 %` (`23/24`) / `100.0 %` non-equivalent** (`mutation-check.mjs`) | `≥ 85 %` | Up from `87.5 %` after `DEF-033`; isolated StrykerJS 10.3.0 trial scored `69.85 %` (`139/199`, [advanced-checks.md](advanced-checks.md)) |
| **WCAG 2.1 AA automated checks** | **`68 / 68` checks (`0` violations)** | `0` violations | `17` pages (incl. `/assistant` & `/analytics`) × `2` themes × `2` viewports via `@axe-core/playwright` |
| **Real defects (`C1`–`C6`)** | **`39` total · `38` Fixed (`97.4 %`) · `1` Open (`DEF-031` Medium)** | `0` open Critical / High | **`0` Critical, `0` High open**; all 5 `ET-06` defects (`DEF-035`–`DEF-039`) closed with regressions on 29 Dec |
| **Defect density & test ratio** | **`1.18` / KLOC** app (`33.1 KLOC`) · **`1.03` / KLOC** repo (`37.9 KLOC`) | `1–5` / KLOC benchmark | Test-to-prod LOC ratio averages **`0.44`** (`16,817 / 37,913`), peaking at `0.85` (`integrity`) and `0.83` (`inference`) |
| **Defect leakage** | **`71.8 %` (`28/39`) pre-CI** · `3` CI (`7.7 %`) · `8` Live (`20.5 %`) | Minimize late leakage | Code Review (`16`), Unit/Local (`6`), Cross-OS (`6`) caught most bugs; live exploration `ET-06` caught `5` (`12.8 %`) missed by mocks |
| **RTM coverage (30 reqs)** | **`17` PASS · `7` PARTIAL · `6` NOT EXECUTED** | Trace all `Must` | Live Azure K1 (`4.3 min`) & K4 (`95.5 %`) promoted `US-2.2` & `NFR-4` to PASS ([test-cases.md](test-cases.md)) |

## 2. Visual Metrics Dashboard (`scripts/make-testing-charts.py`)

![Measured Code Coverage by Subsystem vs Automated CI Quality Gates](figures/fig1_coverage_by_component.png)
*Figure 1 — Measured coverage across all 7 gated subsystems (`79.0 %`–`97.0 %`, `web/` core `93.5 %`) vs tightened CI gates (red markers) and the `70 %` diploma minimum.*

![Automated Checks by Test Layer and Test-to-Code Ratio](figures/fig2_test_pyramid_and_suites.png)
*Figure 2 — Left: distribution of `1,472` passing checks across 5 layers (`754` unit/component/property, `171` integration, `111` contract, `179` E2E/a11y/AI, `257` static/container/resilience). Right: Test/Prod LOC ratio across all 9 subsystems.*

![Multi-Cycle Growth and Mutation Testing Impact](figures/fig3_test_cycles_evolution.png)
*Figure 3 — Left: growth from `329` checks (`0` CI jobs) in C1 to `1,472` checks (`14` CI jobs) in C6. Right: targeted mutation score before/after `DEF-033` (`87.5 % → 95.8 %` raw / `100.0 %` non-equivalent).*

![Real Defect Analytics: Subsystem, Severity and Discovery Phase](figures/fig4_defect_distribution.png)
*Figure 4 — `39` real defects (`DEF-001`–`DEF-039`): (a) by subsystem, (b) severity (`4` Critical, `14` High, `14` Medium, `7` Low), (c) discovery phase showing `71.8 %` pre-CI capture and `20.5 %` live runtime discovery.*

![Load and Performance Curves: Express Gateway and FastAPI Surrogate](figures/fig5_load_performance_curves.png)
*Figure 5 — Express gateway scaling (`509.5 req/s` at 40 VUs, `p95 91.3 ms`) and 52-bin `SurrogateBackend` (`OMP_NUM_THREADS=1`) staying `≤ 1,000 ms` at 1–2 VUs (`344 ms` / `673 ms` p95) before hitting the 4-VU single-worker queue ceiling (`1,342 ms` p95).*

![Requirements Traceability Verification Status](figures/fig6_rtm_coverage.png)
*Figure 6 — Verification status across 30 tracked requirements (`17 PASS`, `7 PARTIAL`, `6 NOT EXECUTED`).*

## 3. Multi-Cycle Comparison (`C1` – `C6`)

| Cycle | Dates | Milestone | CI Jobs | Passing Checks | Found / Fixed | Coverage Highlights | Key Takeaway |
|---|---|---|---:|---:|---:|---|---|
| **C1** | 27–30 Nov | Stage 3: Frontend, Adaptive UI, API Docs | 0 | `329` | `11 / 11` | Not yet gated | Early reviews caught Critical privacy leaks (`DEF-001`, `DEF-002`). |
| **C2** | 4 Dec | Async RabbitMQ, Outbox/Inbox, Observability | 0 | `387` | `5 / 5` | Not yet gated | Async messaging bugs (`DEF-012`–`DEF-015`) justified fault-injection tests. |
| **C3** | 5–8 Dec | S1 Back-end + S2 Containerization + CI | 6 | `685` | `4 / 4` | Node `72.6 %` (`87.6 %` int), Inf `90 %` | First CI runs (`#2`, `#3`) immediately blocked lint/hadolint regressions. |
| **C4** | 11–14 Dec | S3 ML + S4 Cryptography + S5 Cloud/CI-CD | 13 | `1,076` | `7 / 7` | ML `92 %`, Int `97 %`, Inf `92 %` | Windows-with-space testing caught fail-open verifier (`DEF-021`); review caught CI secret leak (`DEF-023`). |
| **C5** | 15–16 Dec | S6 AI Assistant + S7 Testing Consolidation | 14 | `1,323` *(of 1,326)* | `12 / 6` | Node `74.1 %`, Web `93.8 %`, Asst `91 %` | Live Gemini exposed hidden thinking cut-offs (`DEF-029`) & `DEF-031`; live `ET-06` found 5 UI/runtime defects (`DEF-035`–`DEF-039`) missed by mocks. |
| **C6** | 16–30 Dec | Analytics + Azure Deploy + Pre-Defense R1–R5 | **14** | **`1,472`** *(of 1,472)* | `0 / 5` *(1 open)* | Node **`79.0 %`** (`86.9 %` int), Web **`95.4 %`** (`93.5 %` core), Inf `93 %`, Asst `91 %`, ML `92 %`, Int `97 %` CI | Azure live (19 Dec) & K1/K4 met (24 Dec); all 5 `ET-06` defects fixed (`6c4ed47`, `8fb95e1`); Trivy `11/11` & image chat added; `fast-check`/`Hypothesis` + tightened gates + CI JUnit/trace artifacts. |

## 4. Defect-Discovery Case Studies

1. **Cross-user privacy (`DEF-001`, `DEF-002`, `DEF-028`):** Exploratory sign-out switching and code review caught stale TanStack Query cache and leaked `provenance.agentUserId` in public results and assistant tools; locked with permanent E2E and unit assertions.
2. **Fail-open verifier on paths with spaces (`DEF-021`):** Running `integrity/verify/verify.mjs` inside `DIPLOMA PROJECT` silently exited `0` without checking signatures; fixed and guarded in `test_review_fixes.py`.
3. **CI password leak (`DEF-023`):** Testing `deploy.sh` with `GITHUB_ACTIONS=true` proved `::add-mask::` leaked into `deploy.log`; guarded by `infra/scripts/test-scripts.sh` (`99` checks).
4. **Mutation testing beating 100 % coverage (`DEF-033`):** `rate-limiter.ts` had `100 %` line/branch coverage yet missed `Math.ceil → Math.floor` (`M15`) until a fractional-second test was added.
5. **Live exploration beating mocks (`DEF-029`, `DEF-035`–`DEF-039`):** All offline unit and mocked Playwright tests passed while live Gemini exposed thinking-token truncation and live Docker Compose `ET-06` exposed the `LocalEmbedder` restart crash (`DEF-035`) plus four UI alignment bugs.
