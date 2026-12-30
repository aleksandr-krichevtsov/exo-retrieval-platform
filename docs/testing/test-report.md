# Test Execution Report & Defect Register (Cycle 6 — 30 December 2026)

This structured execution report satisfies Criterion 17 Minimum #7 (*environment details, executed suites, identified defects, retesting results, and artifact references*) and summarizes automated evidence for Criterion 16. Environment details live in [tools-and-environments.md](tools-and-environments.md), visualisations in [metrics.md](metrics.md), and CI artifact rules in [ci-artifacts.md](ci-artifacts.md).

---

## 1. Suite-by-Suite Execution Summary

### 1.1 Fresh Local Execution (`node scripts/collect-test-metrics.mjs --write`)

All 12 offline-runnable suites executed cleanly on **30 December 2026** (Windows 11, Ryzen 7 7840HS, Node `v24.20.0`, path with space `DIPLOMA PROJECT`) in **`229.1 s`** with **`0` failures** (**`1,027` passed, `0` failed, `10` skipped**, `100.0 %` pass rate). Raw outputs: [`evidence/test-run-2026-12-30.md`](evidence/test-run-2026-12-30.md) and [`evidence/metrics-summary.json`](evidence/metrics-summary.json). *(Historical Cycle 5 run kept at [`evidence/test-run-2026-12-16.md`](evidence/test-run-2026-12-16.md).)*

| # | Suite | Layer | Tool | Passed | Failed | Skipped | Coverage / Tightened Gate | Status |
|---:|---|---|---|---:|---:|---:|---|---|
| 1 | Node services (`services/`) | Unit & Property | `node:test` + `fast-check` + V8 LCOV | `129` | `0` | `1` *(Win)* | **`79.0 %` L / `88.1 %` B / `78.4 %` F** (gate `≥ 75 %` L) | ✅ PASS |
| 2 | Inference service (`services/inference/`) | Unit & Property | `unittest` + `Hypothesis` + `coverage.py` | `94` | `0` | `0` | **`93 %`** stmt+branch (gate `≥ 88 %`) | ✅ PASS |
| 3 | AI assistant (`services/assistant/`) | Unit & API | `unittest` + `coverage.py` | `161` | `0` | `0` | **`91 %`** stmt (gate `≥ 86 %`) | ✅ PASS |
| 4 | ML pipeline (`ml/` + exporter + sync) | Unit & Integration | `unittest` + `coverage.py` | `20` | `0` | `0` | **`92 %`** stmt+branch (gate `≥ 88 %`) | ✅ PASS |
| 5 | Cryptography (`integrity/` Python) | Unit & Security | `pytest` + `coverage.py` | `199` | `0` | `6` *(Win)* | **`96 %`** Win / **`97 %`** Linux CI (gate `≥ 94 %`) | ✅ PASS |
| 6 | Cryptography verifier (`integrity/verify/`) | Contract & Security | `node:test` | `5` | `0` | `0` | Cross-language RFC 8032 / DSSE golden vectors | ✅ PASS |
| 7 | Web frontend (`web/src/`) | Component | Vitest + Testing Library + `@vitest/coverage-v8` | `121` | `0` | `0` | **`95.4 %` L / `85.8 %` B / `85.2 %` F** all `web/src/` (`93.5 %` core; gate `≥ 88 %`) | ✅ PASS |
| 8 | Web E2E, Adaptive & WCAG (`web/e2e/`) | E2E & Accessibility | Playwright + `@axe-core/playwright` | `117` | `0` | `3` *(viewport)* | `68/68` `axe-core` checks (`0` violations) | ✅ PASS |
| 9 | Managed PostgreSQL setup (`db/cloud/`) | Unit | `node:test` | `5` | `0` | `0` | — | ✅ PASS |
| 10 | KPI, uptime, coverage-sync & JUnit harnesses | Unit | `node:test` + `unittest` | `25` | `0` | `0` | `measure-kpi`, `uptime-report`, `coverage.test`, `test_unittest_junit` | ✅ PASS |
| 11 | Container & Compose security + digests | Static & Config | `check-containers.mjs` + `pin-digests.mjs` | `149` | `0` | `0` | `148` rules + `24/24` `@sha256` pins | ✅ PASS |
| 12 | Registry JSON export schema | Contract | `check-export-schema.mjs` | `2` | `0` | `0` | `2/2` valid vs published schema | ✅ PASS |
| | **Local Subtotal (12 suites)** | | | **`1,027`** | **`0`** | **`10`** | | **✅ 100 % PASS** |

*Skipped-test accounting (`10` total):* `1` in `services-node-unit` (`python3` binary check in `messages.test.ts`), `6` in `integrity-python` (POSIX `chmod`/`fork`/non-elevated Windows symlink privilege — all `205/205` pass on Linux CI), and `3` in `web-playwright` (`2` touch-only checks skipped on desktop Chrome + `1` desktop viewport-fit check skipped on Pixel 7).

### 1.2 CI / Docker / Live-Stack Reference Suites (Verified in GitHub Actions or Recorded Evidence)

| Suite | Layer | Tool | Passed | Failed | Recorded Evidence |
|---|---|---|---:|---:|---|
| Node services real PG/MQ/Redis integration | Integration | `node:test` + V8 LCOV | `16` | `0` | `86.9 %` lines (gate `≥ 84 %`; CI `integration`) |
| PostgreSQL roles, constraints & triggers | Integration | `db/scripts/verify.sh` | `39` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| Full-stack gateway end-to-end flow | E2E | `scripts/e2e.sh` | `28` | `0` | CI `integration` + live 19-container Docker Compose (R3) |
| HTTP OpenAPI 3.0 contract test | Contract | `docs/api/tools/contract-test.mjs` | `103` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| AsyncAPI 3.0 & message JSON schemas | Contract | `docs/api/tools/asyncapi-validate.mjs` | `1` | `0` | `docs/backend/evidence/check-all-summary.txt`, CI `integration` |
| Fault-injection & DLQ resilience | Resilience | `scripts/resilience.mjs` | `11` | `0` | `docs/backend/evidence/resilience.txt` |
| Azure deployment scripts (fake `az`) | Integration | `infra/scripts/test-scripts.sh` | `99` | `0` | CI `infra` (green run `#34` on `9dabe41`) |
| Non-superuser PostgreSQL cloud setup | Integration | `db/cloud/test-cloud-setup.sh` | `17` | `0` | CI `db-cloud` (green run `#34`) |
| Web nginx config template (real nginx) | Config | `web/scripts/test-nginx-template.sh` | `17` | `0` | CI `containers` (green run `#34`) |
| Container image CVE scan (11 images) | Static & Config | `scripts/scan-images.sh` (Trivy `0.77.0`) | `11` | `0` | `docs/containerization/evidence/trivy-scan-2026-12-30.md`, CI `images` |
| Docker build, size, memory & stop metrics | Runtime | `scripts/container-metrics.mjs` | `69` | `0` | `docs/containerization/evidence/container-metrics-2026-12-05.md` |
| AI assistant scripted dialogs (fake LLM) | E2E / AI | `services/assistant/scripts/dialogs.py` | `17` | `0` | `docs/ai-assistant/evidence/dialogs-fake.md`, CI `assistant` |
| AI assistant live Gemini dialogs (text + images) | E2E / AI (Live) | `services/assistant/scripts/dialogs.py` | `17` | `0` | `dialogs-gemini.md` (`15/15`, 25 Dec) + `dialog-image-gemini.md` (`2/2`, 30 Dec) |
| **CI / Stack Reference Subtotal (13 suites)** | | | **`445`** | **`0`** | |
| **Combined All Automated Checks (25 suites)** | | | **`1,472`** | **`0`** | **`1,472 / 1,472` executed (`100.0 %` pass rate)** |

### 1.3 Specialized On-Demand Verification Runs

| Check | Script | Result | Evidence |
|---|---|---|---|
| **Coverage Scaling Proof** | `node scripts/prove-coverage-scaling.mjs --write` | Node `79.05 % → 73.09 %` (`< 75 %` FAIL, exact denominator); Python `93.21 % → 85.96 %` (`< 88 %` FAIL, `0.0000 pp` err) | [`evidence/coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt) |
| **Mutation Testing** | `node scripts/mutation-check.mjs --write` | **`23 / 24` killed (`95.8 %` raw, `100.0 %` non-equivalent)** in `3.3 s` (`3,288 ms`); StrykerJS 10.3.0 trial `139 / 199` (`69.85 %`, not adopted due to 4 `npm audit` vulns) | [`evidence/mutation-results.md`](evidence/mutation-results.md), [advanced-checks.md](advanced-checks.md) |
| **Platform Load & Stress** | `node scripts/load-test-platform.mjs --write` | Gateway `509.5 req/s` (40 VUs, `p95 91.3 ms`); rate-limit exact `30×200 + 30×429`; 52-bin Surrogate `322.1 ms` p50 (1 VU) / `672.6 ms` p95 (2 VUs) → `1,341.8 ms` p95 (4 VUs) | [`evidence/load-test-results.md`](evidence/load-test-results.md) |
| **Postman / Newman Live** | `npx newman run docs/testing/tools/exo-retrieval.postman_collection.json` | **`11 / 11` requests, `21 / 21` assertions passed, `0` failed** in `1,785 ms` against Docker Compose | [`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt) |
| **Live Azure K1 / K4 / NFR-1** | `scripts/measure-kpi.mjs` (24 Dec 2026) | **K1 `4.3 min ≤ 20 min`**, **K4 `95.5 % ≥ 90 %`**, **NFR-1 `233 ms` median** (`1.0 vCPU`) | [`docs/cloud/evidence/kpi-reading-2026-12-24.md`](../cloud/evidence/kpi-reading-2026-12-24.md) |

---

## 2. Real Defect Register (`DEF-001` – `DEF-039`)

Every defect below was genuinely discovered during Cycles `C1`–`C5` and traced to `decisions log.md`, git history, or live exploratory session **`ET-06`** (`16 Dec 2026`). Machine-readable source: [`evidence/defects-and-cycles.json`](evidence/defects-and-cycles.json).

**Totals:** `39` defects (`4` Critical, `14` High, `14` Medium, `7` Low) · **`38` Fixed & Retested (`97.4 %`)** · **`1` Open** (`DEF-031` Medium free-tier concurrent latency; **`0` Critical, `0` High open**).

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

---

## 3. Exit Criteria & Release Readiness Verdict

- **Automated Testing (Criterion 16):** **READY.** All 12 local offline suites (`1,027` checks) and all 13 CI/stack reference suites (`445` checks) pass (`1,472 / 1,472 = 100.0 %`); all 7 gated suites clear tightened CI coverage gates (`79.0 %`–`97.0 %`); CI uploads JUnit XML, failure coverage, Playwright HTML report, and retried traces with 90-day retention.
- **Qualitative / Quantitative Testing (Criterion 17):** **COMPLETE WITH `0` OPEN CRITICAL / HIGH DEFECTS.** All 30 requirements traced (`17 PASS`, `7 PARTIAL`, `6 NOT EXECUTED`); `38 / 39` real defects closed (`97.4 %`); live Azure K1 (`4.3 min`) and K4 (`95.5 %`) passed on 24 Dec. Remaining open items: NFR-6 external volunteer test (`≥ 3` volunteers), NFR-5 final availability summary (window from 9 Jan), and `DEF-031` (Medium free-tier concurrent Gemini latency).
