# Code Coverage: Measurement, Exclusions, Scaling Proof and Gates

This document answers how each runtime measures code coverage, which files are excluded and why, how adding untested code changes the percentage (backed by an empirical temp-copy proof), which two coverage gaps were closed, and what checklist a new service must satisfy. Live measured percentages appear in [metrics.md](metrics.md) and CI upload rules in [ci-artifacts.md](ci-artifacts.md).

## 1. How Each Runtime Measures Coverage

| Subsystem | Tool & Config | Metrics Counted | Unimported Source Files? | CI Gate |
|---|---|---|---|---|
| `services/` (unit) | `node:test` + V8 `--experimental-test-coverage` (`services/scripts/coverage.mjs`) | Lines, branches, functions (LCOV) | **Yes — 0 %** (`coverage.mjs` walks `PACKAGES` and adds non-empty, non-comment lines of unloaded `.ts` files) | `≥ 75 %` L / `≥ 80 %` B / `≥ 72 %` F |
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

`scripts/prove-coverage-scaling.mjs` proves this empirically in isolated temporary copies (never modifying the repository working tree; full transcript in [`evidence/coverage-scaling-proof.txt`](evidence/coverage-scaling-proof.txt)):

1. **Node services (`services/scripts/coverage.mjs`, gate `≥ 75 %` lines):**
   - Baseline: `5,602 / 7,087` lines = **`79.05 %`** (exit `0` → PASS).
   - Added `catalog/src/untested-scaling-demo.ts` (`587` non-comment lines, `0` tests).
   - Formula prediction: `5,602 / (7,087 + 587) = 73.00 %`.
   - Measured after add: `5,609 / 7,674` lines = **`73.09 %`** (exit `1` → FAIL: `Coverage below the threshold: lines 73.1 % < 75 %`). Denominator grew by the exact `587` lines (`7,087 → 7,674`); the `+7` covered lines (`+0.09 pp`) come from timing-dependent retry/backoff lines between runs, and the new file appeared explicitly as `0.0 % (not loaded by any test)`.
2. **Python inference (`coverage.py`, `branch = True`, `fail_under = 88`):**
   - Baseline: `1,139 / 1,222` statement+branch units = **`93.21 %`** (reported `93 %`, exit `0` → PASS).
   - Added `untested_scaling_demo.py` (`103` executable statements, `0` branches, `0` tests).
   - Formula prediction: `1,139 / (1,222 + 103) = 85.96 %`.
   - Measured after add: `1,139 / 1,325` = **`85.96 %`** (reported `85 %`, exit `2` → FAIL: `Coverage failure: total of 85 is less than fail-under=88`, difference **`0.0000 pp`**).
3. **Web frontend (`web/scripts/coverage.mjs`, Vitest V8 `all: true`, gate `≥ 88 %`):**
   - Uses the same temp-copy proof logic in `prove-coverage-scaling.mjs` (on Windows inside a restricted sandbox, creating a `node_modules` directory junction returns `EPERM`, so the script records that note cleanly and executes the Web proof when run on Linux or outside the sandbox).

## 4. Two Coverage Gaps Closed in R5

1. **Workspace-list sync guard (`services/scripts/coverage.mjs` + `coverage.test.mjs`):** Previously, `PACKAGES` in `coverage.mjs` was a hand-maintained array; adding a workspace to `services/package.json` without updating `PACKAGES` silently excluded that service from coverage. `verifyPackagesMatchWorkspaces()` now compares `PACKAGES` against `services/package.json` `"workspaces"` on every run and fails with exit `1` on any mismatch, backed by 3 unit tests in `services/scripts/coverage.test.mjs` (executed in CI `node` job).
2. **Tightened CI coverage gates:** Previously, thresholds sat `15–25 pp` below measured values (`70 %` for Web at `95 %`, `80 %` for Python at `91–93 %`), letting large untested features slip through without failing CI. Every gate is now tightened to `4–7 pp` below its measured baseline (all still well above the `70 %` diploma minimum):
   - Node unit: `70 → 75 %` L (`80 %` B / `72 %` F); Node unit+int: `80 → 84 %` L (`80 %` B / `78 %` F).
   - Web (all `web/src/` and core): `70 → 88 %` L (`80 %` B / `80 %` F).
   - Inference: `80 → 88 %`; Assistant: `80 → 86 %`; ML: `80 → 88 %`; Integrity: `90 → 94 %`.

## 5. Checklist: Adding a New Service to Coverage

When adding a new microservice to the platform, complete every item before merging:

- [ ] **Node service:** add the folder to `"workspaces"` in `services/package.json` **and** to `PACKAGES` in `services/scripts/coverage.mjs` (`coverage.test.mjs` fails CI if they diverge).
- [ ] **Python service:** add a `.coveragerc` with `source = .`, `fail_under`, and explicit `omit` rules; wire a new CI job in `.github/workflows/ci.yml` using `scripts/unittest_junit.py` + failure-tolerant `coverage xml` + `coverage report` ([ci-artifacts.md](ci-artifacts.md)).
- [ ] **SonarCloud & artifacts:** upload the LCOV or `coverage.xml` artifact with `if: always()` and `retention-days: 90`, and register the path in `sonar-project.properties`.
- [ ] **Metrics & docs:** add the suite to `scripts/collect-test-metrics.mjs` and update the table in §1 above.
