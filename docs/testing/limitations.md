# Limitations, Open Items, References and AI Disclosure

This document answers what is intentionally excluded from testing, which earlier Cycle-5 gaps were closed in December 2026, and which items remain open before the final defense. It concludes with prioritized next steps, cited standards and tool documentation, and our AI-tool disclosure.

## 1. Closed Since Cycle 5 (19–31 December 2026)

Earlier drafts (Cycle 5, 16 Dec 2026) listed cloud deployment and five `ET-06` exploratory bugs as open. Those are now resolved:

- **Live Azure deployment & K1/K4 benchmark:** deployed on **19 Dec 2026** (`cd.yml` `#27`, `#32`, refused bad tag `#33`, smoke `10/10`); live 1,000-spectrum benchmark on **24 Dec 2026** passed **K1 (`4.3 min ≤ 20 min`)**, **K4 (`95.5 % ≥ 90 %`)**, and **NFR-1 (`233 ms` median at 1.0 vCPU)** ([docs/cloud/README.md](../cloud/README.md), [kpi-reading-2026-12-24.md](../cloud/evidence/kpi-reading-2026-12-24.md)).
- **`ET-06` live exploratory defects (`DEF-035`–`DEF-039`):** all five fixed with automated regression tests on 29 Dec 2026 (`8fb95e1`, `6c4ed47`), so no Critical or High defect is open.
- **AI assistant live dialogs & image input:** text/tool dialogs re-run on 25 Dec passed **`15/15`** (`dialogs-gemini.md`); ephemeral PNG/JPEG image input added and verified live **`2/2`** on 30 Dec (`dialog-image-gemini.md`).
- **Testing infrastructure (30–31 Dec):** tightened all 7 coverage gates, added `PACKAGES === workspaces` guard, JUnit XML & failure-coverage uploads, `playwright-report` + retried traces, `fast-check` & `Hypothesis` property tests, and full SQL-guard state-machine tests.

## 2. Current Scope Exclusions and Open Limitations

1. **Usability test (BA NFR-6 — not verified):** three first-time users took the light test on 26 December. Result: not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known; the problems UP-01 to UP-06 are kept in the table of that test and are not counted among the defects of the register ([findings](../ux/research/findings.md)). The test was held before the upload asked for the source and the reduction pipeline of the spectrum (2 January 2027), so its times do not include these two fields.
2. **NFR-5 monthly availability window (in progress):** the public Azure deployment is kept up continuously from 19 Dec through the final defense, with `uptime.yml` active (`#16`–`#18` green) and `scripts/uptime-report.mjs` unit-tested (`7/7`); the formal `≥ 99 %` measurement window runs from 9 January to the final defense, so no final availability percentage is claimed yet.
3. **Registry search and provenance (NFR-2, US-5.1, US-5.2):** the time of a search over 10,000 results (limit 2 s) was measured on a local stack ([registry-search-2027-01-01.json](evidence/registry-search-2027-01-01.json)), not on the smaller database server on Azure. The source and the reduction pipeline of a spectrum are what the uploader states; the platform cannot check them. Spectra uploaded before 2 January 2027 got their details where the origin of the file is recorded, recognised by its SHA-256 (migration `0013`); any other file says `not recorded`, and so does every result of it, also a new one, because the details of a stored file do not change.
4. **Stage-1 ADC 2025/2024 extraction & `Could` features (`US-1.2`, `US-2.4`, `US-3.1`–`US-3.3`):** deferred under the BA MoSCoW cut order; repository compliance (zero Kaggle files stored) is verified (`TC-003`). Raw 2,000-sample CSV export and PNG plot download (`US-2.3`) and forward-model fit overlay (`US-6.2`) are not implemented in the SPA.
5. **Scientific calibration caveat (H1 / K2a):** 5/5 molecular abundances pass `|Δmedian|/σ_NS ≤ 1.0`, while `temperature` scores `2.890` clean / `4.272` noisy on the pre-registered held-out split (`M3+Aux` ablation reaches `0.303`/`0.230`); disclosed in [docs/ml/README.md](../ml/README.md).
6. **`web/` dependency audit & Web Worker in jsdom:** `web/` reports 22 `npm audit` findings on 1 January 2027 (2 high and 1 moderate in the delivered packages: React Router 6 and Zod 3, whose fixes need a new major version; [result](../cicd/evidence/npm-audit-web-2027-01-01.txt); [docs/cicd/README.md](../cicd/README.md) Limitation #9) and is not gated on `npm audit`. In Vitest jsdom coverage, the 40-line `web/src/features/retrieval/check.worker.ts` stays at `0 %` (its validation core `spectrum-csv.ts` is `100 %` lines and the real worker runs in Chromium via Playwright).
7. **Browser & hardware coverage:** Playwright runs Chromium (Desktop Chrome + Pixel 7); Firefox, WebKit/Safari, physical foldable hardware, and native mobile keyboards are untested.
8. **AI assistant free-tier concurrent latency (`DEF-031`, Medium, open):** 12-user concurrent burst measured `p95 = 13.03 s > 10 s` under free-tier RPM limits (`loadtest-gemini.md`); Gemini-embedding RAG evaluation stopped on free-tier quota.
9. **Mutation testing tool choice:** `@stryker-mutator/core@10.3.0` was trialed (`139/199 = 69.85 %`) but not added to `services/package.json` because it brings 4 moderate `npm audit` findings that fail the CI; the assertion gaps it showed in `export-format`, `rate-limiter` and `spectrum-csv` are still open ([advanced-checks.md](advanced-checks.md)).
10. **SonarCloud gate:** `sonarcloud` job runs as a gate only after `SONAR_TOKEN` is configured by the repository owner.
11. **Results of different days:** the 1,133 checks of [metrics.md](metrics.md) are one run. The 477 stack results are not: twelve suites are from 1 and 2 January, on the code of the tag `predefense-freeze-2`, and the live Gemini dialogs from 25 and 30 December, before it. No pass rate is given for the sum.
12. **One unexplained failure:** in 1 of 20 runs of the integration suite on 31 December one of 147 tests failed after a restart of the broker. It did not come back and its output was not kept ([evidence](evidence/stack-run-2026-12-31.txt)).
13. **Cloud-only faults:** five defects of the first deployment (`DEF-041`–`DEF-044`, `DEF-060`) and one found by the KPI run of 24 December (`DEF-048`) passed every local check; for `DEF-042`, `DEF-043` and `DEF-060` only a deployment can show a return.

## 3. Prioritized Next Steps

1. Verify NFR-6 with one more first-time user who completes UC-1 alone within 3 min (same light test, changed interface; all attempts are then reported).
2. Collect the NFR-5 availability report from `uptime.yml` at the end of the 9 January – final defense window.
3. Upgrade the `web/` dependencies with open advisories to clear the 22 `npm audit` findings (new major versions of React Router, Zod, Vite, Vitest, jsdom and puppeteer-core) and enable `npm audit` in CI `web`.
4. Add nightly Firefox/WebKit Playwright runs and close the `export-format` / `rate-limiter` assertion gaps identified by our StrykerJS trial.

## 4. References and AI Tools

- **Standards & literature:** ISTQB CTFL Syllabus v4.0 (2023); Martin, R. C. (2008) *Clean Code* (FIRST); Nielsen, J. (1994) *10 Usability Heuristics*; Wharton et al. (1994) *The Cognitive Walkthrough Method*; W3C WCAG 2.1 AA (2018); W3C PROV-DM (2013); EHU/ESDC Diploma Project Knowledge Base (*Auto Tests* & *Testing* rubrics).
- **Opened official tool docs (for design decisions):** Node.js 22 LTS Test Runner (`node:test`, built-in JUnit reporter), Vitest 2.1 Coverage (`reportOnFailure`), Playwright (`devices`, `trace: 'retain-on-failure-and-retries'`), Cypress (`cy.viewport`), GitHub Actions (`upload-artifact` 90-day retention ceiling), StrykerJS (`tap-runner`, `command` runner), Python `unittest` (`TestLoader.discover`).
- **Use of AI tools:** Claude (Anthropic) and Antigravity (Google) assisted with test harnesses, scripts, diagrams, documentation, and read-only reviews. Numbers, run IDs and defect records come from executed commands, the git history or opened sources. The author reviews and approves every commit.
