# Status of the requirements {.appendix #app:status}

@@tbl:status compares every user story of @@app:backlog with its acceptance criteria, @@tbl:status-nfr every requirement of @@app:nfr. *Done* means that the story works and its measurable criteria are met; where the solution differs from the wording of a criterion, the last column says so. *Partly* means that a function is missing, *not done* that the work was not started. A criterion with a number counts only if the number was measured. The same stories have the states PASS, PARTIAL and NOT EXECUTED in docs/testing/test-cases.md; there, NFR-5 and NFR-6 are PARTIAL.

:::table tbl:status User stories

| Story | Priority | Status | Result and gap |
|:-------------------------|:---------|:----------|:-----------------------------------------------------|
| US-1.1 Import of ABC with fixed splits | Must | Done | Split by planet instead of by spectrum; the 2,997 official test spectra are not registered, because they are not part of the public release |
| US-1.2 Instrument data in notebooks | Should | Not done | Deferred with EP3 |
| US-1.3 Source and licence of every dataset | Must | Done | An export of restricted data is refused with the terms |
| US-2.1 One spectrum | Must | Done | Median time 0.23 seconds on one core; the posterior is shown as intervals, not as a curve |
| US-2.2 Batch | Must | Done | 1,000 spectra in 4.3 minutes; a batch is a set of up to 1,000 files, not one file |
| US-2.3 Download of samples and plots | Should | Partly | Values as CSV and the provenance as JSON; no samples and no pictures |
| US-2.4 Comparison of two model versions | Could | Not done | Only one trained version exists |
| US-3.1, US-3.2 Extraction model and its use | Should | Not done | Deferred with EP3 |
| US-3.3 Effect of extraction errors | Could | Not done | Deferred with EP3 |
| US-4.1 Calibration report | Must | Partly | The report is part of the project documents; the web page shows only whether a version passed. "Passed" there means that the intervals (H2) and the flag (H3) met their limits; the agreement in temperature (H1) did not |
| US-4.2 Reliability flag | Must | Done | 99.66% flagged, 0.62% false flags; the part on the official test set (K3b) cannot be measured |
| US-4.3 Ensemble against one model | Should | Done | @@tbl:ml-alt |
| US-4.4 Coverage of nested sampling | Must | Done | 82–100% for the 68% interval on spectra without noise |
| US-5.1 Provenance | Must | Done | Incomplete records are refused. 100 of 200 stored results, chosen at random and repeated from their records on a local system, gave the same medians. Spectra uploaded before 2 January name source and pipeline only where the file was known; the others say "not recorded" |
| US-5.2 Search | Must | Done | By identifier, checksum, target, model, flag and value; the slowest of 180 answers over 10,000 results took 24.5 ms on a local system. Not measured in the cloud |
| US-5.3 Stable identifiers | Should | Done | Shared results are frozen. Different from the criterion, a repeated run with the same model returns the same result; only a new model version creates a new one |
| US-5.4 Sign-in and private results | Must | Done | Three roles. The administrator can only view models and datasets; changes, also of roles, are made by the operator with scripts |
| US-6.1 Export | Must | Done | CSV and JSON; 95.5% of 1,000 records ready for publication (K4). Flagged results are marked in the list and in every row, without a separate warning in the window for the export |
| US-6.2 Plots | Should | Partly | Spectrum and intervals; the spectrum of the model is not drawn |
| US-6.3 Public page | Could | Done | The export gives every result a public page with a permanent identifier, without the name of the user |

:::

:::table tbl:status-nfr Non-functional requirements

| ID | Status | Result |
|:-------|:-------------|:-----------------------------------------------------------------------|
| NFR-1 | Met on one core | Median 0.23 seconds (limit 1); at the normal size in the cloud 1.0 second, without a margin |
| NFR-2 | Met | Batch in 4.3 minutes (limit 20) in the cloud with one core; search over 10,000 results in at most 24.5 ms (limit 2 seconds), on a local system |
| NFR-3 | Met | In the repetition of 100 stored results on a local system, all 600 medians were identical and no mandatory field was missing. Identical values were expected, because the random numbers of the model are derived from the spectrum |
| NFR-4 | Met for the public access | Encrypted access, passwords hashed with Argon2id, rights by role. Different from the wording, the traffic between the services is not encrypted; it stays inside a private network |
| NFR-5 | Open | Measured from 9 January 2027 to the final defence |
| NFR-6 | Not verified | Two valid attempts of the three needed (0:28, 1:49). By the wording of the requirement alone, all three people stayed within 3 minutes (2:31, with a failure of the site reported by the participant); this reading was added after the result was known. Since the test, the upload asks for two more entries, source and pipeline |
| NFR-7 | Met | {{axe_checks}} automatic checks without a violation; the main task also by keyboard, in a script |
| NFR-8 | Met | Image without a graphics processor, versions fixed |

:::
