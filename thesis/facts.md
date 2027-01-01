# Facts quoted by the thesis

Code of the pre-defence: tag `predefense-freeze`, commit `0132053`. Written on 1 January 2027 by session F1.

**Not final.** The code was corrected on 2 January 2027 (formulas, US-5.1, US-5.2, US-6.3, account deletion). After the new tag
the values are measured again and this page is written again.

**Column "File"** is the last commit that changed the source file. `F1` means the file is added or changed by the
commit that brings this page (after the tag: documents, evidence, screenshots, the measuring and documentation scripts and the assistant's corpus; no application code).

## 1. Values of `numbers.json`

The commit on which a number was measured is named in its source.

| Name | Value | Source | File |
|---|---|---|---|
| `node_tests` | 155 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027); one of them is skipped on Windows without python3 | F1 |
| `node_cov` | 78.5% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): unit tests, lines | F1 |
| `node_int_tests` | 17 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): 172 tests with the integration tests, 155 without | F1 |
| `node_cov_int` | 87.5% | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): 6,207 of 7,091 lines | F1 |
| `node_cov_int_row` | 87.5% | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): the same value, for the table of the appendix | F1 |
| `web_tests` | 131 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027) | F1 |
| `web_cov` | 96% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): 95.8% of the lines of web/src; docs/testing/test-report.md section 1.1: a folder whose path has a space gives 95.6% | F1 |
| `browser_tests` | 129 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): Playwright, 3 skipped | F1 |
| `axe_checks` | 68 | web/e2e/accessibility.spec.ts: 17 pages x 2 themes x 2 devices, part of browser_tests | 6dde734 |
| `inf_tests` | 94 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027) | F1 |
| `inf_cov` | 93% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): statements and branches | F1 |
| `asst_tests` | 161 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027) | F1 |
| `asst_cov` | 91% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): statements | F1 |
| `ml_tests` | 14 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): the 14 exo_ml tests in ml/tests, part of the suite ML pipeline (with the exporter and the sync check 20) | F1 |
| `ml_cov` | 92% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): statements and branches of exo_ml | F1 |
| `python_cov` | 91–93% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): inference 93%, assistant 91%, ml 92% | F1 |
| `crypto_tests` | 205 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027) | F1 |
| `crypto_cov` | 97% | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): statements and branches | F1 |
| `gate_range` | 75% to 94% | .github/workflows/ci.yml and integrity.yml (commit 0132053) | 9320ed0 |
| `gate_node` | 75% | ci.yml, job node (commit 0132053) | 9320ed0 |
| `gate_node_int` | 84% | ci.yml, job integration (commit 0132053) | 9320ed0 |
| `gate_web` | 88% | web/package.json, script coverage (commit 0132053) | 3691975 |
| `gate_inf` | 88% | services/inference/.coveragerc (commit 0132053) | c1e95d8 |
| `gate_asst` | 86% | services/assistant/.coveragerc (commit 0132053) | c1e95d8 |
| `gate_ml` | 88% | ml/.coveragerc (commit 0132053) | c1e95d8 |
| `gate_crypto` | 94% | integrity.yml (commit 0132053) | c1e95d8 |
| `mutants` | 23 of 24 | docs/testing/evidence/mutation-results.md (1 January 2027, Node 22, commit 0132053) | F1 |
| `db_checks` | 40 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): db/scripts/verify.sh 40 passed, 0 failed | F1 |
| `contract_checks` | 103 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027) | F1 |
| `e2e_checks` | 28 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): scripts/e2e.sh | F1 |
| `resilience_checks` | 11 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): scripts/resilience.mjs | F1, b77bc5b |
| `infra_checks` | 99 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): infra/scripts/test-scripts.sh | F1 |
| `container_rules` | 148 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): scripts/check-containers.mjs (the suite also counts the pinned images as one check) | F1, d419809 |
| `dbcloud_checks` | 17 | docs/testing/evidence/stack-run-2027-01-01.txt (commit 0132053, 1 January 2027): db/cloud/test-cloud-setup.sh | F1 |
| `cont_sizes` | 9.9 to 126.4 MiB | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): compressed content size of 11 images, web to assistant | F1 |
| `cont_sizes_raw` | 14.3 to 385.6 MiB | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): uncompressed size of the same images | F1 |
| `cont_inf_size` | 88 MiB | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): exo/inference 88.3 MiB compressed, with NumPy and the model file | F1 |
| `cont_build_cold` | 99 seconds | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): 98.8 s, all images without a cache | F1 |
| `cont_build_change` | 6 seconds | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): 6.1 s after a change of one line in catalog | F1 |
| `cont_start` | 40 seconds | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): 40.0 s until all containers of the test set-up were healthy (inference with the stub backend) | F1 |
| `cont_start_n` | 13 | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): containers of the test set-up | F1 |
| `cont_idle` | 915 MiB | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): sum of the 13 containers 60 s after the traffic (inference with the stub backend, without the trained model) | F1 |
| `cont_stop` | 5.1 seconds | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3): none was killed | F1 |
| `cont_date` | 1 January | docs/containerization/evidence/container-metrics-2027-01-01.md (commit 0132053, 1 January 2027, the author's computer, Docker 29.1.3) | F1 |
| `scan_date` | 1 January | docs/containerization/evidence/trivy-scan-2027-01-01.md (commit 0132053): 11 of 11 images without a fixable HIGH or CRITICAL finding | F1 |
| `kb_docs` | 89 | docs/ai-assistant/evidence/retrieval-eval-local.md (corpus of 1 January 2027, committed after the tag): 82 documents of the repository and 7 articles | F1 |
| `kb_pages` | 624 | docs/ai-assistant/evidence/retrieval-eval-local.md (corpus of 1 January 2027, committed after the tag); 2,000 characters of text count as one page | F1 |
| `kb_recall` | 62% | docs/ai-assistant/evidence/retrieval-eval-local.md (corpus of 1 January 2027, committed after the tag): recall@5 of the hybrid search 0.617 (CI gate 0.60) | F1 |
| `kb_recall_word` | 67% | docs/ai-assistant/evidence/retrieval-eval-local.md (corpus of 1 January 2027, committed after the tag): recall@5 of the keyword search alone 0.667 | F1 |
| `kb_offtopic` | 95% | docs/ai-assistant/evidence/retrieval-eval-local.md (corpus of 1 January 2027, committed after the tag): 20 questions; chosen limit 0.44, the default limit 0.45 gives the same share | F1 |
| `run_checks` | 1,115 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027): passed in one run of 12 suites, 0 failed, 3 skipped | F1 |
| `run_date` | 1 January 2027 | docs/testing/evidence/test-run-2027-01-01.md (commit 0132053, Linux, Node.js 22.24, Python 3.12, 1 January 2027) | F1 |
| `stack_checks` | 457 | docs/testing/test-report.md, section 1.2: results of 13 suites that need a running system; 12 from 1 January, the live Gemini dialogs from 25 and 30 December | F1 |
| `def_total` | 64 | docs/testing/evidence/defects-and-cycles.json: 4 critical, 25 high, 24 medium, 11 low | F1 |
| `def_fixed` | 63 | docs/testing/evidence/defects-and-cycles.json; open: DEF-031 | F1 |
| `def_live` | 19 | docs/testing/evidence/defects-and-cycles.json: discovery phase Live API/Runtime | F1 |
| `def_density` | 1.92 | docs/testing/metrics.md: 64 defects per 33.3 thousand non-empty lines of the application (computed) | F1 |

## 2. Other numbers of the text

Each row was checked by script: the figures are in the named file.

### Data and models

| Value | Meaning | Source | File |
|---|---|---|---|
| 105,703 | cleaned ABC transit spectra (91,081 Level-2 + 14,622 level1_only), 52 bins | `docs/ml/README.md` | 83df6bf |
| 91,392; 21,988 | ABC Level-2 instances; those with a nested-sampling retrieval | `docs/ml/data.md` | 83df6bf |
| 5,539 | star-planet configurations shared by the 91,392 instances | `docs/ml/README.md` | 83df6bf |
| 2,997 | official test set that is not in the public release | `docs/ml/README.md` | 83df6bf |
| 3,529 | independent check: unseen planet configurations with nested sampling | `docs/ml/README.md` | 83df6bf |
| 2,202 | held-out spectra with nested sampling used for K2 | `docs/ml/README.md` | 83df6bf |
| 0.43–0.65σ; 2.89σ | ensemble of 5 flows against nested sampling: gases; temperature | `docs/ml/README.md` | 83df6bf |
| 99.66% | unusual inputs flagged (combined benchmark, 4,389 of 4,404) | `docs/ml/README.md` | 83df6bf |
| 0.62% | false flags on ordinary spectra | `docs/cloud/evidence/kpi-reading-2026-12-24.md` | 6251415 |
| 82–100% | coverage of the 68% interval of nested sampling on clean spectra, per parameter 81.7% to 99.8% | `docs/ml/README.md` | 83df6bf |
| 0.18 s | median inference per spectrum, one CPU thread (180.87 ms) | `docs/ml/README.md` | 83df6bf |

### Cloud and KPI

| Value | Meaning | Source | File |
|---|---|---|---|
| 4.3 min | K1: 1,000 spectra in the cloud, inference at 1.0 vCPU (258.3 s), 24 December | `docs/cloud/evidence/kpi-k1-k4-2026-12-24T10-25-45-326Z.md` | 6251415 |
| 95.5% | K4: publication-ready share, 24 December (corrected reading) | `docs/cloud/evidence/kpi-reading-2026-12-24.md` | 6251415 |
| 233 ms | NFR-1: median model time at 1.0 vCPU | `docs/cloud/evidence/kpi-reading-2026-12-24.md` | 6251415 |
| 1.0 s | median model time at the normal size, 0.25 vCPU (999.5 ms, p90 1,081 ms) | `docs/cloud/README.md` | 6132656 |
| about 2.60 USD | cost of one day, 20 and 21 December (2.57 and 2.64) | `docs/cloud/README.md` | 6132656 |
| about 17 January | end of the starting credit (expected) | `docs/cloud/README.md` | 6132656 |
| 7 of 74 | scheduled uptime checks that GitHub started, 20–22 December (about 37 hours) | `docs/cloud/README.md` | 6132656 |

### Usability (26 December)

| Value | Meaning | Source | File |
|---|---|---|---|
| 0:28, 1:49, 2:31 | time to the first result; P1's 2:31 includes a failure of the site | `docs/ux/research/findings.md` | 889403b |
| 2 of 3 | valid attempts: NFR-6 not verified by the rule fixed before the test | `docs/ux/research/findings.md` | 889403b |
| 6.0 and 5.3 | mean ease of task 1 and task 2 (scale 1 to 7) | `docs/ux/research/findings.md` | 889403b |

### Assistant

| Value | Meaning | Source | File |
|---|---|---|---|
| 60 and 20 | retrieval questions with a known passage; questions outside the subject | `docs/ai-assistant/evidence/retrieval-eval-local.md` | F1 |
| 15 of 15; 14 dialogues | live dialogues of 25 December | `docs/ai-assistant/evidence/dialogs-gemini.md` | 9b95399 |
| 6.0–30.3 s; 8 of 12 | time of the 12 model answers; how many took more than 10 s | `docs/ai-assistant/README.md` | F1 |
| 12 users, 36 questions, 2.8 s, 13.0 s | load test of 15 December: p50 2.80 s, p95 13.03 s, 12 answers without a model | `docs/ai-assistant/README.md` | F1 |
| 10.3 s and 5.9 s | two picture dialogues, 30 December | `docs/ai-assistant/README.md` | F1 |

### Containers

| Value | Meaning | Source | File |
|---|---|---|---|
| 19 | containers of the full Compose stack | `docs/containerization/README.md` | F1 |
| 7,104 MiB | sum of the memory limits of all 19 | `docs/containerization/README.md` | F1 |
| 4 GB, 2 cores; 8 GB, 4 cores | minimum computer; advised for full load | `docs/containerization/README.md` | F1 |
| 14 | secrets mounted as files in production Compose | `docs/containerization/README.md` | F1 |
| 24 | base, third-party and scanner image references fixed by digest | `docs/containerization/README.md` | F1 |
| 66 (18 + 36 + 12) | fixable findings before the fixes of R3: Debian, unused npm tool, busybox (the sum is computed) | `docs/containerization/README.md` | F1 |
| 11 of 11 | images without a fixable HIGH or CRITICAL finding, 1 January | `docs/containerization/evidence/trivy-scan-2027-01-01.md` | F1 |
| 79 of 79 | recorded measurements and checks of the container metrics that passed, 1 January | `docs/containerization/evidence/container-metrics-2027-01-01.md` | F1 |
| 632.7 → 665.6 MiB compressed; 2105.9 → 2068.6 MiB uncompressed | sum of the same 8 images before (b3ccb14) and after (computed from the table) | `docs/containerization/README.md` | F1 |

### Tests

| Value | Meaning | Source | File |
|---|---|---|---|
| 600 of 600 | medians identical when 100 of 200 stored results were run again from their records (NFR-3), local stack, 1 January | `docs/testing/evidence/reproducibility-2027-01-01.json` | F1 |
| 42 | structured test cases TC-001 to TC-042 | `docs/testing/test-cases.md` | F1 |
| 15 / 10 / 5 | PASS / PARTIAL / NOT EXECUTED of the 30 requirements (21 stories, 8 NFR, assistant) | `docs/testing/test-cases.md` | F1 |
| 20 | combinations of the decision table for starting a retrieval | `docs/testing/test-design.md` | 961b47f |
| 199; 139 (70%) | StrykerJS trial: errors made, errors found (69.85%) | `docs/testing/advanced-checks.md` | 961b47f |
| 23 of 23 | errors put by hand into the code covered by the 25 new unit tests | `docs/testing/evidence/hand-made-faults-2027-01-01.txt` | 292cc0b |
| 510 requests/s; 91 ms | gateway, 40 users at once, one computer, 15 December (509.5; p95 91.27 ms) | `docs/testing/evidence/load-test-results.md` | 984a25f |
| below 1 s; 1.3 s | model under load, 15 December: one or two requests at once (p50 322 and 648 ms); four at once (p50 1,306 ms) | `docs/testing/evidence/load-test-results.md` | 984a25f |
| 35 minutes | exploratory session on the running platform, 16 December | `docs/testing/qualitative-audit.md` | a3556e9 |

### Pipeline

| Value | Meaning | Source | File |
|---|---|---|---|
| cd 12, 17, 19, 22, 27, 32, 33 | four failed first deployments, first release, automatic release, refused bad release | `docs/cicd/evidence/ci-runs-2026-12-19.md` | d291ad9 |
| ci 17, 21, 22, 24 | failed check runs of 18–19 December | `docs/cicd/evidence/ci-runs-2026-12-19.md` | d291ad9 |
| ci 34; ci 36 | all 11 jobs green on 30 December; failed run of the same day | `docs/cicd/README.md` | F1 |

## 3. Runs on GitHub for the tag

Read from the public GitHub API on 1 January 2027, all on `0132053`: `ci` #41 success, `integrity` #34 success,
`cd` #54 success.

## 4. Not covered here

Numbers that the thesis takes from literature (for example retrieval times, the planned number of Ariel
targets and its launch year) are supported by the references of the thesis, not by this repository.
