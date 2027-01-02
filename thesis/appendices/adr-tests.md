# Automated tests: decision record and checklist {.appendix #app:adr-tests}

**Status.** Accepted. First tests on 16 November 2026; present strategy and reports since 30 December 2026, present limits since 1 January 2027.

**Context.** The most harmful errors of the platform are silent. A wrong value accepted from a file, a private result shown to another user or a result stored twice looks like normal operation. The risks of the project (@@app:risks) and these errors decide what is tested first. The project has one developer and runs its checks on free computers of GitHub, so the tests must be quick and must not depend on paid services.

**Decision.** The tests form five levels, with many small tests at the bottom and few complete ones at the top.

- *Unit tests* check single rules in seconds, with replacements for the database and other services. Rules for spectrum files and for the results of the model are also checked with generated input: a library (fast-check, Hypothesis) creates many cases and reduces a failing one to its simplest form.
- *Integration tests* start the real services against a real PostgreSQL, RabbitMQ and Redis. Only these can find errors in SQL, access rights and repeated messages.
- *Contract tests* compare the answers of the running services with the OpenAPI file, the messages with their schemas, and an export with the published format.
- *End-to-end tests* follow a complete retrieval through the gateway.
- *Browser tests* follow the main scenarios on a desktop and a phone, against a simulated server. In this way errors such as "too many requests" can be produced at will. The same run checks the accessibility rules on all pages.

**Limits.** Each component has its own minimum coverage, {{gate_range}} of the code. A limit lies a few points below the measured value: close enough that a small module without tests stops the pipeline, but far enough that a harmless change does not. One common average would hide a badly tested component behind a well tested one. (The six services in Node.js and their common package still share one value.) A file that no test loads counts as 0%, so a new service without tests lowers the value: coverage = covered lines / (old lines + new lines). This was proven in a copy of the code. After an untested file had been added, the value fell below the limit and the check failed. Another check stops the pipeline if a new service is missing from the list of measured ones.

**Reports.** Every run stores the results of the tests, the coverage and the report of the browser tests for 90 days, also when it fails. For a failed or repeated browser test, a recording of each step is kept.

**Tests of the tests.** Coverage shows which lines ran, not whether an error would be noticed. Therefore 24 artificial errors were put into three important modules. The tests found {{mutants}}; the remaining one does not change the behaviour. The first attempt had revealed a gap: the rounding of a waiting time was not checked although every line of the module was covered. A trial with the general tool StrykerJS created 199 errors in the compiled code, of which the tests found 139 (70%). It showed further gaps, for example the names of columns in an export. The tool was not added, because its packages contain known vulnerabilities that the pipeline would refuse. On 1 January 2027, 25 unit tests were added for rules of the Node.js services that none had checked, such as the repetition of failed calls. To test them, 23 errors were put into the code by hand; the first version of the tests missed three, the corrected one finds all.

@@tbl:te-num gives the numbers, @@tbl:te-alt the alternatives, @@tbl:te-lim the limitations and @@tbl:te-check the checklist.

:::table tbl:te-num Automated tests and coverage by component

| Component | Tests | Coverage | Minimum |
|:-----------------------------|:-----------------------------|:-------------------|:-------------------|
| Services in Node.js, unit tests | {{node_tests}} | {{node_cov}} of the lines | {{gate_node}} |
| The same with integration tests | {{node_tests}} + {{node_int_tests}} | {{node_cov_int_row}} | {{gate_node_int}} |
| Web interface | {{web_tests}} | {{web_cov}} | {{gate_web}} |
| Browser tests, accessibility included | {{browser_tests}} | – | – |
| Inference | {{inf_tests}} | {{inf_cov}} | {{gate_inf}} |
| Assistant | {{asst_tests}} | {{asst_cov}} | {{gate_asst}} |
| Training code | {{ml_tests}} | {{ml_cov}} | {{gate_ml}} |
| Cryptography | {{crypto_tests}} | {{crypto_cov}} | {{gate_crypto}} |

:::

Further checks in every build: {{db_checks}} of the database rules, {{contract_checks}} of the interface, {{e2e_checks}} of a complete process, {{container_rules}} of the containers and {{infra_checks}} of the deployment scripts; {{dbcloud_checks}} check the set-up of a managed database.

:::table tbl:te-alt Alternatives for the tests

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Mainly end-to-end tests | Close to real use | Slow; the cause of an error is hard to find | Small tests name the faulty rule |
| Simulated database everywhere | Fast | Errors in SQL and access rights stay hidden | Real services found such errors |
| Browser tests against the complete system | Nothing is simulated | Rare errors cannot be produced; many containers for each run | One end-to-end script tests the real chain |
| Jest or the tool c8 for Node.js | Widely used | Additional packages; c8 brought known vulnerabilities (tried) | The test functions of Node.js need no package |
| Cypress | Popular, good display | Changes only the size of the window; no imitation of a touch device | Playwright imitates a phone with touch input |
| Three browser engines | Finds differences between browsers | Three times the work in each run | Planned as a nightly run |

:::

**Consequences.** *Positive:* errors are found within one run, before an image is published. On 18 and 19 December four check runs failed, two because browser tests were too slow for the computers of GitHub and two because of an outdated knowledge file of the assistant; none of them published an image. *Negative:* a simulated server can differ from the real one: five defects, one of them serious, were found only by using the complete system by hand. *Neutral:* in the pipeline a failed browser test is repeated up to twice, because the free computers are sometimes slow; the recording shows such cases.

:::table tbl:te-lim Known limitations of the tests

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| Browser tests use only Chromium | Errors in Safari and Firefox stay unknown | Nightly run with two more engines |
| Tests with stopped services, load tests and artificial errors run only by hand | A new weakness is noticed late | Weekly run |
| The measured coverage of the services depends on the version of Node.js | Version 24 shows about four points more than version 22 for the same tests | All numbers and limits refer to version 22, which the pipeline uses |
| One integration test failed once in 20 runs after a restart of the broker | The cause is unknown; it did not return | Keep the output of every failed run |
| The six services in Node.js share one minimum | A badly tested service can be hidden by the others | One minimum for each service |
| Rows of the export, eviction of old entries and some limits are checked weakly (StrykerJS) | A change there could stay unnoticed | Additional comparisons |

:::

{{paths}} The detailed documentation is in docs/testing/README.md.

:::table tbl:te-check Requirements of the criterion Automated Tests

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: structured set-up, core rules tested | Met | docs/testing/README.md | Read |
| Coverage of at least 70%, with reports | Met | @@tbl:te-num | docs/testing/how-to-run.md |
| Fast, independent, repeatable unit tests; usual and edge cases | Met | Files \*.test.ts in services, test\_\*.py | services/retrieval/src/spectrum-csv.test.ts |
| Integration tests: interface, database, rights | Met | Files \*.int.test.ts in services; db/scripts/verify.sh | Job integration |
| Tests of the interface | Met | web/src, web/e2e | npm run coverage; npm run test:e2e |
| Run in the pipeline, results visible | Met | ci.yml, integrity.yml | Page of any run |
| Strategy, tools, instructions, gaps | Met | docs/testing/strategy.md, limitations.md | Read |
| Names and folders | Met | docs/testing/tools-and-environments.md | Read |
| Maximum: all levels | Met | This record | docs/testing/strategy.md |
| Critical areas, replacements for external services | Met | web/e2e/mock-api.ts; simulated language model in services/assistant/tests | Read |
| Migrations, messages, several services | Met | services/retrieval/src/handlers.test.ts; scripts/resilience.mjs | {{resilience_checks}} checks with stopped services, run by hand |
| Generated input, artificial errors, contracts | Met | spectrum-csv.property.test.ts; scripts/mutation-check.mjs; docs/api/tools/contract-test.mjs | docs/testing/advanced-checks.md |
| Quality gates | Met | Limits in ci.yml | Remove a test and run npm run coverage |
| Reasons, effect on quality, future work | Met | docs/testing/strategy.md, metrics.md | Read |
| Stable runs | Partly | Two runs of 18 December failed on slow browser tests; repetition and longer limits since then. One integration test failed once in 20 local runs | ci runs 21, 22 and 34; docs/testing/evidence/stack-run-2026-12-31.txt |
| Load tests | Met | scripts/load-test-platform.mjs | docs/testing/evidence/load-test-results.md |

:::
