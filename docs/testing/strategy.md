# Testing Strategy and Design Decisions

This document answers what is tested (and what is left out), how Business Analysis risks map to test levels and run cadence, and why each major testing choice was made instead of its alternatives. Quantitative numbers live in [metrics.md](metrics.md), tool commands in [tools-and-environments.md](tools-and-environments.md), and scope exclusions in [limitations.md](limitations.md).

## 1. Scope, Goals and Entry / Exit Criteria

**System under test:** all eight runtime services (`gateway`, `identity`, `catalog`, `retrieval`, `registry`, `analytics`, `inference`, `assistant`), PostgreSQL 16 schemas and triggers (`db/`), RabbitMQ outbox/inbox messaging, Redis cache, `ml/exo_ml`, `integrity/` (SHA-256 + Ed25519 DSSE), the React SPA (`web/`), Dockerfiles/Compose (`deploy/`, `docker-compose*.yml`), and Azure Bicep/shell deployment (`infra/`).

**Goals:** (1) scientific integrity — leakage-free splits, ordered credible intervals, OOD flagging, deterministic provenance, fail-closed cryptographic verification; (2) security & licensing — private-by-default isolation, `401`/`403`/`404` parity, refusal to export `CC BY-NC` datasets; (3) resilience & speed — zero lost jobs across restarts, bounded rate limits, single-core inference `≤ 1,000 ms` (NFR-1); (4) usability & accessibility — WCAG 2.1 AA and human qualitative checks.

**Entry criteria (met):** revised BA (`2026-11-11`) frozen; OpenAPI/AsyncAPI specs linted; deterministic DB test seeds (`db/test-data/`) and CI workflows in place.

**Exit criteria:**
- **Automated & functional (met):** 100 % of offline suites exit `0`; every coverage-gated module clears its CI threshold on the Node.js and Python versions of the CI; `0` open Critical and `0` open High defects; all `Must` requirements traced in [test-cases.md](test-cases.md).
- **Security & accessibility (met with disclosed `web/` npm audit note):** `0` moderate+ CVEs in audited backend/DB/Python manifests; `148/148` container rules + `11/11` Trivy image scans pass; `0` `axe-core` WCAG 2.1 AA violations.
- **Cloud & usability (partial):** Azure deploy (19 Dec), K1 `4.3 min` / K4 `95.5 %` (24 Dec), and NFR-1 (`233 ms` median at 1.0 vCPU) **met**; NFR-5 availability window runs from 9 Jan to final defense; NFR-6 (light test of 26 Dec): not verified by the rule fixed before the test (2 valid attempts of the 3 needed: `0:28`, `1:49`); counted by the BA sentence alone, all three are within 3 min (`2:31` with a failure of the site reported by P1); this second reading was added after the result was known ([findings](../ux/research/findings.md)).

## 2. Risk-Based Prioritization (BA Risks R1–R9) → Levels → Cadence

| Priority | BA Risks | What Can Go Wrong | Test Layers & Primary Checks | When Run |
|---|---|---|---|---|
| **P0 Smoke** | R1, R2 | Broken stack wiring, sign-in, UC-1 upload, UC-2 browse | `db/scripts/verify.sh`, `scripts/e2e.sh`, `web/e2e/retrieval.spec.ts` | Every PR & push (CI `integration`, `web`) |
| **P1 Critical** | R2, R4, R6, R7 | Private-result leak, restricted export, bad CSV, tampered model/DSSE, prompt injection, CI secret leak | `contract-test.mjs`, `integrity` (`pytest` + Node vectors), `services/assistant`, `spectrum-csv.property.test.ts`, `infra/scripts/test-scripts.sh` | Every PR & push (CI `node`, `assistant`, `integration`, `infra`, `integrity`) |
| **P2 High** | R1, R3, R5, R8 | Calibration/OOD regression, lost RabbitMQ jobs, rate-limit bypass, NFR-1 latency, WCAG 2.1 AA | `ml` tests, `accessibility.spec.ts`, `resilience.mjs`, `load-test-platform.mjs`, `mutation-check.mjs` | ML/a11y in CI; resilience, load & mutation on demand |
| **P3 Medium** | R8, R9 | Watch/4K layout breaks, Windows path-with-space bugs, live LLM quality & UI glitches | `adaptive.spec.ts`, `adaptive-audit.mjs`, `qualitative-audit.md` (`ET-01`–`ET-06`) | `adaptive.spec.ts` in CI; exploratory & live LLM manually |
| **P4 Low** | R4, R5 | Deferred Stage-1 ADC (`US-3.x`), 2-model compare (`US-2.4`) | Marked `NOT EXECUTED` in RTM; zero Kaggle files verified (`TC-003`) | Milestone audit |

Unit suites follow **FIRST** principles: **Fast** (seconds per suite), **Independent** (fresh fakes/contexts per test), **Repeatable** (fixed seeds in `fast-check`, `Hypothesis`, and `exo_ml`), **Self-Validating** (strict exit codes and JSON schemas), and **Timely** (a closed defect gets a regression test; the register names the few cloud and container defects that only a deployment or a live start can check).

## 3. Eight Testing Decisions

Each card says how the alternative was compared: **(tried)** = it was run in this project; **(documentation)** = compared by its published documentation; **(considered)** = rejected by reasoning, never run here.

1. **Test pyramid proportions (unit-heavy base, narrower integration & E2E).**
   *Problem:* full-stack runs take minutes while domain logic (CSV parsing, RBAC, OOD, crypto, RAG) changes often.
   *Choice:* put fast unit, component, and property suites at the base, targeted real-service integration in the middle, and focused Playwright + `e2e.sh` journeys at the top.
   *Compared with (considered):* relying mainly on `scripts/e2e.sh` (`docs/backend/README.md`).
   *Why:* unit/property tests isolate root causes in seconds; integration and E2E stay reserved for cross-process wiring and browser rendering.
   *Cost:* mocks can drift from live behavior (as `DEF-035`–`DEF-039` in live `ET-06` showed), requiring periodic live-stack checks.

2. **Real PostgreSQL / RabbitMQ / Redis in CI integration vs mocks everywhere.**
   *Problem:* in-memory fakes cannot verify SQL constraints, immutability triggers, `unnest` queries, AMQP redelivery, or Redis fail-open.
   *Choice:* use in-memory fakes in unit suites, and run `*.int.test.ts`, `verify.sh`, `e2e.sh`, and `contract-test.mjs` against real PostgreSQL 16, RabbitMQ 3.13.7, and Redis 8.2.12 containers in CI `integration`.
   *Compared with (tried):* unit tests with in-memory fakes only, which was the state before the integration suite.
   *Why:* caught real DB/AMQP defects (`DEF-007`, `DEF-012`–`DEF-014`) and raises Node line coverage from 78.4 % to 87.8 %.
   *Cost:* slower CI job (~3–4 min) and Docker dependency for local full-stack runs.

3. **Mocked `/api/*` in Playwright vs full-stack `scripts/e2e.sh`.**
   *Problem:* UI tests need deterministic 429 rate limits, 503 retries, OOD flags, and SSE streams without booting 19 containers.
   *Choice:* intercept `/api/*` via `web/e2e/mock-api.ts` for Playwright Page Objects (`web/e2e/pages/*.page.ts`) and keep real cross-service E2E in `scripts/e2e.sh` + Newman.
   *Compared with (considered):* running Playwright against Docker Compose on every push.
   *Why:* offline Playwright runs in ~1 min in CI `web` and tests error states that are hard to trigger deterministically on a live stack.
   *Cost:* browser tests do not catch live backend regressions (live `ET-06` caught `DEF-035` on real Docker Compose).

4. **Built-in `node:test` + V8 `coverage.mjs` vs Jest / `c8`.**
   *Problem:* `services/` enforces `npm audit --audit-level=moderate` (0 vulnerabilities).
   *Choice:* Node's built-in `node:test`, V8 `--experimental-test-coverage`, built-in `--test-reporter=junit` (Node 22 LTS), and `services/scripts/coverage.mjs`.
   *Compared with:* `c8` 10.x **(tried, 4–5 December)** — rejected because `c8` pulled `glob`/`minimatch` moderate advisories (`docs/backend/README.md`); Jest + `ts-jest` **(documentation)** — adds external transform packages and ESM/CJS config overhead that built-in `node:test` avoids.
   *Why:* zero extra test-runner packages, zero audit surface, native LCOV & JUnit XML.
   *Cost:* a custom `coverage.mjs` script to count unimported `.ts` files and normalize Windows paths (`DEF-020`), and percentages that depend on the Node version (`DEF-058`, [coverage.md](coverage.md) §3).

5. **Playwright + `@axe-core/playwright` vs Cypress.**
   *Problem:* Adaptive UI requires verifying Pixel 7 mobile emulation, `@media (pointer: coarse)` 44×44 px touch targets, SSE route mocking, and 68 WCAG 2.1 AA checks in one suite.
   *Choice:* Playwright 1.63 + `@axe-core/playwright` with 4 Page Objects.
   *Compared with (documentation):* Cypress — the documentation of [`cy.viewport()`](https://docs.cypress.io/api/commands/viewport) says that it sets width and height only and describes no touch, user-agent or pointer emulation, whereas Playwright's `devices['Pixel 7']` sets `hasTouch`, `isMobile` and the user agent.
   *Why:* one tool covers desktop, mobile touch, SSE interception, traces, and `axe-core` with parallel workers.
   *Cost:* Chromium binary download (~150 MB) in CI.

6. **Chromium only (Desktop Chrome + Pixel 7) vs Chromium + Firefox + WebKit.**
   *Problem:* tripling browser binaries and test matrices slows every PR on free GitHub runners.
   *Choice:* run Desktop Chrome and Pixel 7 mobile emulation on Chromium in CI.
   *Compared with (considered):* a three-engine Playwright matrix.
   *Why:* keeps CI `web` feedback fast while covering desktop, coarse-pointer mobile, and WCAG contrast/DOM rules.
   *Cost:* Safari/WebKit and Firefox rendering/event quirks remain untested ([limitations.md](limitations.md)).

7. **Per-component coverage gates vs one global repo average.**
   *Problem:* a high-coverage module (`integrity` 97 %) can mathematically hide a drop in a core service if averaged together.
   *Choice:* enforce 7 separate coverage gates tuned to each subsystem (`75 %`–`94 %`; details in [coverage.md](coverage.md)).
   *Compared with (tried):* the looser gates used until 30 December (70–90 %), which let large untested files pass.
   *Why:* every PR must keep the exact component it touches above its tight gate, and `coverage.test.mjs` prevents silent workspace omission.
   *Cost:* 7 thresholds to keep in sync across configs and CI (checked automatically in CI).

8. **CI Playwright `retries: 2` + `retain-on-failure-and-retries` traces vs zero retries.**
   *Problem:* CI runs `#21` (`50367297234`) and `#22` (`50369320776`) on 18 Dec failed on Playwright timeouts of the slower runner (16 different tests over two attempts of `#21`).
   *Choice:* set `retries: 2` and `expect.timeout: 10_000` on CI (`e57291f`), paired with `trace: 'retain-on-failure-and-retries'` so retried flakes still upload traces ([ci-artifacts.md](ci-artifacts.md)).
   *Compared with (tried):* `retries: 0` (the pre-`e57291f` config that caused `#21`/`#22`).
   *Why:* a slow runner no longer turns the build red, and a retried test stays visible as "flaky" with its trace.
   *Cost:* retried tests add a few seconds and produce trace zips for inspection.
