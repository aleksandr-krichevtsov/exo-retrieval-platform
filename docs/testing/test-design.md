# Specification-Based Test Design Techniques

This document answers which black-box test design techniques are applied to the platform's highest-risk validation, access-control, and workflow rules, with one worked example per technique. State transitions live in [state-transitions.md](state-transitions.md), contract/property/mutation checks in [advanced-checks.md](advanced-checks.md), and all 42 test cases in [test-cases.md](test-cases.md).

## 1. Equivalence Partitioning (EP)

Equivalence Partitioning divides an input domain into classes expected to trigger the same behaviour so one representative (or a small property generator) covers the entire class. We apply EP to transit spectrum CSV validation (`services/retrieval/src/spectrum-csv.ts`), where every row carries `(wavelength_um, depth, depth_err)` against an `N`-bin model grid (`N = 8` fixture or `N = 52` ABC). The tests of the 8 partitions below cover `100 %` of the lines, branches and functions of `spectrum-csv.ts`.

| Partition | Input Class | Validity | Representative Input | Expected Outcome | Backing Test |
|---|---|---|---|---|---|
| **EP-1** | `N` valid rows, any row/col order, optional BOM/CRLF, `0 < d < 1`, `e > 0`, `\|Δλ\| ≤ 1e-3` | Valid | Shuffled BOM+CRLF spectra | Parsed & sorted `binIndex 0..N-1` | `spectrum-csv.property.test.ts` |
| **EP-2** | Empty file or header-only | Invalid | `""`, header only | `422` / UI error `"empty"` | `spectrum-csv.test.ts` |
| **EP-3** | Missing required column | Invalid | Drops `depth_err` | `422` naming missing column | `spectrum-csv.test.ts` |
| **EP-4** | Wrong bin count (`< N` or `> N`) | Invalid | 6 rows for the 8-bin grid | `422` stating actual vs expected bins | `spectrum-csv.test.ts`, `e2e/retrieval.spec.ts` |
| **EP-5** | Non-numeric / `NaN` / `Infinity` cell | Invalid | `"NaN"`, `"Infinity"`, `"abc"` | `422` naming row & column | `spectrum-csv.property.test.ts` |
| **EP-6** | Unphysical depth (`d ≤ 0` or `d ≥ 1`) | Invalid | `-0.01`, `0`, `1`, `1.5` | `422` naming `(0, 1)` range | `spectrum-csv.property.test.ts` |
| **EP-7** | Non-positive uncertainty (`e ≤ 0`) | Invalid | `-1e-5`, `0` | `422` naming `> 0` rule | `spectrum-csv.property.test.ts` |
| **EP-8** | Off-grid wavelength (`\|Δλ\| > 1e-3 µm`) or duplicate bin | Invalid | `λ ± 0.00101 µm` or dup `λ` | `422` naming mismatched bin | `spectrum-csv.property.test.ts` |

## 2. Boundary Value Analysis (BVA)

Boundary Value Analysis targets off-by-one and strict-vs-inclusive inequalities right at partition edges (`<` vs `≤`, `ceil` vs `floor`), where numerical bugs cluster. We pair BVA with EP across physical spectrum limits, gateway rate-limit refill math, Mahalanobis OOD thresholds, and NFR-1 latency ceilings. A missing boundary test for the rounding of `Retry-After` in `rate-limiter.ts` was found by mutation testing (`DEF-033`) and added.

| Domain Parameter | Specification Boundary | Values Tested (Below / On / Above) | Backing Tests |
|---|---|---|---|
| Transit depth `d` | `0 < d < 1` | `-0.01`, `0` (reject); `1e-9`, `0.5`, `0.999999` (accept); `1`, `1.000001` (reject) | `spectrum-csv.property.test.ts`, `spectrum-csv.test.ts` |
| Uncertainty `depth_err` | `e > 0` | `-1e-5`, `0` (reject); `1e-12`, `1e-4`, `0.5` (accept) | `spectrum-csv.property.test.ts` |
| Wavelength tolerance `\|Δλ\|` | `≤ 1e-3 µm` | `0`, `±0.00099 µm` (accept); `±0.00101 µm`, `+0.05 µm` (reject) | `spectrum-csv.property.test.ts` |
| Token bucket & `Retry-After` | `tokens ≥ 1`; `ceil((1 - tokens) / rate)` | Burst exhausted (`tokens < 1` → `429`); `120 rpm` fractional `0.5 s` wait → `Retry-After: 1` | `rate-limiter.test.ts` (`DEF-033`) |
| OOD Mahalanobis threshold `τ` | `ood_score ≤ 11.6532` ⇒ in-domain | Generated unphysical depths `0.35`–`0.95` are flagged; the flag equals `score > τ`. The value exactly on the threshold is not tested | `test_properties.py`, `test_features_ood_metrics.py` |
| NFR-1 inference latency | Single-core median `≤ 1,000 ms` | Local HTTP `322 ms` (1 VU), `648 ms` (2 VUs) PASS; `1,306 ms` (4 VUs single worker) queue boundary; Azure `233 ms` (1.0 vCPU) vs `999.5 ms` (0.25 vCPU) | `load-test-platform.mjs`, `docs/cloud/evidence/kpi-reading-2026-12-24.md` |

## 3. Decision Table 1 — Registry Access Control and Export Licensing

Decision tables express multi-condition business policies cleanly so every combination of inputs maps to an unambiguous action without missing edge rules. Combining caller role, result visibility, dataset export licence (`CC BY 4.0` vs `CC BY-NC`), and catalog availability gives 9 rules; rules AC-2 and AC-6 are the regression tests of the privacy defects `DEF-002` and `DEF-004`. (The rules are named `AC-n`, because `R1`–`R9` are the risks of the Business Analysis.)

| Rule | Caller Role | Visibility / Ownership | Export Allowed? | Catalog | `GET /results/:id` | `POST /exports` | Backing Test |
|---|---|---|---|---|---|---|---|
| **AC-1** | Guest (no JWT) | Private or Shared | Any | Up | `401` | `401` | `contract-test.mjs` |
| **AC-2** | Guest (no JWT) | Public (`/public/:id`) | Any | Up | `200` (no `agentUserId`) | N/A | `registry.service.test.ts` (`DEF-002`) |
| **AC-3** | Researcher | Own Private | Any | Up | `200` (full PROV) | `403` | `registry.service.test.ts`, `contract-test.mjs` |
| **AC-4** | Researcher | Other's Private | Any | Up | `404` | `403` | `registry.service.test.ts`, `contract-test.mjs` |
| **AC-5** | Researcher | Other's Shared | Any | Up | `404` | `403` | `registry.service.test.ts`, `contract-test.mjs` |
| **AC-6** | Curator | Other's Private | Any | Up | `404` (no enum) | `404` (parity) | `registry.service.test.ts` (`DEF-004`) |
| **AC-7** | Curator | Shared | `true` (`CC BY 4.0`) | Up | `200` | `201`: `included: [id]` | `e2e/registry.spec.ts`, `scripts/e2e.sh` |
| **AC-8** | Curator | Shared (mixed) | `true` + `false` (`CC BY-NC`) | Up | `200` | `201`: partial + `refused` | `registry.service.test.ts`, `export-dialog.test.tsx`, `e2e/registry.spec.ts` |
| **AC-9** | Curator | Shared | Any | **Down** | `200` | `503` (fail-closed) | `registry.service.test.ts` |

## 4. Decision Table 2 — UC-1 Spectrum Upload and Job Acceptance

UC-1 needs two requests, and each has its own conditions, so the table has two parts. A dash means that the condition is not reached: the checks run in this order and the first failure ends the request (`gateway/src/app.ts`, `retrieval.service.ts`).

**Both requests.** At the gateway: no valid token → `401` (`gateway/src/app.test.ts`, `contract-test.mjs`); valid token but no tokens left in the bucket → `429` with `Retry-After` (`gateway/src/app.test.ts`, `load-test-platform.mjs`). **In the service:** signed in without the role `researcher` → `403` (`scripts/e2e.sh`, `contract-test.mjs`).

**Part A — `POST /retrieval/spectra` (upload)**

| Rule | CSV valid? | Same file already uploaded by this user? | Expected result | Backing test |
|---|---|---|---|---|
| **UP-1** | No | – | `422` that says what is wrong (and the row, if one row is wrong); nothing stored | `spectrum-csv.property.test.ts`, `scripts/e2e.sh` |
| **UP-2** | Yes | Yes | `409` naming the existing spectrum | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| **UP-3** | Yes | No | `201`, spectrum and points stored | `retrieval.service.test.ts`, `scripts/e2e.sh` |

**Part B — `POST /retrieval/jobs` (start)**

| Rule | Spectrum is the user's own? | Model is stage 2, active and calibrated? | Existing job for this spectrum and model | Expected result | Backing test |
|---|---|---|---|---|---|
| **JOB-1** | No | – | – | `404` | `retrieval.service.test.ts` |
| **JOB-2** | Yes | No | – | `422`; nothing queued | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| **JOB-3** | Yes | Yes | None | new job `queued`; `JobQueued` and `InferenceRequested` in the outbox | `retrieval.service.test.ts`, `scripts/e2e.sh` |
| **JOB-4** | Yes | Yes | `failed` | the same job is queued again (Retry, `DEF-003`) | `retrieval.service.test.ts`, `e2e/retrieval.spec.ts` |
| **JOB-5** | Yes | Yes | `queued`, `running` or `succeeded` | the same job is returned; no second command | `retrieval.service.test.ts` |

Part B has 2 × 2 × 5 = 20 combinations of the conditions (five states of the existing job: none, `failed`, `queued`, `running`, `succeeded`); the order of the checks reduces them to 5 rules. What happens to the job afterwards is in [state-transitions.md](state-transitions.md).
