# Test Execution Report & Defect Register (Cycle 5 — 16 December 2026)

This structured test execution report satisfies Criterion 17 Minimum #7 (*environment details, executed suites, identified
defects, retesting results, and references to supporting artifacts*) and summarizes automated CI/local evidence for
Criterion 16.

---

## 1. Test Environment

| Property | Local Execution Environment (16 Dec 2026) | Continuous Integration Environment (GitHub Actions) |
|---|---|---|
| **Operating System** | Windows 11 (`win32 10.0.26300`) | Ubuntu 24.04 (`ubuntu-24.04`, hosted runners) |
| **Hardware** | AMD Ryzen 7 7840HS (16 logical cores), 15.3 GiB RAM | Standard GitHub-hosted 4-vCPU / 16 GiB Linux runners |
| **Node.js / npm** | Node `v24.20.0` / npm `12.2.1` | Node `22` (`NODE_VERSION: "22"`, `actions/setup-node`) |
| **Python Venvs** | Python `3.12` (`inference`, `assistant`, `ml`), Python `3.13` (`integrity`) | Python `3.12` (`PYTHON_VERSION: "3.12"`, `actions/setup-python`) |
| **Browser Engine** | Playwright Chromium (`chromium-1248`, Desktop Chrome + Pixel 7 mobile) | Playwright Chromium (`npx playwright install --with-deps chromium`, added in S7 — passed green from CI run `#12` on `c941f13`) |
| **Backing Services** | Local Express + FastAPI + in-memory/mocked doubles; Docker Compose stack verified separately | Ephemeral PostgreSQL 16, RabbitMQ 3.13.7, Redis 8.2.12 service containers |
| **Workspace Path Test** | Executed under path with space (`DIPLOMA PROJECT`) to verify cross-OS safety | Standard POSIX runner path (`/home/runner/work/...`) |

---

## 2. Suite-by-Suite Execution Summary

### 2.1 Fresh Local Execution (`node scripts/collect-test-metrics.mjs --write`)

All 12 offline-runnable suites executed cleanly on **16 December 2026** in **263.1 s** with **0 failures** (`920 passed, 0 failed, 9 skipped`,
`100.0 %` pass rate of executed checks). Exact raw log: [`evidence/test-run-2026-12-16.md`](evidence/test-run-2026-12-16.md)
and [`evidence/metrics-summary.json`](evidence/metrics-summary.json).

| # | Suite | Layer | Tool | Passed | Failed | Skipped | Coverage / Gate | Status |
|---:|---|---|---|---:|---:|---:|---|---|
| 1 | Node services (`services/`) | Unit & Property | `node:test` + V8 LCOV | `111` | `0` | `1` *(Win)* | **`74.1 %` L / `88.9 %` B / `76.4 %` F** (gate `≥ 70 %`) | ✅ PASS |
| 2 | Inference service (`services/inference/`) | Unit & Property | `unittest` + `coverage.py` | `94` | `0` | `0` | **`93 %`** stmt+branch (gate `≥ 80 %`) | ✅ PASS |
| 3 | AI assistant (`services/assistant/`) | Unit & API | `unittest` + `coverage.py` | `140` | `0` | `0` | **`91 %`** stmt (gate `≥ 80 %`) | ✅ PASS |
| 4 | ML pipeline (`ml/` + exporter + sync) | Unit & Integration | `unittest` + `coverage.py` | `17` | `0` | `0` | **`92 %`** stmt+branch (gate `≥ 80 %`) | ✅ PASS |
| 5 | Cryptography component (`integrity/` Python) | Unit & Security | `pytest` + `coverage.py` | `199` | `0` | `6` *(Win)* | **`96 %`** Win / **`97 %`** Linux CI (gate `≥ 90 %`) | ✅ PASS |
| 6 | Cryptography verifier (`integrity/verify/`) | Contract & Security | `node:test` | `5` | `0` | `0` | Cross-language golden vectors | ✅ PASS |
| 7 | Web frontend (`web/src/`) | Component | Vitest + Testing Library + `@vitest/coverage-v8` | `103` | `0` | `0` | **`93.8 %` L / `85.9 %` B / `83.7 %` F** all `web/src/` (`90.6 %` core; gate `≥ 70 %`) | ✅ PASS |
| 8 | Web E2E, Adaptive & WCAG 2.1 AA (`web/e2e/`) | E2E & Accessibility | Playwright + `axe-core` | `106` | `0` | `2` *(desktop touch)* | 64/64 `axe-core` checks (`0` violations) | ✅ PASS |
| 9 | Managed PostgreSQL setup (`db/cloud/`) | Unit | `node:test` | `5` | `0` | `0` | — | ✅ PASS |
| 10 | KPI K1/K4 benchmark harness (`scripts/`) | Unit | `node:test` | `6` | `0` | `0` | — | ✅ PASS |
| 11 | Container & Compose security + digests | Static & Config | `check-containers.mjs` + `pin-digests.mjs` | `132` | `0` | `0` | `131` rules + `21/21` `@sha256` pins | ✅ PASS |
| 12 | Registry JSON export schema | Contract | `check-export-schema.mjs` | `2` | `0` | `0` | `2/2` valid vs published schema | ✅ PASS |
| | **Local Subtotal (12 suites)** | | | **`920`** | **`0`** | **`9`** | | **✅ 100 % PASS** |

*Skipped-test accounting (9 total):* `1` in `services-node-unit` (`python3` binary check in `messages.test.ts`), `6` in
`integrity-python` (POSIX `chmod`/`fork`/non-elevated Windows symlink tests — all `205/205` execute and pass on Linux CI),
and `2` in `web-playwright` (coarse-pointer touch-only checks intentionally skipped on desktop Chrome project and executed
on Pixel 7 project).

### 2.2 CI / Docker / Live-Stack Reference Suites (Verified in GitHub Actions or Recorded Evidence)

| Suite | Layer | Tool | Passed | Failed | Recorded Evidence |
|---|---|---|---:|---:|---|
| Node services real PG/MQ/Redis integration | Integration | `node:test` + V8 LCOV | `16` | `0` | `86.9 %` lines (`docs/backend/evidence/coverage-node-unit-and-integration.txt`, CI `integration`) |
| PostgreSQL roles, constraints & triggers | Integration | `db/scripts/verify.sh` | `39` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| Full-stack gateway end-to-end flow | E2E | `scripts/e2e.sh` | `28` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| HTTP OpenAPI 3.0 contract test | Contract | `docs/api/tools/contract-test.mjs` | `103` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| AsyncAPI 3.0 & message JSON schemas | Contract | `docs/api/tools/asyncapi-validate.mjs` | `1` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| Fault-injection & DLQ resilience | Resilience | `scripts/resilience.mjs` | `11` | `0` | `docs/backend/evidence/resilience.txt` |
| Azure deployment scripts (fake `az`) | Integration | `infra/scripts/test-scripts.sh` | `79` | `0` | CI `infra` (green on `73b0276`) |
| Non-superuser PostgreSQL cloud setup | Integration | `db/cloud/test-cloud-setup.sh` | `15` | `0` | CI `db-cloud` (green on `73b0276`) |
| Web nginx config template (real nginx) | Config | `web/scripts/test-nginx-template.sh` | `15` | `0` | CI `containers` (green on `73b0276`) |
| Docker build, size, memory & stop metrics | Runtime | `scripts/container-metrics.mjs` | `69` | `0` | `docs/containerization/evidence/container-metrics-2026-12-05.md` |
| AI assistant scripted dialogs (fake LLM) | E2E / AI | `services/assistant/scripts/dialogs.py` | `15` | `0` | `docs/ai-assistant/evidence/dialogs-fake.md`, CI `assistant` |
| AI assistant live Gemini API dialogs | E2E / AI (Live) | `services/assistant/scripts/dialogs.py` | `12` | `3` | `docs/ai-assistant/evidence/dialogs-gemini-2026-12-15.md` (D02, D09×2 + D05 disclosed as `DEF-031`) |
| **CI / Stack Reference Subtotal (12 suites)** | | | **`403`** | **`3`** | |
| **Combined All Automated Checks (24 suites)** | | | **`1,323`** | **`3`** | **`1,323 / 1,326` executed (`99.77 %` pass rate)** |

### 2.3 Specialized Verification Runs (15–16 December 2026)

| Check | Script | Result | Evidence |
|---|---|---|---|
| **Mutation Testing** | `node scripts/mutation-check.mjs --write` | **23 / 24 killed (`95.8 %` raw, `100.0 %` of 23 non-equivalent mutants)** in `3.0 s` (`3,036 ms`, up from `21/24 = 87.5 %` before fixing `M15` & `M23`) | [`evidence/mutation-results.md`](evidence/mutation-results.md) |
| **Platform Load & Rate-Limit Stress** | `node scripts/load-test-platform.mjs --write` | Gateway `509.5 req/s` at 40 VUs (p95 `91.3 ms`, `0 %` err); rate-limit flood exact `30×200 + 30×429` with `10/10` client isolation; `StubBackend` `648.4 req/s`; 52-bin `SurrogateBackend` (20 reqs/stage) `322.1 ms` p50 / `343.5 ms` p95 (1 VU) & `648.0 ms` p50 / `672.6 ms` p95 (2 VUs, both `≤ 1,000 ms` NFR-1) → `1,306.5 ms` p50 / `1,341.8 ms` p95 (4 VUs single-worker queue boundary) | [`evidence/load-test-results.md`](evidence/load-test-results.md) |
| **Postman / Newman Live API Suite** | `npx newman run docs/testing/tools/exo-retrieval.postman_collection.json -e ...` | **11 / 11 requests, 11 / 11 test scripts, 21 / 21 `pm.test(...)` assertions passed, `0` failed** in `1,785 ms` against live Docker Compose `http://localhost:8080` (avg `79 ms`, min `5 ms`, max `375 ms` Argon2id login) | [`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt) |
| **AI Assistant Retrieval Gates** | `eval_retrieval.py --check --write` | Hybrid Recall@5 `0.632 ≥ 0.60`, MRR `0.458 ≥ 0.40`, off-topic rejection `0.95 ≥ 0.90` on 76-doc corpus (`578` pp); corpus snapshot & prompt docs in sync | `docs/ai-assistant/evidence/retrieval-eval-local.md` |

---

## 3. Real Defect Register (`DEF-001` – `DEF-039`)

Every defect below was genuinely discovered during Cycles 1–5 and traced to `decisions log.md`, repository commit
history (`97fd68c`..`S7`), or the live time-boxed exploratory session **`ET-06`** (`16 Dec 2026 17:02–17:37 UTC+4`). Machine-readable source: [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json).

**Totals:** `39` defects (`4` Critical, `14` High, `14` Medium, `7` Low) · **`38` Fixed & Retested (`97.4 %`)** · **`1` Open** (`DEF-031` Medium — live free-tier concurrent latency; **`0` Critical, `0` High open**). *(As of the initial Cycle 5 snapshot on 16 Dec 2026, `33` were closed and `6` open; `DEF-035`–`DEF-039` from `ET-06` and the grouped-citation part of `DEF-031` were fixed and verified with regression tests on 25–29 Dec 2026.)*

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
| **DEF-022** | C4 | `integrity` | **High** | Unit/Local | Initial PKCS#8 private key encryption used only 2,048 PBKDF2 iterations (0.30 ms) | `f87ae33` | Fixed & Retested (OpenSSH `bcrypt_pbkdf`, 481.9 ms / ~482 ms) |
| **DEF-023** | C4 | `infra` | **Critical** | Code Review | DB password could leak into CI `deploy-log` artifact when `GITHUB_ACTIONS=true` | `59722fa` | Fixed & Retested (`infra/scripts/test-scripts.sh` 79/79) |
| **DEF-024** | C4 | `ml` | **High** | Unit/Local | K1/K4 exporter wrote noiseless spectra & non-deterministic gzip mtimes | `15a213b` | Fixed & Retested (`test_export_heldout_csv.py` 5/5) |
| **DEF-025** | C4 | `web` | Medium | Code Review | nginx template test broke when repo path contained spaces | `2385c92` | Fixed & Retested (`test-nginx-template.sh` 15/15) |
| **DEF-026** | C4 | `containers` | **High** | Cross-OS/Windows | `docker compose build` failed for `inference` (omitted `artifact_store.py` in allow-list `.dockerignore`) | `545a38c` | Fixed & Retested (`check-containers.mjs` COPY check, 131/131) |
| **DEF-027** | C4 | `infra` | Medium | Cross-OS/Windows | `MSYS_NO_PATHCONV=1` passed POSIX `/c/...` paths to Windows `az` CLI | `59722fa` | Fixed & Retested (`infra/scripts/test-scripts.sh` `azpath`) |
| **DEF-028** | C5 | `assistant` | **High** | Code Review | Assistant did not strip `agentUserId`, purged sessions only on startup, and `DELETE /profile` reset daily quota | `97235b1` | Fixed & Retested (`services/assistant/tests/` 140/140) |
| **DEF-029** | C5 | `assistant` | **High** | Live API/Runtime | Gemini 3 hidden thinking tokens consumed 305/320 budget, leaving only 7/15 live checks met as most answers stopped mid-sentence | `97235b1` | Fixed & Retested (`dialogs-gemini.md`: 0 cut-offs) |
| **DEF-030** | C5 | `assistant` | Medium | CI Pipeline | First S6 CI push failed `containers` (2 nginx `proxy_host`) & `node` Prettier on assistant JSON | `73b0276` | Fixed & Retested (CI green on `73b0276`) |
| **DEF-031** | C5 | `assistant` | Medium | Live API/Runtime | Live fallback `gemini-3.1-flash-lite` inverted OOD inequality in D05 (`8.68 < 11.65`), missed `model-card.md` in D02, grouped `[S1, S2]` regex missed D09, and concurrent p95 was `13.03 s > 10 s` | `83b8007` *(partial)* + R2 | **Known Limitation / Open** (grouped citations fixed in backend `83b8007` and frontend `rich-text.tsx`; tool parameter names fixed and 25 Dec re-run passed `15/15` with no errors found in D02/D05; remains open solely for free-tier concurrent p95 `13.03 s > 10 s`) |
| **DEF-032** | C5 | `integrity` | Low | Cross-OS/Windows | `test_symlink_leaving_the_root_is_not_followed` crashed with `WinError 1314` on non-elevated Windows | `c941f13` | Fixed & Retested (skips cleanly on `OSError`, runs on Linux CI) |
| **DEF-033** | C5 | `services-node` | Low | Unit/Local | Mutation testing caught two missing assertions: fractional `Retry-After` `Math.ceil` (`M15`) & JSON `modelSha256` (`M23`) | `c941f13` | Fixed & Retested (`mutation-check.mjs` `87.5 % → 95.8 %` / `100 %` non-equiv) |
| **DEF-034** | C5 | `web` | Medium | Unit/Local | `/assistant` lacked Playwright E2E + `axe-core` WCAG checks and Playwright did not run in CI `web` job | `c941f13` | Fixed & Retested (`assistant.spec.ts`, `axe` checks, `ci.yml` `web` job green in run `#12`) |
| **DEF-035** | C5 | `assistant` | **High** | Live API/Runtime | Live `/assistant` SSE stream failed on restart (`The answer could not be completed.`, `api.py:298`): `KnowledgeBase.load_corpus` unchanged fast-path skipped `LocalEmbedder.fit()`, raising `RuntimeError('the embedder is not fitted')` | pre-defense R2 (29 Dec) | **Fixed & Retested** (`retrieval.py` fits `LocalEmbedder` on unchanged restart; `orchestrator.py` catches mid-stream `LlmError`; 2 regression tests in `services/assistant/tests/test_api.py`) |
| **DEF-036** | C5 | `web` | Low | Live API/Runtime | `/sign-in` and `/register` screens exceeded desktop browser viewport height and required vertical scroll (`ET-06` `17:02`) | pre-defense R2 (29 Dec) | **Fixed & Retested** (`auth-layout.tsx`, `register.tsx` absolute-fill decorative SVG & tighter spacing; regressions in `sign-in.test.tsx` & `e2e/adaptive.spec.ts`) |
| **DEF-037** | C5 | `web` | Low | Live API/Runtime | Native `<Select>` arrows sat flush against right border (`field.tsx`); `/registry` lacked column sorting & filter-preserving Back navigation (`ET-06` `17:17`) | pre-defense R2 (29 Dec) | **Fixed & Retested** (inset chevron in `field.tsx`; URL-synced filters, sortable columns & filter-preserving Back in `registry.tsx`/`result-detail.tsx`; desktop sidebar kept fixed per UX spec §4; regressions in `results-and-registry.test.tsx`) |
| **DEF-038** | C5 | `web` | Low | Live API/Runtime | `/assistant` Send button dropped below `<textarea>` baseline (`assistant.tsx` `items-end` aligned to char counter; `ET-06` `17:22`) | pre-defense R2 (29 Dec) | **Fixed & Retested** (`assistant.tsx` textarea + Send/Stop in dedicated `items-end` row above counter; regression in `assistant.test.tsx`) |
| **DEF-039** | C5 | `web` | Low | Live API/Runtime | `/assistant` Add document dialog rendered native browser file button inside styled `<Input>` & used free-text licence field (`upload-dialog.tsx`; `ET-06` `17:29`) | pre-defense R2 (29 Dec) | **Fixed & Retested** (`upload-dialog.tsx` accessible hidden file input + styled picker & controlled open-licence `<Select>`; regression in `assistant.test.tsx`) |

---

## 4. Exit Criteria & Release Readiness Assessment

- **Automated Testing (Criterion 16):** **READY.** All 12 offline suites (`920` checks in the 16 Dec Cycle 5 snapshot; expanded further with `analytics` and pre-defense R2 regression tests) pass with `0` failures; all
  7 coverage-gated modules surpass their thresholds (`74.1 %`–`97.0 %` in Cycle 5; `78.8 %` Node unit and `94.8 %` all `web/src/` as of 29 Dec 2026); mutation score reached `95.8 %` raw (`100.0 %`
  non-equivalent); `@vitest/coverage-v8` (`coverage-web`, gate `≥ 70 %` across all `web/src/`) and Playwright E2E + `axe-core` WCAG 2.1 AA passed green in `.github/workflows/ci.yml` from run `#12` (`c941f13`, 16 Dec 2026).
- **Qualitative / Quantitative Testing (Criterion 17):** **COMPLETE WITH 0 OPEN CRITICAL/HIGH DEFECTS.** All 30 requirements are
  traced; live Postman/Newman passed `11/11` requests (`21/21` assertions); 5 retrospective charters (`ET-01`–`ET-05`), **1 live 35-min exploratory session (`ET-06`)**, Nielsen's 10 heuristics, and 3 cognitive walkthroughs are complete. All five `ET-06` defects (`DEF-035` High + `DEF-036`–`DEF-039` Low) were fixed and locked with regression tests on 29 December 2026, bringing closure to **38 / 39 (`97.4 %`)** with only `DEF-031` (Medium, free-tier Gemini concurrent latency `p95 = 13.03 s > 10 s`) remaining open as a disclosed limitation.
- **Follow-up items (status as of 29 Dec 2026):**
  1. ✅ `DEF-035` (High: live `/assistant` restart `LocalEmbedder` error) and `DEF-036`–`DEF-039` (Low UI defects) fixed with regression tests on 29 December 2026.
  2. ✅ Live Azure deployment (`cd.yml` `#27`, `#32`, `#33`, 19 Dec 2026), `uptime.yml` (NFR-5 monitoring active), and live 1,000-spectrum K1/K4 benchmark (`4.3 min ≤ 20 min`, K4 `95.5 %`, 24 Dec 2026) completed — see [docs/cloud](../cloud/README.md).
  3. 🟡 External volunteer timed usability session (BA NFR-6: ≥ 3 volunteers, UC-1 ≤ 3 min) remains pending (planned before pre-defense).

---

## 5. Supporting Artifacts Index

- Strategy, rubric mapping, design techniques & dashboard: [`docs/testing/README.md`](README.md)
- RTM, 42 structured test cases & 4 checklists: [`docs/testing/test-cases.md`](test-cases.md) · [`test-cases.json`](test-cases.json)
- Qualitative exploratory, heuristic & cognitive walkthrough audit: [`docs/testing/qualitative-audit.md`](qualitative-audit.md)
- Machine-generated fresh test run: [`evidence/metrics-summary.json`](evidence/metrics-summary.json) · [`evidence/test-run-2026-12-16.md`](evidence/test-run-2026-12-16.md)
- Mutation testing evidence: [`evidence/mutation-results.json`](evidence/mutation-results.json) · [`evidence/mutation-results.md`](evidence/mutation-results.md)
- Load & rate-limit stress evidence: [`evidence/load-test-results.json`](evidence/load-test-results.json) · [`evidence/load-test-results.md`](evidence/load-test-results.md)
- Historical test cycles & defect dataset: [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json)
- Charts (6 PNGs): [`figures/`](figures/)
- External tools & live Newman run: [`tools/exo-retrieval.postman_collection.json`](tools/exo-retrieval.postman_collection.json) · [`tools/exo-retrieval.postman_environment.json`](tools/exo-retrieval.postman_environment.json) · [`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt) · [`tests/load/gateway-load.k6.js`](../../tests/load/gateway-load.k6.js)
