## Qualitative and quantitative testing {#sec:adr-testing}

**Context.** Automated tests show that the code does what the author expected. They do not show which requirements are covered or what a user misunderstands.

**Decision.** The strategy starts from the project risks: sign-in and retrieval come first, then private results, licences and manipulation. Thirty requirements are linked to 42 test cases, derived with equivalence classes, boundary values, decision tables and state transitions. Scripts collect the numbers of six test cycles. The qualitative part consists of a 35-minute exploratory session on the running platform, an evaluation by Nielsen's ten heuristics and three walkthroughs.

**Alternatives.** Automated tests alone would be cheaper, but the exploratory session found five defects that all of them had missed. One pass rate for everything was rejected, because some results are from different days.

**Requirements** (@@app:adr-testing)**.** Strategy, cases, metrics, report, load test. On {{run_date}}, {{run_checks}} checks passed in one run and none failed; {{def_fixed}} of {{def_total}} recorded defects are corrected. *Limitation:* the author tested his own work, and the one open defect is the response time of the assistant.
