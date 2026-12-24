# How to read the measurement of 24 December 2026

The files `kpi-k1-k4-2026-12-24T10-25-45-326Z.json` and `.md` are kept as `scripts/measure-kpi.mjs` wrote them. This note
corrects one number in them and adds what they do not say.

| Indicator | Result | Target (Business Analysis) | Verdict |
|---|---|---|---|
| **K1** survey turnaround | 4.3 min (258.3 s) for 1,000 spectra; 1,000 of 1,000 jobs stored a result | ≤ 20 min, one CPU core | **met** |
| **K4** publication-ready share | **95.5 %** (955 of 1,000) | ≥ 90 % of the batch | **met** |
| **NFR-1** model time per spectrum | median 233 ms, p90 244 ms at 1.0 vCPU ([log query](nfr1-latency-2026-12-24.txt)) | median ≤ 1 s, one CPU core | **met** |

**K4: why 95.5 % and not the 100 % of the raw file.** Table 2.2 of the Business Analysis counts a record as publishable when
it has the intervals, complete provenance, **the flag "within training domain"** and validates against the schema. The script of
that day counted schema-valid records only (1,000 of 1,000). All 1,000 records were valid and 955 carry the flag, so 955 are
publishable. The script now counts both conditions.

**The 45 records outside the domain.** The input spectra are noisy realisations of held-out spectra. On such inputs the
detector flags 4.89 % (on the unchanged spectra 0.62 %, the figure of KPI K3a; [docs/ml](../../ml/README.md)); 45 of 1,000 is
4.5 %.

**At the normal size (0.25 vCPU, not one CPU core)** the median model time in a run of 50 spectra was 999.5 ms and the p90
1,081 ms: at the 1 s limit, without a margin.

**Not in K1.** The 487 s of uploads (paced by the gateway's rate limit; 3,221 answers 429 were retried during the run).
