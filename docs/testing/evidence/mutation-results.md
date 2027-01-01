# Mutation Testing Results (`scripts/mutation-check.mjs`)

Measured on 2027-01-01 (v22.24.0, linux) in an isolated temporary copy of compiled modules.

Overall mutation score: **23 / 24 killed (95.8 %)**, 1 survived, total duration 2606 ms.

## Summary by module

| Module | Source file | Total | Killed | Survived | Mutation score |
|---|---|---:|---:|---:|---:|
| `spectrum-csv` | `services/retrieval/src/spectrum-csv.ts` | 11 | 10 | 1 | 90.9 % |
| `rate-limiter` | `services/gateway/src/rate-limiter.ts` | 7 | 7 | 0 | 100.0 % |
| `export-format` | `services/registry/src/export-format.ts` | 6 | 6 | 0 | 100.0 % |

## Per-mutant log

| ID | Module | Category | Mutation | Outcome | Duration (ms) |
|---|---|---|---|---|---:|
| M01 | `spectrum-csv` | guard-removal | Disable empty-file check (lines.length === 0 -> < 0) | **KILLED** | 149 |
| M02 | `spectrum-csv` | input-normalisation | Disable UTF-8 BOM stripping at start of CSV | **SURVIVED** | 153 |
| M03 | `spectrum-csv` | guard-removal | Disable missing-column validation check | **KILLED** | 162 |
| M04 | `spectrum-csv` | boundary | Relax exact bin count check (!== -> >) | **KILLED** | 164 |
| M05 | `spectrum-csv` | guard-removal | Disable Number.isFinite check on numeric cells | **KILLED** | 157 |
| M06 | `spectrum-csv` | boundary | Allow transit depth === 0 (d > 0 -> d >= 0) | **KILLED** | 155 |
| M07 | `spectrum-csv` | boundary | Allow transit depth === 1 (d < 1 -> d <= 1) | **KILLED** | 150 |
| M08 | `spectrum-csv` | boundary | Allow zero uncertainty (e > 0 -> e >= 0) | **KILLED** | 156 |
| M09 | `spectrum-csv` | operator-flip | Reverse parsed spectrum wavelength sort order | **KILLED** | 134 |
| M10 | `spectrum-csv` | constant-shift | Loosen wavelength grid tolerance 10x (1e-3 -> 1e-2) | **KILLED** | 163 |
| M11 | `spectrum-csv` | value-corruption | Corrupt mapped binIndex (+1 offset) | **KILLED** | 142 |
| M12 | `rate-limiter` | operator-flip | Replace Math.min cap with Math.max in token refill | **KILLED** | 74 |
| M13 | `rate-limiter` | boundary | Change token pass threshold (>= 1 -> > 1) | **KILLED** | 74 |
| M14 | `rate-limiter` | state-update | Skip decrementing token count on allowed request | **KILLED** | 72 |
| M15 | `rate-limiter` | rounding | Round Retry-After down instead of up (Math.ceil -> Math.floor) | **KILLED** | 66 |
| M16 | `rate-limiter` | constant-shift | Slow token refill rate 10x (60_000 -> 600_000) | **KILLED** | 71 |
| M17 | `rate-limiter` | operator-flip | Invert sweep eviction condition (>= capacity -> < capacity) | **KILLED** | 68 |
| M18 | `rate-limiter` | guard-removal | Disable sweep bucket deletion | **KILLED** | 68 |
| M19 | `export-format` | guard-removal | Disable CSV quoting of commas, quotes and newlines | **KILLED** | 69 |
| M20 | `export-format` | escaping | Do not double embedded quotes inside quoted CSV cell | **KILLED** | 68 |
| M21 | `export-format` | format | Use locale String(v) instead of UTC toISOString() for Date cells | **KILLED** | 69 |
| M22 | `export-format` | operator-flip | Invert calibration_report label in CSV export | **KILLED** | 67 |
| M23 | `export-format` | provenance | Blank out modelSha256 in W3C PROV JSON export | **KILLED** | 67 |
| M24 | `export-format` | disclosure | Alter mandatory model-derived method label in CSV | **KILLED** | 72 |
