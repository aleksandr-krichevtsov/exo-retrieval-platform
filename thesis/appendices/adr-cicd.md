# CI/CD pipeline: decision record and checklist {.appendix #app:adr-cicd}

**Status.** Accepted. Checks since 5 December 2026, automatic delivery since 14 December, first release in the cloud on 19 December 2026.

**Context.** A paper may cite a value of the platform by its identifier. A faulty release could show another value under the same identifier. A change must therefore be proven before it is delivered, the delivered program must be exactly the proven one, and a bad release must be reversible. All this must work without an operations team.

**Decision.** GitHub Actions runs three workflows for the platform (@@fig:pipeline). A fourth one, *integrity*, checks signatures and hashes (@@app:adr-crypto).

:::figure fig:pipeline cicd-pipeline.png 17cm
Pipeline from a change to the running platform
:::

- *Proof.* After every push to the main branch and for every pull request, nine jobs check the code: style, types, tests with a minimum coverage, the behaviour with a real database, broker and cache, known vulnerabilities of the packages, rules for the containers, and the templates of the cloud. A tenth job for the external analysis by SonarCloud is prepared but skipped, because no access key is set.
- *Images.* Only if all jobs pass, eleven images are built and scanned for known vulnerabilities with an available correction; a serious finding stops the pipeline. From the main branch, the images are then published under the number of the commit.
- *Delivery.* The author sees a list of planned changes and approves it. The database is then migrated, and the new versions start beside the old ones, which serve users until the new ones are ready. A check of all applications and one complete retrieval through the public address follow. If they fail, the previous version is installed again.
- *Observation.* The workflow *uptime* calls the public address on a schedule.

The images are built once. The delivery does not build anything, so what was tested is what runs, and going back means choosing an older number.

**Environments.** Development is Docker Compose on the author's computer, test is the pipeline itself with real services, production is Azure behind the approval. A separate test environment in the cloud would double the cost.

**Secrets.** GitHub stores no password for Azure. It receives a token that is valid for a short time and only for this repository and its production environment or main branch. The password of the database is removed from the stored logs.

@@tbl:ci-alt, @@tbl:ci-runs, @@tbl:ci-lim and @@tbl:ci-check contain the alternatives, selected runs, the limitations and the requirements.

:::table tbl:ci-alt Alternatives for the pipeline

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| GitLab CI, Jenkins, Azure DevOps | Similar functions | A second system beside the repository | GitHub Actions is part of the platform that holds the code and is free for public projects |
| Build again for the release | Independent of a store for images | The delivered program was never tested | Images are identified by the commit |
| Release without approval | Faster | An error reaches users at once | One human decision costs little |
| Two parallel environments (blue/green) | Immediate way back | Double cost | The old version serves until the new one is ready |
| Migration at the start of each service | No separate step | Several services may migrate at once; they would need more rights | One job migrates; if it fails, the running applications do not change |

:::

:::table tbl:ci-runs Selected runs of the pipeline

| Event | Run | What happened |
|:-------------------------------|:-------------------------------|:-------------------------------|
| Failed check runs, 18–19 December | ci 17, 21, 22, 24 | Two on an outdated knowledge file, two on slow browser tests; no image was published |
| First deployment | cd 12, 17, 19, 22 | Four attempts failed on properties of the real cloud and were corrected |
| First complete release | cd 27 | Approval, migration, applications, check: successful |
| Automatic release | cd 32 | Started by a successful check run, delivered after the approval |
| Release of an image that does not exist | cd 33 | Refused by Azure before the migration; the platform kept running |
| Check run of 30 December | ci 34 | All eleven jobs successful, seven artefacts stored |
| Failed check run of 30 December | ci 36 | A new report script did not work with the version of Python in the pipeline; corrected on 31 December |
| Failed check runs of 1 January | ci 39, 40 | A newly reported vulnerability in a package of the database job, and a browser version that does not ask again for a lost file; both corrected the same day |
| Final version, 2 January | ci 42, cd 55 | Commit {{numbers_commit}}: all checks and the release successful |

:::

**Consequences.** *Positive:* there is no manual step between a finished change and the running platform except the approval. *Negative:* even a small change passes all checks before it is released, and the workflows are code that must be maintained. *Neutral:* migrations are not reversed when an older version returns; each one is therefore written so that the previous version still works.

:::table tbl:ci-lim Known limitations of the pipeline

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| The automatic return was tested only with a simulated cloud | Its behaviour in Azure is not proven | Planned test with a faulty image |
| No audit of the packages of the web interface | Known findings do not stop a release | Update the packages, then add the audit |
| The workflow integrity does not block a release | A changed signed file would be reported, but the release would continue | Make it a condition of the job images |
| No automatic performance test | A slower version is not noticed | Lighthouse in the pipeline |
| GitHub starts scheduled runs late or not at all | Few checks of the availability | External monitoring service |

:::

{{paths}} The detailed documentation is in docs/cicd/README.md. The workflows are in .github/workflows.

:::table tbl:ci-check Requirements of the criterion CI/CD

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: diagram, tool, stages, artefacts, environments described | Met | @@fig:pipeline; docs/cicd/README.md | Read |
| Style and format checks | Met | ci.yml, jobs node, web, python, ml, containers | Open a run |
| Build | Met | Jobs node, web, images | Open a run |
| Unit tests; integration and end-to-end tests | Met | Jobs node, web, python, assistant, ml, integration | Open a run |
| Deployment | Met | cd.yml; infra/scripts/deploy.sh | Run cd 32 |
| Starts on push, pull request and by hand | Met | Head of ci.yml | Read |
| Cache for packages | Met | setup-node and setup-python with cache | Read ci.yml |
| Artefacts, none uploaded by hand | Met | Images; reports of tests and coverage, kept for 90 days | Page of a run |
| Stops on errors; readable logs with numbers of tests and results of the linters | Met | Conditions of the job images | Run ci 21 |
| Check after deployment | Met | infra/scripts/smoke-test.sh | Log of cd 32 |
| No secrets in files; security analysis | Met | Key Vault; npm audit, pip-audit, Trivy | ci.yml |
| Maximum 1: advanced delivery | Met | Migration, health check, return to the previous version | deploy.sh; {{infra_checks}} checks with a simulated cloud |
| Maximum 2: containers | Met | Multi-stage images, Docker Compose | docs/containerization |
| Maximum 3: observability of the pipeline | Partly | Summaries and logs of the runs, uptime | No messages to a chat |
| Maximum 4: quality gates | Partly | Minimum coverage of {{gate_range}}, audits | SonarCloud skipped |
| Maximum 5: infrastructure as code | Met | infra; job infra | Open a run |

:::

The criterion asks for at least two of the five directions; directions 1, 2 and 5 are claimed.
