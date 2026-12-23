## Summary of the analysis {#sec:asummary}

The sources and the trials add five problems to P1–P5: neural posteriors can be overconfident (P6), models fail silently on unfamiliar inputs (P7), opacity data make the first run costly (P8), spectrum extraction is a separate step that depends on the reduction pipeline (P9), and the licences of the datasets differ (P10). @@tbl:problems links each problem to a capability of the solution, to an epic and to a key performance indicator (KPI) of section 2.

:::table tbl:problems From problems to requirements

| Problems | What the solution must do | Epic | KPI |
|:-----------|:-----------------------------------------|:---------------------|:-----|
| P1, P2, P3, P8 | Process a batch of spectra on an ordinary processor, about a second per spectrum, without opacity data | EP2 Fast retrieval | K1 |
| P4 | Repeat a retrieval quickly; record which spectrum, reduction and model produced each result | EP2, EP5 | K1 |
| P5 | Store results with provenance and export them in a machine-readable form | EP5 Results registry, EP6 Archive export | K4 |
| P6 | Measure calibration against nested sampling for every model version | EP4 Reliability reporting | K2 |
| P7 | Flag unusual inputs and advise a full retrieval | EP4 | K3 |
| P9 | Optionally extract the spectrum from instrument data | EP3 Signal extraction | – |
| P10 | Register the source and licence of every dataset; refuse restricted export | EP1 Data preparation | – |

:::

In short, classical retrieval is trusted but slow, neural retrieval is fast but not yet trusted, and neither leaves results that an archive can easily reuse. The solution must close all three gaps, with nested sampling as the reference.
