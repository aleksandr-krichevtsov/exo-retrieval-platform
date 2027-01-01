# Code Coverage: Measurement, Exclusions, Scaling Proof and Gates

This document answers how each runtime measures code coverage, which files are excluded and why, how adding untested code changes the percentage (backed by an empirical temp-copy proof), why the gates have their values, which two coverage gaps were closed, and what checklist a new service must satisfy. Live measured percentages appear in [metrics.md](metrics.md) and CI upload rules in [ci-artifacts.md](ci-artifacts.md).

## 1. How Each Runtime Measures Coverage

| Subsystem | Tool & Config | Metrics Counted | Unimported Source Files? | CI Gate |
|---|---|---|---|---|
| `services/` (unit) | `node:test` + V8 `--experimental-test-coverage` (`services/scripts/coverage.mjs`) | Lines, branches, functions (LCOV) | **Yes — 0 %** (`coverage.mjs` walks `PACKAGES` and adds non-empty, non-comment lines of unloaded `.ts` files) | `≥ 75 %` L / `≥ 84 %` B / `≥ 78 %` F |
| `services/` (unit + int) | Same script with `--integration` against real PG/MQ/Redis (`ci.yml` `integration`) | Lines, branches, functions (LCOV) | **Yes — 0 %** | `≥ 84 %` L / `≥ 85 %` B / `≥ 84 %` F |
| `web/` (all `web/src/` + core) | Vitest 2.1 + `@vitest/coverage-v8` (`web/vite.config.ts`, `web/scripts/coverage.mjs`) | Lines, branches, functions on **both** all `web/src/` and core (`api+features+lib+stores`) | **Yes — 0 %** (`coverage.all: true`, `reportOnFailure: true`) | `≥ 88 %` L / `≥ 80 %` B / `≥ 80 %` F (both scopes) |
| `services/inference/` | `coverage.py` (`services/inference/.coveragerc`, `branch = True`) | Combined `(covered_stmts + covered_branches) / (stmts + branches)` | **Yes — 0 %** (`source = .`) | `≥ 88 %` |
| `services/assistant/` | `coverage.py` (`services/assistant/.coveragerc`, `branch = False`) | Statements only (`covered_stmts / stmts`) | **Yes — 0 %** (`source = .`) | `≥ 86 %` |
| `ml/` (`exo_ml`) | `coverage.py` (`ml/.coveragerc`, `branch = True`) | Combined statement + branch | **Yes — 0 %** (`source = exo_ml`) | `≥ 88 %` |
| `integrity/` (`exo_integrity`) | `coverage.py --branch --source=exo_integrity` + `pytest` (`integrity.yml`) | Combined statement + branch | **Yes — 0 %** (`--source=exo_integrity`) | `≥ 94 %` |

## 2. Explicit Exclusions (and Why)

- **Node (`services/scripts/coverage.mjs`):** excludes `*.test.ts`, `common/src/testing/` (in-memory test fixtures), `*/src/main.ts` (NestJS process bootstrap), and `common/src/tracing.ts` (OpenTelemetry SDK init wired before process start). Bootstrap wiring is verified by `scripts/e2e.sh` and live Docker Compose.
- **Web (`web/vite.config.ts`):** excludes `*.test.{ts,tsx}`, `src/test/**`, `src/api/types.ts` (TypeScript type declarations with zero runtime code), and `src/main.tsx` (React root mount). The 40-line browser Web Worker wrapper `web/src/features/retrieval/check.worker.ts` stays in the denominator at `0 %` in jsdom (not excluded); its validation core `spectrum-csv.ts` is at `100 %` lines and the real worker executes in Chromium via `web/e2e/retrieval.spec.ts`.
- **Python (`.coveragerc`):** `services/inference` omits `test_*.py`; `services/assistant` omits `tests/*`, `scripts/*`, `papers/*`; `ml` restricts `source = exo_ml` (CLI scripts in `ml/scripts/` have dedicated tests `test_export_heldout_csv.py` and `check_model_sync.py`); `integrity` restricts `--source=exo_integrity`.

## 3. How Coverage Scales When New Untested Code Is Added (Empirical Proof)

Because every runtime includes unimported source files in the denominator at `0 %`, adding `new` untested executable lines/units to a component with baseline `covered / total` lowers its coverage strictly as:

$$\text{coverage}_{\text{new}} = \frac{\text{covered}}{\text{total} + \text{new}}$$

`scripts/prove-coverage-scaling.mjs` checks this in temporary copies and never changes the working tree. Run of 1 January 2027 on Linux with Node 22 and Python 3.12 (transcript: [`evidence/coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt)):

| Component | Before | Added, untested | Formula | Measured | Gate |
|---|---:|---:|---:|---:|---|
| Node services (lines) | 5,775 / 7,359 = 78.48 % | 552 lines | 73.00 % | 72.96 % | `≥ 75 %` → **fails** |
| Inference (statements + branches) | 1,133 / 1,222 = 92.72 % | 96 statements | 85.96 % | 85.96 % | `≥ 88 %` → **fails** |
| Web core (lines) | 3,182 / 3,368 = 94.48 % | 332 lines | 86.00 % | 86.00 % | `≥ 88 %` → **fails** |

The Node value moves by about 0.1 points between runs (5,772 to 5,777 lines), because a few paths depend on timing. The same 332 lines lower all of `web/src/` only from 95.86 % to 91.77 %, which still passes: this is why the core has its own gate.

**The Node.js version changes the number, not the tests.** For one commit, Node 22 reports 78.4–78.5 % of lines and Node 24 reports 82.3 % in the unit tests: the two versions map the V8 data to source lines differently, for example `analytics/src/types.ts` counts 17.0 % on Node 22 and 97.8 % on Node 24. The CI runs Node 22, so all gates and all numbers in these documents are from Node 22; `coverage.mjs` prints its version and a note when it is another one.

## 4. Why the Gates Have These Values

A gate has two jobs: to keep every component above the 70 % that the application promises, and to stop a change that brings untested code. For the second job it must lie close to the measured value, but not on it: a gate without a margin fails on a harmless change or on the timing noise of §3, and people learn to ignore it. Rule for every component: **the gate for lines (Python: for the total) is 2–8 points below the value measured with the versions of the CI**; the gates for branches and functions follow at 5–10 points. For the Node unit tests the margin of 3.5 points means that about 340 untested lines, one small module, make the CI fail.

**The Node gate was 75 %, then 73 %, and is 75 % again.** It had been set from a measurement on Node 24 and left only 0.1 points on Node 22, the version of the CI (`DEF-058`). Lowering it to 73 % on 31 December restored the margin, but it only adjusted the limit to the tests. On 1 January the other side was corrected: the coverage report was read line by line for *rules* that no unit test had checked, and 25 tests were written for them. Lines rose from 75.1 % to 78.5 %, branches from 88.0 % to 90.4 %, functions from 80.1 % to 83.9 %, and the three gates were raised (75 / 84 / 78 %, before 73 / 80 / 72 %).

| What the new tests check | File |
|---|---|
| Calls between services: what is repeated (a failed GET) and what never is (a POST, a 4xx), the open circuit, the limit of waiting calls, the time limit, the passed-on token | `common/src/service-client.test.ts` |
| A log server that fails or is away never disturbs a service | `common/src/logger.test.ts` |
| Start of a service: unknown fields are refused, public endpoints are described without a token | `common/src/bootstrap.test.ts` |
| Registration, password reset with a link that works once, deactivated accounts, no half-created account | `identity/src/identity.account.test.ts` |
| A result that cannot be stored ends in a clear answer for its job | `registry/src/messaging.test.ts` |
| Memory limits of the live statistics, late events, events of another replica | `analytics/src/processor.test.ts` |

To see whether these tests find faults and do not only run the lines, 23 faults were put into the tested code by hand, one at a time ([list and result](evidence/hand-made-faults-2027-01-01.txt)). The first version of the tests missed three of them; after these tests were made stricter, all 23 are found.

**What stays below:** the SQL of the repositories (`registry.repository.ts` 19.4 %, `retrieval.repository.ts` 52.3 %) and the connection to RabbitMQ (`messaging.ts` 54.4 %) are low in the unit tests on purpose. A fake database can show that a statement is sent, not that it is right, so they are tested against real servers in the job `integration` (87.8 % together, its own gate of 84 %). The other low files hold almost only declarations (`entities.ts`, `dto.ts`, `types.ts`, `metrics.ts`): Node 22 counts many such lines as not run although they have no logic (§3).

## 5. Two Coverage Gaps Closed on 30–31 December 2026

1. **Workspace-list sync guard (`services/scripts/coverage.mjs` + `coverage.test.mjs`):** Previously, `PACKAGES` in `coverage.mjs` was a hand-maintained array; adding a workspace to `services/package.json` without updating `PACKAGES` silently excluded that service from coverage. `verifyPackagesMatchWorkspaces()` now compares `PACKAGES` against `services/package.json` `"workspaces"` on every run and fails with exit `1` on any mismatch, backed by 3 unit tests in `services/scripts/coverage.test.mjs` (executed in CI `node` job).
2. **Tightened CI coverage gates:** Previously, thresholds sat up to `25 pp` below measured values (`70 %` for Web at `95 %`, `80 %` for Python at `91–93 %`), letting large untested features slip through without failing CI. Every gate for lines or the total is now `2–8 pp` below the value measured with the versions of the CI (all above the `70 %` diploma minimum):
   - Node unit: `70 → 75 %` L (`84 %` B / `78 %` F); Node unit+int: `80 → 84 %` L (`85 %` B / `84 %` F); see §4.
   - Web (all `web/src/` and core): `70 → 88 %` L (`80 %` B / `80 %` F).
   - Inference: `80 → 88 %`; Assistant: `80 → 86 %`; ML: `80 → 88 %`; Integrity: `90 → 94 %`.

## 6. Checklist: Adding a New Service to Coverage

When adding a new microservice to the platform, complete every item before merging:

- [ ] **Node service:** add the folder to `"workspaces"` in `services/package.json` **and** to `PACKAGES` in `services/scripts/coverage.mjs` (`coverage.test.mjs` fails CI if they diverge).
- [ ] **Python service:** add a `.coveragerc` with `source = .`, `fail_under`, and explicit `omit` rules; wire a new CI job in `.github/workflows/ci.yml` using `scripts/unittest_junit.py` + failure-tolerant `coverage xml` + `coverage report` ([ci-artifacts.md](ci-artifacts.md)).
- [ ] **SonarCloud & artifacts:** upload the LCOV or `coverage.xml` artifact with `if: always()` and `retention-days: 90`, and register the path in `sonar-project.properties`.
- [ ] **Metrics & docs:** add the suite to `scripts/collect-test-metrics.mjs` and update the table in §1 above.
