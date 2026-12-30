# Advanced Verification Techniques (Contract, Property, Mutation, Resilience, Load, Newman)

This document answers which advanced verification techniques complement standard unit and E2E suites, and separates CI-gated checks from local/on-demand scripts. Each technique is explained in five sentences or fewer with one concrete example, including the empirical StrykerJS trial behind our mutation-testing choice.

## 1. Contract & Schema Testing *(CI: `node`, `integration`, `integrity`)*

Contract tests verify that independent services, HTTP clients, message consumers, and cross-language verifiers agree on exact wire schemas without drifting apart. We enforce four contracts automatically: OpenAPI 3.0 HTTP responses via Ajv (`docs/api/tools/contract-test.mjs`, `103` checks covering `17` GET endpoints, `17×401`, `10×403`, and `57` examples), AsyncAPI 3.0 RabbitMQ payloads (`docs/api/tools/asyncapi-validate.mjs`, `4` channels / `7` messages), W3C PROV export JSON Schema (`scripts/check-export-schema.mjs`, `2/2` compiled `toJson()` records), and Python ↔ Node.js cryptographic golden vectors (`integrity/verify/verify.test.mjs`, `5` suites).

*Example:* `contract-test.mjs` caught `DEF-007` when `getBatch` failed on a fresh database because the fixture assumed prior state instead of seeded batches.

## 2. Property-Based Testing *(CI: `node`, `python`)*

Property-based testing generates hundreds of randomized inputs from structural specifications, checks mathematical invariants, and automatically shrinks any failing counterexample to its minimal case. In R5 we migrated both suites from hand-rolled PRNG loops to standard libraries: **`fast-check` v4** in Node (`services/retrieval/src/spectrum-csv.property.test.ts`, fixed seeds) and **`Hypothesis` 6.179.0** in Python (`services/inference/test_properties.py`, `@given` with `@settings(derandomize=True, database=None, deadline=None)`).

*Example:* `fast-check` generates shuffled 8-bin CSVs across all 6 column permutations, UTF-8 BOM, CRLF/LF, and `±0.0009 µm` jitter and asserts byte-identical canonical bin output, while `Hypothesis` generates 52-bin spectra through the real `SurrogateBackend` (`surrogate-maf5-0.1.0`) to assert `ci95_low ≤ ci68_low ≤ median ≤ ci68_high ≤ ci95_high`, finiteness, determinism, row-permutation invariance, and automatic OOD flagging on unphysical depths (`0.50`).

## 3. Mutation Testing *(Local / on-demand)*

Mutation testing injects controlled faults into production code and measures whether tests fail ("kill" the mutant), exposing weak assertions that line coverage alone cannot see. Our zero-dependency script `scripts/mutation-check.mjs` is a **targeted string-replacement mutator** (not an AST mutator) that runs `24` domain mutants against isolated compiled copies of `spectrum-csv.js`, `rate-limiter.js`, and `export-format.js` in `3.3 s`, killing **`23 / 24` (`95.8 %` raw / `100.0 %` of 23 non-equivalent mutants; `M02` BOM strip is equivalent because `.trim()` strips `\uFEFF`)** ([`evidence/mutation-results.md`](evidence/mutation-results.md)).

*Example:* `rate-limiter.ts` already had `100 %` line and branch coverage, yet mutant `M15` (`Math.ceil → Math.floor` on `Retry-After`) survived until we added a fractional-second refill test (`DEF-033`), raising the raw score from `87.5 %` to `95.8 %`.

### Empirical StrykerJS 10.3.0 Trial (30 Dec 2026)

We ran a time-boxed trial of `@stryker-mutator/core@10.3.0` in an isolated scratch directory against the same three compiled modules (`testRunner: 'command'`, `coverageAnalysis: 'off'`, as StrykerJS has no native `node:test` plugin):

- **Result:** `199` AST mutants generated in `13 s` → **`139` killed, `60` survived, `0` timeouts (`69.85 %` mutation score)**: `spectrum-csv.js` `82.47 %` (`80/97`), `rate-limiter.js` `65.71 %` (`23/35`), `export-format.js` `53.73 %` (`36/67`).
- **What Stryker exposed:** beyond `9` compiled `__esModule` boilerplate survivors, Stryker revealed real assertion gaps our 24 targeted mutants did not check — individual CSV header column names in `export-format.test.ts`, `sweep()` eviction arithmetic in `rate-limiter.test.ts`, and unsorted-grid / exact `>= WAVELENGTH_TOLERANCE` boundary checks in `spectrum-csv.test.ts`.
- **Why StrykerJS was not added to `services/package.json`:** installing `@stryker-mutator/core@10.3.0` adds **195 transitive packages** and **4 moderate `npm audit` vulnerabilities** (`minimatch` `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` and `qs` via `typed-rest-client`), which fails our CI `node` job's `npm audit --audit-level=moderate` gate. We therefore keep `scripts/mutation-check.mjs` in the repository and report both scores honestly.

## 4. Fault-Injection Resilience *(Local / on-demand)*

Fault-injection tests stop live backing components mid-flight and inject malformed broker payloads to confirm jobs recover cleanly and fail-open caches never break requests. `scripts/resilience.mjs` stops `inference`, `registry`, `retrieval`, and `rabbitmq` in turn and publishes schema-invalid commands/events (`11/11` pass, [`docs/backend/evidence/resilience.txt`](../backend/evidence/resilience.txt)), complemented by a Redis-down test (`28/28` `e2e.sh` still pass, [`docs/backend/evidence/redis-down.txt`](../backend/evidence/redis-down.txt)).

*Example:* Injecting a malformed `InferenceCompleted` message routes it to the dead-letter queue and triggers `onInvalid`, failing the waiting job cleanly instead of hanging it forever (`DEF-013`).

## 5. Load & Stress Testing *(Local / on-demand)*

Load and stress benchmarks quantify throughput, tail latency (`p95`/`p99`), and rate-limit isolation under concurrency to locate saturation points before cloud deployment. We ship both a k6 script (`tests/load/gateway-load.k6.js`) and a zero-dependency Node benchmark (`scripts/load-test-platform.mjs`, [`evidence/load-test-results.md`](evidence/load-test-results.md)) that tests the real Express gateway and real FastAPI `SurrogateBackend` (`OMP_NUM_THREADS=1`).

*Example:* Express gateway sustained **`509.5 req/s`** at 40 VUs (`p95 91.3 ms`, `0 %` err) with exact `30×200 + 30×429` flood throttling and `10/10` client isolation; single-core 52-bin `SurrogateBackend` met NFR-1 at 1–2 VUs (`322.1 ms` / `648.0 ms` p50) and crossed `1,000 ms` at 4 concurrent VUs (`1,341.8 ms` p95, `0 %` err), pinpointing the single-worker queue ceiling.

## 6. Interactive API Verification — Postman / Newman *(Local / on-demand)*

A versioned Postman v2.1 collection (`tools/exo-retrieval.postman_collection.json` + environment) gives reviewers an interactive API workbench and runs headlessly via Newman across 3 folders (`Health & Security Boundaries`, `Authentication & RBAC`, `Catalog, Registry & Public Access`).

*Example:* Live Newman run on 16 Dec 2026 against Docker Compose `http://localhost:8080` passed **`11 / 11` requests and `21 / 21` `pm.test(...)` assertions (`0` failed)** in `1,785 ms` ([`evidence/newman-run-2026-12-16.txt`](evidence/newman-run-2026-12-16.txt)).
