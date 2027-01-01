# Code Coverage: Measurement, Exclusions, Scaling Proof and Gates

This document answers how each runtime measures code coverage, which files are excluded and why, how adding untested code changes the percentage (backed by an empirical temp-copy proof), which two coverage gaps were closed, and what checklist a new service must satisfy. Live measured percentages appear in [metrics.md](metrics.md) and CI upload rules in [ci-artifacts.md](ci-artifacts.md).

## 1. How Each Runtime Measures Coverage

| Subsystem | Tool & Config | Metrics Counted | Unimported Source Files? | CI Gate |
|---|---|---|---|---|
| `services/` (unit) | `node:test` + V8 `--experimental-test-coverage` (`services/scripts/coverage.mjs`) | Lines, branches, functions (LCOV) | **Yes — 0 %** (`coverage.mjs` walks `PACKAGES` and adds non-empty, non-comment lines of unloaded `.ts` files) | `≥ 73 %` L / `≥ 80 %` B / `≥ 72 %` F |
| `services/` (unit + int) | Same script with `--integration` against real PG/MQ/Redis (`ci.yml` `integration`) | Lines, branches, functions (LCOV) | **Yes — 0 %** | `≥ 84 %` L / `≥ 80 %` B / `≥ 78 %` F |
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

`scripts/prove-coverage-scaling.mjs` checks this in temporary copies and never changes the working tree. Run of 31 December 2026 on Linux with Node 22 and Python 3.12 (transcript: [`evidence/coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt)):

| Component | Before | Added, untested | Formula | Measured | Gate |
|---|---:|---:|---:|---:|---|
| Node services (lines) | 5,320 / 7,087 = 75.07 % | 406 lines | 71.00 % | 71.05 % | `≥ 73 %` → **fails** |
| Inference (statements + branches) | 1,133 / 1,222 = 92.72 % | 96 statements | 85.96 % | 85.96 % | `≥ 88 %` → **fails** |
| Web core (lines) | 2,835 / 3,013 = 94.09 % | 284 lines | 85.99 % | 85.99 % | `≥ 88 %` → **fails** |

The Node result differs from the formula by 0.05 points because four retry and timeout lines were hit in one run and not in the other. The same 284 lines lower all of `web/src/` only from 95.61 % to 91.88 %, which still passes: this is why the core has its own gate.

**The Node.js version changes the number, not the tests.** For one commit, Node 22 reports 75.1 % of lines and Node 24 reports 79.1 % (unit + integration: 86.1 % and 89.5 %): the two versions map the V8 data to source lines differently, for example `analytics/src/types.ts` counts 17.0 % on Node 22 and 97.8 % on Node 24. The CI runs Node 22, so all gates and all numbers in these documents are from Node 22; `coverage.mjs` prints its version and a note when it is another one. Until 31 December the gate had been set from a Node 24 value and left a margin of 0.1 points in the CI (`DEF-058`).

## 4. Two Coverage Gaps Closed on 30–31 December 2026

1. **Workspace-list sync guard (`services/scripts/coverage.mjs` + `coverage.test.mjs`):** Previously, `PACKAGES` in `coverage.mjs` was a hand-maintained array; adding a workspace to `services/package.json` without updating `PACKAGES` silently excluded that service from coverage. `verifyPackagesMatchWorkspaces()` now compares `PACKAGES` against `services/package.json` `"workspaces"` on every run and fails with exit `1` on any mismatch, backed by 3 unit tests in `services/scripts/coverage.test.mjs` (executed in CI `node` job).
2. **Tightened CI coverage gates:** Previously, thresholds sat up to `25 pp` below measured values (`70 %` for Web at `95 %`, `80 %` for Python at `91–93 %`), letting large untested features slip through without failing CI. Every gate is now `2–8 pp` below the value measured with the versions of the CI (all above the `70 %` diploma minimum):
   - Node unit: `70 → 73 %` L (`80 %` B / `72 %` F); Node unit+int: `80 → 84 %` L (`80 %` B / `78 %` F).
   - Web (all `web/src/` and core): `70 → 88 %` L (`80 %` B / `80 %` F).
   - Inference: `80 → 88 %`; Assistant: `80 → 86 %`; ML: `80 → 88 %`; Integrity: `90 → 94 %`.

## 5. Checklist: Adding a New Service to Coverage

When adding a new microservice to the platform, complete every item before merging:

- [ ] **Node service:** add the folder to `"workspaces"` in `services/package.json` **and** to `PACKAGES` in `services/scripts/coverage.mjs` (`coverage.test.mjs` fails CI if they diverge).
- [ ] **Python service:** add a `.coveragerc` with `source = .`, `fail_under`, and explicit `omit` rules; wire a new CI job in `.github/workflows/ci.yml` using `scripts/unittest_junit.py` + failure-tolerant `coverage xml` + `coverage report` ([ci-artifacts.md](ci-artifacts.md)).
- [ ] **SonarCloud & artifacts:** upload the LCOV or `coverage.xml` artifact with `if: always()` and `retention-days: 90`, and register the path in `sonar-project.properties`.
- [ ] **Metrics & docs:** add the suite to `scripts/collect-test-metrics.mjs` and update the table in §1 above.
