# Qualitative and quantitative testing: decision record and checklist {.appendix #app:adr-testing}

**Status.** Accepted. Test cycles since 27 November 2026; present documents after the review on 30 December 2026 to 2 January 2027.

**Context.** The platform promises trust. Therefore it must be known which requirements were really checked, by what, and what remains unproven. Automated tests (@@app:adr-tests) answer a part of this. They cannot find a requirement that nobody tested, a page that is correct but misleading, or an error that only a real server shows. The work of one person also needs an order: what is tested first if time is short?

**Decision.** Quantitative and qualitative testing are combined, and the order follows the risks.

- *Scope and order.* The nine project risks are translated into five levels of priority. The first is the main way: sign-in, upload, result, search. The second contains errors that do silent harm: private results, licences, wrong files, manipulated models. Rules fix when testing starts and when it is finished.
- *Traceability.* The 21 stories, the eight non-functional requirements and the assistant are linked to 42 test cases. Each case has a priority, a technique, preconditions, steps, an expected result and a status.
- *Design of cases.* Equivalence classes and boundary values divide the possible files of a spectrum: for example, a transit depth of 0 and of 1 must be refused, one just above 0 accepted. Decision tables order rules with several conditions. For the start of a retrieval, the 20 combinations of model, owner and earlier job lead to five rules. A state diagram describes the life of a job with the events that must be ignored.
- *Measurement.* Scripts collect results, coverage, size and defects, and draw the charts. Six cycles are compared.
- *Qualitative part.* On 16 December, an exploratory session of 35 minutes on the running platform was recorded minute by minute. Five further inspections of earlier findings were written down afterwards and are marked as such. The interface was judged by the ten heuristics of Nielsen, and three tasks were walked through step by step from the point of view of the personas. The test with users is described in @@app:adr-ux.

@@tbl:tq-alt and @@tbl:tq-cyc give the alternatives and the numbers.

:::table tbl:tq-alt Alternatives for the testing

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Only automated tests | Cheap to repeat | Blind for misleading pages and for missing requirements | {{def_live}} of {{def_total}} defects were found on a running system |
| A test management system (TestLink, Jira) | Ready reports | A second place beside the repository, for one person | Cases and defects are files with a history in Git |
| One pass rate for all results | One simple number | Results of different days and systems would be mixed | One run and recorded results are given separately |
| Testing everything equally | No decision needed | Time is missing for the dangerous parts | Order by risk |
| Load test with many computers | Closer to a real crowd | Cost; the free limits of the cloud | Load test on one computer |

:::

:::table tbl:tq-cyc Numbers of the testing

| Measure | Value |
|:--------------------------------------------------|:-----------------------------------------------|
| Checks in one run on {{run_date}} | {{run_checks}} passed, none failed |
| Further results that need a running system | {{stack_checks}} passed; all from 1 and 2 January except 17 dialogues with the real language model (25 and 30 December) |
| Recorded defects | {{def_total}}: 4 critical, 25 high, 24 medium, 11 low |
| Corrected | {{def_fixed}}; the open one is the response time of the assistant (medium) |
| Defects per 1,000 lines of the application | {{def_density}} |
| Gateway under load (15 December, one computer) | 510 requests per second from 40 users at once; 95% within 91 ms |
| Model under load | One or two requests at once: below 1 second; four at once: 1.3 seconds, because they wait |
| Accessibility | {{axe_checks}} automatic checks without a violation |
| Repetition of 100 stored results (1 January, local system) | 600 of 600 medians identical |
| Search over 10,000 results (1 January, local system) | Slowest of 180 answers 24.5 ms |

:::

**What the numbers say.** In @@tbl:tq-cyc, the density of defects can be compared only inside this project. More telling is where defects were found. All four critical ones, among them private data visible after a change of the user, were found by reviews and tests before the first deployment. But the exploratory session found five defects after all automated tests had passed, and the first days in the cloud added others. Where such a case can be repeated without the cloud, a test was written for it.

**Consequences.** *Positive:* for each requirement the evidence or the gap is visible. *Negative:* the documents must be renewed after every change; a script checks their links, but not their sense. *Neutral:* testing methods with a small benefit for this project, such as a graph of causes and effects, were left out.

@@tbl:tq-lim gives the limitations and @@tbl:tq-check the checklist.

:::table tbl:tq-lim Known limitations of the testing

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| The author tests his own work | He overlooks what he takes for granted | Testing by another person |
| NFR-5 and NFR-6 are not verified (NFR-6: both readings in @@app:adr-ux) | Availability and ease of use are open | Report after the period; one more participant |
| The search over 10,000 results and the repetition of 100 results were measured on a local system | The times in the cloud may differ | Run both scripts against the cloud |
| Load tests ran on one computer | Values in the cloud may differ | Load test of the public address |
| The live dialogues, the load tests and the exploratory session are older than the final version | A later change could have altered these results | Repeat them before the final defence |

:::

{{paths}} The detailed documentation is in docs/testing/README.md.

:::table tbl:tq-check Requirements of the criterion Testing

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: workflow; qualitative, quantitative or both | Met | docs/testing/strategy.md | Read |
| Scope, goals, rules for start and end, reasons by risk | Met | The same file, sections 1 and 2 | Read |
| Analysis of the requirements | Met | docs/testing/test-cases.md, section 1 | Compare with @@app:backlog |
| Test cases with conditions, steps, results, priority | Met | The same file: TC-001 to TC-042, four checklists | Follow TC-005 |
| Several metrics | Met | docs/testing/metrics.md | scripts/collect-test-metrics.mjs |
| Findings on usability | Met | docs/testing/qualitative-audit.md; @@app:adr-ux | Read |
| Report with defects, environment, repeated tests | Met | docs/testing/test-report.md | Follow one defect to its correction |
| A professional tool, described | Met | Postman collection, Playwright, k6 | docs/testing/how-to-run.md |
| Git history, instructions, short report | Met | docs/testing | git log docs/testing |
| Maximum: functional, non-functional, usability, exploratory, regression | Met | This record | docs/testing/strategy.md |
| Techniques for the design of tests | Met | test-design.md, state-transitions.md | Read one example |
| Order by risk with a visible effect | Met | strategy.md, section 2 | Critical defects found before the deployment |
| Charts, automatic collection, comparison of cycles | Met | metrics.md: six charts, six cycles | scripts/make-testing-charts.py |
| Exploratory sessions, heuristics, walkthroughs, evidence | Met | qualitative-audit.md: one live session, five written afterwards | Read ET-06 |
| Automated checks of interface, API, load | Met | web/e2e/pages; docs/api/tools/contract-test.mjs; tests/load | npm run test:e2e |
| Run in the pipeline with reports | Met | ci.yml; ci-artifacts.md | Page of a run |
| Comparison of methods and tools, future work | Met | strategy.md, section 3; limitations.md | Read |

:::
