# Test Execution Report & Defect Register (Cycle 6 — 1 January 2027)

This structured execution report satisfies Criterion 17 Minimum #7 (*environment details, executed suites, identified defects, retesting results, and artifact references*) and summarizes automated evidence for Criterion 16. Environment details live in [tools-and-environments.md](tools-and-environments.md), visualisations in [metrics.md](metrics.md), and CI artifact rules in [ci-artifacts.md](ci-artifacts.md).

---

## 1. Suite-by-Suite Execution Summary

### 1.1 One Run of the Offline Suites (`node scripts/collect-test-metrics.mjs --write`)

Run on **1 January 2027** on Linux (Ubuntu 24.04, 2 cores) with the versions of the CI, Node 22.24 and Python 3.12, on the code of the tag `predefense-freeze-2` (`bfe9343`): **1,133 passed, 0 failed, 3 skipped** in 343 s (dates of the runs are in UTC). Raw output: [`evidence/test-run-2027-01-01.md`](evidence/test-run-2027-01-01.md), [`evidence/metrics-summary.json`](evidence/metrics-summary.json). Earlier runs: [31 December](evidence/test-run-2026-12-31.md) on the same system; on the author's Windows computer with Node 24: [30 December](evidence/test-run-2026-12-30.md), [16 December](evidence/test-run-2026-12-16.md).

| # | Suite | Layer | Tool | Passed | Failed | Skipped | Coverage / gate |
|---:|---|---|---|---:|---:|---:|---|
| 1 | Node services (`services/`) | Unit & Property | `node:test` + `fast-check` + V8 LCOV | 162 | 0 | 0 | 78.4 % L / 90.4 % B / 84.1 % F (gate 75 / 84 / 78) |
| 2 | Inference service | Unit & Property | `unittest` + `Hypothesis` + `coverage.py` | 94 | 0 | 0 | 93 % statements + branches (gate 88) |
| 3 | AI assistant | Unit & API | `unittest` + `coverage.py` | 162 | 0 | 0 | 91 % statements (gate 86) |
| 4 | ML pipeline (`ml/`, exporter, sync check) | Unit & Integration | `unittest` + `coverage.py` | 20 | 0 | 0 | 92 % statements + branches (gate 88) |
| 5 | Cryptography (`integrity/`, Python) | Unit & Security | `pytest` + `coverage.py` | 205 | 0 | 0 | 97 % statements + branches (gate 94) |
| 6 | Cryptography verifier (Node) | Contract & Security | `node:test` | 5 | 0 | 0 | shared golden vectors |
| 7 | Web interface (`web/src/`) | Component | Vitest + Testing Library | 139 | 0 | 0 | 95.9 % L / 86.2 % B / 84.6 % F, core 94.5 % L (gate 88 / 80 / 80) |
| 8 | Web E2E, adaptive UI, WCAG | E2E & Accessibility | Playwright + `axe-core` | 131 | 0 | 3 | 68 of the checks are `axe-core`, 0 violations |
| 9 | Managed PostgreSQL set-up | Unit | `node:test` | 5 | 0 | 0 | – |
| 10 | Measurement and CI helper scripts | Unit | `node:test` + `unittest` | 59 | 0 | 0 | – |
| 11 | Container rules and digests | Static & Config | `check-containers.mjs`, `pin-digests.mjs` | 149 | 0 | 0 | 148 rules, 24 pinned images as one check |
| 12 | JSON export schema | Contract | `check-export-schema.mjs` | 2 | 0 | 0 | – |
| | **Total** | | | **1,133** | **0** | **3** | |

The 3 skipped checks are two touch checks on the desktop and one desktop-size check on the phone; each runs on the other device. On Windows 7 more are skipped (`python3`, POSIX rights, `fork`, symbolic links). The web coverage is the value on a path without a space, as on the CI runner; from a folder whose path has a space, V8 cannot map one worker file and reports slightly less (95.6 %, core 93.7 %).

### 1.2 Suites That Need a Running System

These results were recorded on the day shown; they are not part of the run above. The first ten suites ran on 1 January on native processes without Docker ([transcript](evidence/stack-run-2027-01-01.txt)); the CI runs them on every push, except the fault injection. The CVE scan and the container measurements ran on 2 January (local time) with Docker on the author's computer, on the same commit.

| Suite | Layer | Tool | Passed | Failed | Recorded | Evidence |
|---|---|---|---:|---:|---|---|
| Node integration (PostgreSQL, RabbitMQ, Redis) | Integration | `node:test` | 19 | 0 | 1 Jan | 87.8 % lines with the unit tests (gate 84); CI `integration` |
| Database roles, constraints, triggers | Integration | `db/scripts/verify.sh` | 44 | 0 | 1 Jan | CI `integration` |
| End-to-end flow through the gateway | E2E | `scripts/e2e.sh` | 37 | 0 | 1 Jan | CI `integration` |
| OpenAPI contract | Contract | `contract-test.mjs` | 108 | 0 | 1 Jan | CI `integration` |
| AsyncAPI and message schemas | Contract | `asyncapi-validate.mjs` | 1 | 0 | 1 Jan | CI `integration` |
| Fault injection and dead letters | Resilience | `scripts/resilience.mjs` | 11 | 0 | 1 Jan | on demand only |
| Azure deployment scripts (fake `az`) | Integration | `infra/scripts/test-scripts.sh` | 99 | 0 | 1 Jan | CI `infra` |
| Database set-up without superuser | Integration | `db/cloud/test-cloud-setup.sh` | 17 | 0 | 1 Jan | CI `db-cloud` |
| nginx template (real nginx) | Config | `test-nginx-template.sh` | 17 | 0 | 1 Jan | CI `containers` |
| Assistant dialogs, scripted model | E2E / AI | `dialogs.py` | 17 | 0 | 1 Jan | CI `assistant` |
| CVE scan of 11 images | Static & Config | `scripts/scan-images.sh` (Trivy 0.77.0) | 11 | 0 | 2 Jan | [scan](../containerization/evidence/trivy-scan-2027-01-02.md); CI `images` |
| Docker build, size, memory, stop | Runtime | `scripts/container-metrics.mjs` | 79 | 0 | 2 Jan | [metrics](../containerization/evidence/container-metrics-2027-01-02.md), 11 images |
| Assistant dialogs, live Gemini | E2E / AI (live) | `dialogs.py` | 17 | 0 | 25 and 30 Dec | `dialogs-gemini.md` (15), `dialog-image-gemini.md` (2) |
| **Total (13 suites)** | | | **477** | **0** | | |

### 1.3 Specialized On-Demand Verification Runs

| Check | Script | Result | Evidence |
|---|---|---|---|
| **Coverage Scaling Proof** | `node scripts/prove-coverage-scaling.mjs --write` | An untested file lowers Node from 78.48 % to 72.96 %, inference from 92.72 % to 85.96 % and the web core from 94.48 % to 86.00 %; all three gates fail | [`evidence/coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt) |
| **Mutation Testing** | `node scripts/mutation-check.mjs --write` | **`23 / 24` killed (`95.8 %` raw, `100.0 %` non-equivalent)** in `2.4 s` (`2,354 ms`; 1 January 2027, code of `bfe9343`; the pattern of `M19` follows the CSV rule changed on 2 January); StrykerJS 10.3.0 trial `139 / 199` (`69.85 %`, not adopted because of 4 `npm audit` findings) | [`evidence/mutation-results.md`](evidence/mutation-results.md), [`evidence/stryker-trial-2026-12-31.txt`](evidence/stryker-trial-2026-12-31.txt), [advanced-checks.md](advanced-checks.md) |
| **Platform Load & Stress** | `node scripts/load-test-platform.mjs --write` | Gateway `509.5 req/s` (40 VUs, `p95 91.3 ms`); rate-limit exact `30×200 + 30×429`; 52-bin Surrogate `322.1 ms` p50 (1 VU) / `672.6 ms` p95 (2 VUs) → `1,341.8 ms` p95 (4 VUs) | [`evidence/load-test-results.md`](evidence/load-test-results.md) |
| **Postman / Newman Live** | `npx newman run docs/testing/tools/exo-retrieval.postman_collection.json` | **`11 / 11` requests, `21 / 21` assertions passed, `0` failed** in `1,785 ms` against Docker Compose | [`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt) |
| **Live Azure K1 / K4 / NFR-1** | `scripts/measure-kpi.mjs` (24 Dec 2026) | **K1 `4.3 min ≤ 20 min`**, **K4 `95.5 % ≥ 90 %`**, **NFR-1 `233 ms` median** (`1.0 vCPU`) | [`docs/cloud/evidence/kpi-reading-2026-12-24.md`](../cloud/evidence/kpi-reading-2026-12-24.md) |

---

## 2. Defect Register (`DEF-001` – `DEF-064`)

Every defect comes from the project's decision logs, the git history, a CI/CD run or the live session **`ET-06`** (16 December). Counted is a fault in the product, its tests or its tooling that needed a change of code or configuration; a generated file that was not rebuilt before a push (`ci` #17, #24) and a limit of the Azure subscription (region refused) are not counted. Numbers follow the order of registration. Machine-readable source with root causes: [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json).

**Totals:** 64 defects (4 Critical, 25 High, 24 Medium, 11 Low), 63 fixed (98.4 %), 1 open (`DEF-031`, Medium).

| ID | Cycle | Subsystem | Severity | Discovery Phase | Summary | Fix Commit | Status & Regression Test |
|---|---|---|---|---|---|---|---|
| **DEF-001** | C1 | `web` | **Critical** | Code Review | TanStack Query cache persisted after sign-out, leaking prior user's name & private results on shared tab | `fde30cb` | Fixed & Retested (`e2e/registry.spec.ts`) |
| **DEF-002** | C1 | `services-node` | **Critical** | Code Review | Public result endpoint exposed `provenance.agentUserId` | `5acc4b5` | Fixed & Retested (`registry.service.test.ts`) |
| **DEF-003** | C1 | `services-node` | **High** | Code Review | Retrying after failed job re-uploaded CSV and returned HTTP 409 | `5acc4b5` | Fixed & Retested (`e2e/retrieval.spec.ts`, `retrieval.service.test.ts`) |
| **DEF-004** | C1 | `services-node` | **High** | Code Review | `POST /exports` returned 403 naming private result IDs (existence enumeration) | `5acc4b5` | Fixed & Retested (`registry.service.test.ts` 404 parity) |
| **DEF-005** | C1 | `web` | Medium | Live API/Runtime | Mobile Result page CLS `0.165` when spectrum title replaced UUID | `fde30cb` | Fixed & Retested (`lighthouse/summary.md`, CLS `0.0`) |
| **DEF-006** | C1 | `docs-api` | **High** | Code Review | Published Redoc HTML sent telemetry to `otel.cloud.redocly.com` | `2d1a17d` | Fixed & Retested (`docs/api/tools/build-html.mjs`) |
| **DEF-007** | C1 | `docs-api` | Medium | Code Review | OpenAPI contract test failed `1/103` (`getBatch`) on fresh DB | `06671bc` | Fixed & Retested (`contract-test.mjs` 103/103) |
| **DEF-008** | C1 | `web` | Medium | Unit/Local | Registry overflowed to 214 px on 200 px watch viewport | `06671bc` | Fixed & Retested (`adaptive-audit.mjs` NO ISSUES) |
| **DEF-009** | C1 | `services-node` | **High** | Code Review | SMTP password-reset call lacked timeouts (could hang up to 10 min) | `d8b0900` | Fixed & Retested (`identity.service.test.ts` → 503) |
| **DEF-010** | C1 | `web` | Medium | Code Review | Tailwind merge left `min-h-touch` on desktop mouse buttons & foldable CSS precedence | `d1642e1` | Fixed & Retested (`e2e/adaptive.spec.ts`) |
| **DEF-011** | C1 | `services-node` | Medium | Code Review | Failed password-reset email kept unused token in DB, blocking retry 60 s | `5acc4b5` | Fixed & Retested (`identity.service.test.ts`) |
| **DEF-012** | C2 | `services-node` | **High** | Code Review | RabbitMQ channel drop during ack/nack threw unhandled rejection | `b2239e6` | Fixed & Retested (`common/src/messaging.test.ts`) |
| **DEF-013** | C2 | `services-node` | **High** | Code Review | Schema-invalid inference event dead-lettered silently, leaving job stuck `running` | `b2239e6` | Fixed & Retested (`handlers.test.ts` + `resilience.mjs`) |
| **DEF-014** | C2 | `services-node` | Medium | Code Review | Late `ResultStored` on re-queued failed job was ignored | `b2239e6` | Fixed & Retested (`handlers.test.ts`) |
| **DEF-015** | C2 | `inference` | Medium | Code Review | Python schema validator used `$` anchor (matched `\n`) and omitted `NaN` check | `b2239e6` | Fixed & Retested (`services/inference/test_messages.py`) |
| **DEF-016** | C2 | `services-node` | **High** | Unit/Local | 18 `npm audit` vulnerabilities in `services/` + 4 in `db/` | `f8d46bb` | Fixed & Retested (CI `node`: 0 findings) |
| **DEF-017** | C3 | `services-node` | Medium | CI Pipeline | CI run `#2` failed ESLint in `node` and hadolint in `containers` | `1394502` | Fixed & Retested (CI run `#4` & `#8` green) |
| **DEF-018** | C3 | `containers` | Low | CI Pipeline | CI run `#3` failed hadolint `DL3006` on digest-pinned `ARG` base image | `86e2a14` | Fixed & Retested (CI `containers` green) |
| **DEF-019** | C3 | `containers` | **High** | Cross-OS/Windows | RabbitMQ prod container failed reading Docker secret & exited uncleanly | `d8a16d9` | Fixed & Retested (`container-metrics-2026-12-05.md` 69/69) |
| **DEF-020** | C3 | `services-node` | Medium | Cross-OS/Windows | `services/scripts/coverage.mjs` mismatched Windows backslash LCOV paths | `1394502` | Fixed & Retested (Windows + Linux CI) |
| **DEF-021** | C4 | `integrity` | **Critical** | Cross-OS/Windows | Node verifier `verify.mjs` silently exited `0` from paths with spaces (`DIPLOMA PROJECT`) | `f87ae33` | Fixed & Retested (`integrity/tests/test_review_fixes.py`) |
| **DEF-022** | C4 | `integrity` | **High** | Unit/Local | Initial PKCS#8 private key encryption used only 2,048 PBKDF2 iterations (0.30 ms) | `f87ae33` | Fixed & Retested (OpenSSH `bcrypt_pbkdf`, 481.9 ms) |
| **DEF-023** | C4 | `infra` | **Critical** | Code Review | DB password could leak into CI `deploy-log` artifact when `GITHUB_ACTIONS=true` | `59722fa` | Fixed & Retested (`infra/scripts/test-scripts.sh`) |
| **DEF-024** | C4 | `ml` | **High** | Unit/Local | K1/K4 exporter wrote noiseless spectra & non-deterministic gzip mtimes | `15a213b` | Fixed & Retested (`test_export_heldout_csv.py` 5/5) |
| **DEF-025** | C4 | `web` | Medium | Code Review | nginx template test broke when repo path contained spaces | `2385c92` | Fixed & Retested (`test-nginx-template.sh`) |
| **DEF-026** | C4 | `containers` | **High** | Cross-OS/Windows | `docker compose build` failed for `inference` (omitted `artifact_store.py` in allow-list `.dockerignore`) | `545a38c` | Fixed & Retested (`check-containers.mjs` COPY check) |
| **DEF-027** | C4 | `infra` | Medium | Cross-OS/Windows | `MSYS_NO_PATHCONV=1` passed POSIX `/c/...` paths to Windows `az` CLI | `59722fa` | Fixed & Retested (`infra/scripts/test-scripts.sh` `azpath`) |
| **DEF-028** | C5 | `assistant` | **High** | Code Review | Assistant did not strip `agentUserId`, purged sessions only on startup, and `DELETE /profile` reset daily quota | `97235b1` | Fixed & Retested (`services/assistant/tests/`) |
| **DEF-029** | C5 | `assistant` | **High** | Live API/Runtime | Gemini 3 hidden thinking tokens consumed 305/320 budget, leaving only 7/15 live checks met | `97235b1` | Fixed & Retested (`dialogs-gemini.md`: 0 cut-offs) |
| **DEF-030** | C5 | `assistant` | Medium | CI Pipeline | First S6 CI push failed `containers` (2 nginx `proxy_host`) & `node` Prettier on assistant JSON | `73b0276` | Fixed & Retested (CI green on `73b0276`) |
| **DEF-031** | C5 | `assistant` | Medium | Live API/Runtime | Fallback `gemini-3.1-flash-lite` inverted OOD inequality (D05), missed `model-card.md` (D02), grouped `[S1, S2]` missed D09, and concurrent p95 was `13.03 s > 10 s` | `83b8007` + `8fb95e1` *(partial)* | **Known Limitation / Open** (citations & tool labels fixed, 25 Dec re-run `15/15`; remains open solely for free-tier concurrent p95 `13.03 s > 10 s`) |
| **DEF-032** | C5 | `integrity` | Low | Cross-OS/Windows | `test_symlink_leaving_the_root_is_not_followed` crashed with `WinError 1314` on non-elevated Windows | `1fb2ef1` | Fixed & Retested (skips cleanly on `OSError`, runs on Linux CI) |
| **DEF-033** | C5 | `services-node` | Low | Unit/Local | Mutation testing caught two missing assertions: fractional `Retry-After` `Math.ceil` (`M15`) & JSON `modelSha256` (`M23`) | `1fb2ef1` | Fixed & Retested (`mutation-check.mjs` `87.5 % → 95.8 %` / `100 %` non-equiv) |
| **DEF-034** | C5 | `web` | Medium | Unit/Local | `/assistant` lacked Playwright E2E + `axe-core` WCAG checks and Playwright did not run in CI `web` job | `01489ee` | Fixed & Retested (`assistant.spec.ts`, `axe` checks, CI `web` green from `#12`) |
| **DEF-035** | C5 | `assistant` | **High** | Live API/Runtime | Live `/assistant` SSE stream failed on restart (`api.py:298`): unchanged Qdrant fast-path skipped `LocalEmbedder.fit()` | `6c4ed47` | Fixed & Retested (`retrieval.py`, `orchestrator.py`, 2 regressions in `test_api.py`) |
| **DEF-036** | C5 | `web` | Low | Live API/Runtime | `/sign-in` and `/register` exceeded desktop browser viewport height (`ET-06` `17:02`) | `8fb95e1` | Fixed & Retested (`auth-layout.tsx`, `register.tsx`, `sign-in.test.tsx`, `adaptive.spec.ts`) |
| **DEF-037** | C5 | `web` | Low | Live API/Runtime | Flush native `<Select>` arrows; `/registry` lacked column sorting & filter-preserving Back (`ET-06` `17:17`) | `8fb95e1` | Fixed & Retested (`field.tsx`, `registry.tsx`, `result-detail.tsx`, `results-and-registry.test.tsx`) |
| **DEF-038** | C5 | `web` | Low | Live API/Runtime | `/assistant` Send button dropped below `<textarea>` baseline (`ET-06` `17:22`) | `8fb95e1` | Fixed & Retested (`assistant.tsx`, `assistant.test.tsx`) |
| **DEF-039** | C5 | `web` | Low | Live API/Runtime | `/assistant` Add document dialog rendered native file button inside `<Input>` & free-text licence (`ET-06` `17:29`) | `8fb95e1` | Fixed & Retested (`upload-dialog.tsx`, `assistant.test.tsx`) |
| **DEF-040** | C6 | `services-node` | Medium | Live API/Runtime | A stopped analytics service left browsers on a dead SSE stream, and open streams delayed its shutdown | `22d905f` | Fixed; check: services/gateway/src/app.test.ts (abrupt upstream SSE crash), services/analytics/src/analytics.test.ts, web/src/features/analytics/analytics.test.tsx |
| **DEF-041** | C6 | `infra` | **High** | Live API/Runtime | First migration on Azure failed: no right on schema public | `59767a5` | Fixed; check: db/cloud/test-cloud-setup.sh (imitates the ownership) |
| **DEF-042** | C6 | `infra` | **High** | Live API/Runtime | Azure refused the two TCP apps (RabbitMQ, Redis): ContainerAppInvalidSchema | `2c978e7` | Fixed; check: none offline (Bicep compiles both forms); every deployment by cd checks it |
| **DEF-043** | C6 | `infra` | **High** | Live API/Runtime | Services could not reach RabbitMQ and Redis on Azure | `49c7fac` | Fixed; check: none offline; the health check and smoke test of cd check it |
| **DEF-044** | C6 | `web` | **High** | Live API/Runtime | Every /api request through the public address got HTTP 426 | `a9c1aff` | Fixed; check: web/scripts/test-nginx-template.sh (HTTP version check) |
| **DEF-045** | C6 | `web` | Medium | CI Pipeline | Playwright tests timed out on the slower CI runner | `e57291f` | Fixed; check: web/playwright.config.ts (2 retries and 10 s in CI) |
| **DEF-046** | C6 | `infra` | Medium | Cross-OS/Windows | Deployment and measurement scripts failed in Git Bash on Windows | `cdac2b9` | Fixed; check: infra/scripts/test-scripts.sh (CR LF case) |
| **DEF-047** | C6 | `inference` | **High** | Live API/Runtime | Median model call of 7.0 s on Azure at 0.25 vCPU; the KPI run ran into its time limit | `72d22ad` | Fixed; check: scripts/bench-inference-threads.py (measurement); check-containers.mjs does not check it |
| **DEF-048** | C6 | `services-node` | **High** | Live API/Runtime | Large responses were cut on Azure: blank public API page of the registry, K4 export blocked | `5ac585e` | Fixed; check: services/gateway/src/app.test.ts (kept-alive connection, 3 tests) |
| **DEF-049** | C6 | `assistant` | Low | Cross-OS/Windows | The live dialog script lost its transcript on a Windows console | `a78952a` | Fixed; check: services/assistant/tests/test_scripts.py |
| **DEF-050** | C6 | `assistant` | Medium | Live API/Runtime | Tool results reached the model without parameter names, and long result lists were cut after two items | `83b8007` | Fixed; check: services/assistant/tests/test_units.py (the double is compared with the published schemas) |
| **DEF-051** | C6 | `infra` | Low | Live API/Runtime | The query for task times of the usability test failed on Azure | `893243d` | Fixed; check: scripts/ux-times.test.mjs |
| **DEF-052** | C6 | `containers` | **High** | Unit/Local | The first CVE scan failed: images had fixable HIGH and CRITICAL findings | `d419809` | Fixed; check: scripts/scan-images.sh in CI job images |
| **DEF-053** | C6 | `assistant` | **High** | Unit/Local | The assistant did not become healthy on an empty volume at 0.5 vCPU (over 80 s) | `d419809` | Fixed; check: none automatic; measured 19.45 s after the fix |
| **DEF-054** | C6 | `services-node` | Medium | CI Pipeline | The dependency audit failed on a new advisory for minimatch (GHSA-p9q2-3w37-w9wr) | `9dabe41` | Fixed; check: npm audit in CI job node |
| **DEF-055** | C6 | `assistant` | **High** | Code Review | The name of an uploaded image was written into the trusted part of the prompt (found before the commit) | `b36b2f3` | Fixed; check: services/assistant/tests (hostile image file names never enter the prompt) |
| **DEF-056** | C6 | `web` | Low | CI Pipeline | Four files of web/ were not formatted, so the later steps of the job did not run | `c1e95d8` | Fixed; check: Prettier check in CI job web |
| **DEF-057** | C6 | `tooling` | Medium | CI Pipeline | The JUnit runner refused a second start directory on Python 3.12.3 and reported success for a run without tests | 31 Dec review | Fixed; check: scripts/test_unittest_junit.py |
| **DEF-058** | C6 | `tooling` | Medium | Code Review | The Node coverage gate (75 %) was set from a Node 24 measurement (79.0 %); on Node 22, which the CI runs, the value was 75.1 % | 31 Dec review | Fixed; check: services/scripts/coverage.mjs prints the version and a note when it is not 22 |
| **DEF-059** | C6 | `tooling` | Low | Code Review | The coverage scaling proof gave 93.21 % for the inference service instead of 92.72 % | 31 Dec review | Fixed; check: scripts/prove-coverage-scaling.mjs reads the totals of coverage.py |
| **DEF-060** | C6 | `infra` | **High** | Live API/Runtime | The first deployment could not sign in to Azure | `00ff97c` | Fixed; check: none offline; the login step of every cd run checks it |
| **DEF-061** | C6 | `web` | **High** | Live API/Runtime | With the page translation of the browser on, the whole interface was replaced by an error after the upload of a spectrum | `33d761c` | Fixed & Retested (`web/e2e/translation.spec.ts`) |
| **DEF-062** | C6 | `services-node` | Medium | Code Review | The OOD threshold stored with a shared result could be changed by the database role of the registry | `9320ed0` | Fixed & Retested (`db/scripts/verify.sh`) |
| **DEF-063** | C6 | `tooling` | Medium | CI Pipeline | The dependency audit of `db/` failed on a new advisory for `glob`, a dependency of `node-pg-migrate` | `9320ed0` | Fixed & Retested (`npm audit` in CI job `node`) |
| **DEF-064** | C6 | `web` | Medium | CI Pipeline | In Chromium 153 the new tries for a lost page file made no request, so the page stayed lost | `c326a3d` | Fixed & Retested (`lazy-page.test.tsx`, `e2e/retrieval.spec.ts`) |

---

## 3. Exit Criteria & Release Readiness Verdict

- **Automated testing (Criterion 16): ready.** All suites pass, the seven gated suites are above their gates (78.4 %–97 % against 75 %–94 %), and the CI keeps JUnit, coverage, the Playwright report and traces for 90 days on green and red runs. `ci` #36 of 30 December was red because of `DEF-057`; the fix is part of the review of 31 December. On 1 January the CI was red because of `DEF-063` (a new advisory) and `DEF-064` (the browser of the CI); both were fixed, and `ci` #42 on the tagged commit `bfe9343` is green.
- **Qualitative and quantitative testing (Criterion 17): complete with listed gaps.** 30 requirements are traced (19 PASS, 6 PARTIAL, 5 NOT EXECUTED); no Critical or High defect is open. Still open: NFR-6 (light usability test of 26 December: not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known, [findings](../ux/research/findings.md)), the availability result of NFR-5 (from 9 January) and `DEF-031`. All limits: [limitations.md](limitations.md).
