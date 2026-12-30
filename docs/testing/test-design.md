# Specification-Based Test Design Techniques

This document answers which black-box test design techniques are applied to the platform's highest-risk validation, access-control, and workflow rules, with one worked example per technique showing how redundancy is reduced. State transitions live in [state-transitions.md](state-transitions.md), contract/property/mutation checks in [advanced-checks.md](advanced-checks.md), and all 42 test cases in [test-cases.md](test-cases.md).

## 1. Equivalence Partitioning (EP)

Equivalence Partitioning divides an input domain into classes expected to trigger the same behaviour so one representative (or a small property generator) covers the entire class. We apply EP to transit spectrum CSV validation (`services/retrieval/src/spectrum-csv.ts`), where every row carries `(wavelength_um, depth, depth_err)` against an `N`-bin model grid (`N = 8` fixture or `N = 52` ABC). Testing the 8 partitions below instead of ad-hoc CSV files achieves `100 %` line/branch/function coverage on `spectrum-csv.ts`.

| Partition | Input Class | Validity | Representative Input | Expected Outcome | Backing Test |
|---|---|---|---|---|---|
| **EP-1** | `N` valid rows, any row/col order, optional BOM/CRLF, `0 < d < 1`, `e > 0`, `\|Δλ\| ≤ 1e-3` | Valid | Shuffled BOM+CRLF spectra | Parsed & sorted `binIndex 0..N-1` | `spectrum-csv.property.test.ts` |
| **EP-2** | Empty file or header-only | Invalid | `""`, header only | `422` / UI error `"empty"` | `spectrum-csv.test.ts` |
| **EP-3** | Missing required column | Invalid | Drops `depth_err` | `422` naming missing column | `spectrum-csv.test.ts` |
| **EP-4** | Wrong bin count (`< N` or `> N`) | Invalid | 6 or 9 rows for 8-bin grid | `422` stating actual vs expected bins | `e2e/retrieval.spec.ts` |
| **EP-5** | Non-numeric / `NaN` / `Infinity` cell | Invalid | `"NaN"`, `"Infinity"`, `"abc"` | `422` naming row & column | `spectrum-csv.property.test.ts` |
| **EP-6** | Unphysical depth (`d ≤ 0` or `d ≥ 1`) | Invalid | `-0.01`, `0`, `1`, `1.5` | `422` naming `(0, 1)` range | `spectrum-csv.property.test.ts` |
| **EP-7** | Non-positive uncertainty (`e ≤ 0`) | Invalid | `-1e-5`, `0` | `422` naming `> 0` rule | `spectrum-csv.property.test.ts` |
| **EP-8** | Off-grid wavelength (`\|Δλ\| > 1e-3 µm`) or duplicate bin | Invalid | `λ ± 0.00101 µm` or dup `λ` | `422` naming mismatched bin | `spectrum-csv.property.test.ts` |

## 2. Boundary Value Analysis (BVA)

Boundary Value Analysis targets off-by-one and strict-vs-inclusive inequalities right at partition edges (`<` vs `≤`, `ceil` vs `floor`), where numerical bugs cluster. We pair BVA with EP across physical spectrum limits, gateway rate-limit refill math, Mahalanobis OOD thresholds, and NFR-1 latency ceilings. Applying BVA to `rate-limiter.ts` directly caught and fixed `DEF-033` (fractional `Retry-After` rounding).

| Domain Parameter | Specification Boundary | Values Tested (Below / On / Above) | Backing Tests |
|---|---|---|---|
| Transit depth `d` | `0 < d < 1` | `-0.01`, `0` (reject); `1e-9`, `0.5`, `0.999999` (accept); `1`, `1.000001` (reject) | `spectrum-csv.property.test.ts`, `spectrum-csv.test.ts` |
| Uncertainty `depth_err` | `e > 0` | `-1e-5`, `0` (reject); `1e-12`, `1e-4`, `0.5` (accept) | `spectrum-csv.property.test.ts` |
| Wavelength tolerance `\|Δλ\|` | `≤ 1e-3 µm` | `0`, `±0.00099 µm` (accept); `±0.00101 µm`, `+0.05 µm` (reject) | `spectrum-csv.property.test.ts` |
| Token bucket & `Retry-After` | `tokens ≥ 1`; `ceil((1 - tokens) / rate)` | Burst exhausted (`tokens < 1` → `429`); `120 rpm` fractional `0.5 s` wait → `Retry-After: 1` | `rate-limiter.test.ts` (`DEF-033`) |
| OOD Mahalanobis threshold `τ` | `ood_score ≤ 11.6532` ⇒ in-domain | In-domain `8.68`, threshold `11.6532`, unphysical depth `0.50` (`> τ`) | `test_features_ood_metrics.py`, `test_properties.py` |
| NFR-1 inference latency | Single-core median `≤ 1,000 ms` | Local HTTP `322 ms` (1 VU), `648 ms` (2 VUs) PASS; `1,306 ms` (4 VUs single worker) queue boundary; Azure `233 ms` (1.0 vCPU) vs `999.5 ms` (0.25 vCPU) | `load-test-platform.mjs`, `docs/cloud/evidence/kpi-reading-2026-12-24.md` |

## 3. Decision Table 1 — Registry Access Control and Export Licensing

Decision tables express multi-condition business policies cleanly so every combination of inputs maps to an unambiguous action without missing edge rules. Combining caller role, result visibility, dataset export licence (`CC BY 4.0` vs `CC BY-NC`), and catalog availability collapses 24+ Cartesian combinations into 8 rules that directly locked down privacy and fail-closed defects `DEF-002` and `DEF-004`.

| Rule | Caller Role | Visibility / Ownership | Export Allowed? | Catalog | `GET /results/:id` | `POST /exports` | Backing Test |
|---|---|---|---|---|---|---|---|
| **R1** | Guest (no JWT) | Private or Shared | Any | Up | `401` | `401` | `contract-test.mjs` |
| **R2** | Guest (no JWT) | Public (`/public/:id`) | Any | Up | `200` (no `agentUserId`) | N/A | `registry.service.test.ts` (`DEF-002`) |
| **R3** | Researcher | Own Private | Any | Up | `200` (full PROV) | `403` | `contract-test.mjs`, `e2e/registry.spec.ts` |
| **R4** | Researcher | Other's Private | Any | Up | `404` | `403` | `registry.service.test.ts` |
| **R5** | Curator | Other's Private | Any | Up | `404` (no enum) | `404` (parity) | `registry.service.test.ts` (`DEF-004`) |
| **R6** | Curator | Shared | `true` (`CC BY 4.0`) | Up | `200` | `201`: `included: [id]` | `e2e/registry.spec.ts`, `scripts/e2e.sh` |
| **R7** | Curator | Shared (mixed) | `true` + `false` (`CC BY-NC`) | Up | `200` | `201`: partial + `refused` | `export-dialog.test.tsx`, `e2e/registry.spec.ts` |
| **R8** | Curator | Shared | Any | **Down** | `200` | `503` (fail-closed) | `registry.service.test.ts` |

## 4. Decision Table 2 — UC-1 Spectrum Upload and Job Acceptance

A second decision table models the five sequential gates of `POST /retrieval/spectra` + `POST /retrieval/jobs`: **(C1)** valid researcher/admin JWT, **(C2)** gateway rate limit `tokens ≥ 1`, **(C3)** valid CSV, **(C4)** active calibrated stage-2 model, and **(C5)** new checksum or retry of a failed job. Exploiting short-circuit don't-care entries (`–`) collapses $2^5 = 32$ full-table rows into **7 minimal rules** (`78 %` fewer test vectors with `100 %` branch coverage). *(Note: an earlier draft called this table a "Cause-Effect Graph"; because no Boolean graph diagram is maintained, it is classified accurately here as a collapsed Decision Table.)*

| Rule | C1 (JWT) | C2 (Rate) | C3 (CSV) | C4 (Model) | C5 (New / Retry) | Expected HTTP & Outbox Effect | Backing Test |
|---|---|---|---|---|---|---|---|
| **DT-1** | `0` | `–` | `–` | `–` | `–` | `401 UNAUTHORIZED` | `contract-test.mjs` |
| **DT-2** | `1` | `0` | `–` | `–` | `–` | `429 + Retry-After` | `gateway/src/app.test.ts`, `load-test-platform.mjs` |
| **DT-3** | `1` | `1` | `0` | `–` | `–` | `422` CSV validation error (nothing stored) | `spectrum-csv.property.test.ts`, `e2e/retrieval.spec.ts` |
| **DT-4** | `1` | `1` | `1` | `0` | `–` | `422` uncalibrated / non-stage-2 model | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| **DT-5** | `1` | `1` | `1` | `1` | `0` (dup CSV) | `409` naming existing `spectrumId` | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| **DT-6** | `1` | `1` | `1` | `1` | `1` (fresh) | `201` job `queued` + `JobQueued`/`InferenceRequested` | `scripts/e2e.sh`, `e2e/retrieval.spec.ts` |
| **DT-7** | `1` | `1` | `1` | `1` | `1` (retry failed) | `201` re-queued (`failed → queued`, `DEF-003`) | `retrieval.service.test.ts`, `e2e/retrieval.spec.ts` |
