# Cloud: decision record and checklist {.appendix #app:adr-cloud}

**Status.** Accepted. Deployed on 19 December 2026; measured on 24 December 2026.

**Context.** Archives and scientists must reach the platform without installing anything, and the university requires a public address until the final defence. One person operates it and pays for it. No password for the cloud may lie in the repository or in the pipeline. The first plan used a student subscription; it expired on 14 December and could not be renewed, so the platform runs in a personal subscription.

**Decision.** The platform runs in Microsoft Azure, region Sweden Central (@@fig:azure). Container Apps runs eleven applications from the images that the pipeline has tested. The database is a managed PostgreSQL server that is reachable only inside the private network. Blob Storage holds the model file, Key Vault 13 secrets, Log Analytics the logs. Of the applications, only the web server has a public address.

**Infrastructure as code.** Two templates in the language Bicep describe everything. The first creates the secret store, the storage and the identities; it needs the rights of the owner and is run once by hand. The second creates the network, the database and the applications; the pipeline runs it with fewer rights. In this way the pipeline can replace the platform but cannot give itself more rights.

**Secrets.** Twelve secrets are generated directly in Key Vault; the thirteenth is the key of the language model service. The applications receive them by reference and by means of a shared identity, so no secret appears in a template or a log. GitHub proves its own identity with a short-lived token.

**Operation.** Each application has checks for its start and its life; the platform restarts it if they fail. The web server and the gateway can grow to three copies, five other services to two. Four alert rules would send an e-mail; the delivery was not tested. A workflow on GitHub, outside Azure, calls the public address on a schedule and so measures the availability (NFR-5); GitHub starts it less often than planned, so the value is a share of the checks that ran. The platform is not switched off before the final defence.

**Cost.** On the two full days that were read, 20 and 21 December, the platform cost 2.57 and 2.64 US dollars. A credit of 200 dollars covers the first 30 days; afterwards the author pays. The smallest sizes, a daily limit for logs and a script that deletes everything keep the cost low.

@@tbl:cl-alt, @@tbl:cl-res, @@tbl:cl-lim and @@tbl:cl-check contain the alternatives, the measurements, the limitations and the requirements.

:::table tbl:cl-alt Alternatives for the operation

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Kubernetes | Full control | A cluster to operate | Too much work for one person |
| Virtual machine with Docker Compose | Same set-up as at home | Updates and restarts by hand; database not managed | Container Apps does this work |
| Azure Service Bus instead of RabbitMQ | Managed, permanent | Other version of the protocol | The messaging code would have to be rewritten |
| Terraform | Works with many clouds | A state file with secrets to protect | Bicep needs no state file |
| Access key in the pipeline | Simple | Can leak, must be renewed | Short-lived tokens |
| Other providers after the loss of the student subscription | Some free offers | Sleeping services, databases that expire, or a payment card as well | Templates and pipeline already existed for Azure |

:::

:::table tbl:cl-res Measurements in the cloud

| Test | Condition | Result |
|:-------------------------------|:-------------------------------|:-------------------------------|
| K1: 1,000 spectra | One processor core for inference, 24 December | 4.3 minutes (limit 20); 12.4 minutes with the upload |
| K4: records ready for publication | The same run | 95.5% (target 90%); all records valid |
| NFR-1: time of the model | The same run | Median 233 ms, 90% within 244 ms (limit 1,000 ms) |
| The same at the normal size | A quarter of a core, 50 spectra | Median 999.5 ms, 90% within 1,081 ms |
| Restart of catalog and gateway | One request per second, 19 December | 258 of 258 answered; no gap seen |
| Real-time stream | One connection, 19 December | Open for 15.6 minutes without a break |

:::

**What only the real cloud showed.** At least seven faults passed all local tests. Among them were a region that refused new customers, another form of the identity that GitHub presents, and missing rights of the database administrator. The last one was found by the measurement of K1: large answers were cut between a service and the gateway, because the gateway closed each connection. All were corrected and, where possible, covered by a test.

**Consequences.** *Positive:* the platform can be created again from files; only one door is public. *Negative:* monthly cost, and dependence on one provider in the templates. *Neutral:* the images are the same as on the author's computer.

:::table tbl:cl-lim Known limitations of the deployment

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| RabbitMQ and the conversations of the assistant have no permanent storage | A restart loses them | Permanent volume |
| One identity for all applications | A compromised application could read all secrets | One identity for each application |
| Key Vault and storage have public addresses | Protected only by roles, not by the network | Private connections, billed by the hour |
| Traffic inside the environment is not encrypted | An intruder inside could read it | Mutual encryption between applications |
| One copy of most applications; growth not tested under load | No reserve if a copy fails | Two copies of web server and gateway |
| Inference normally has a quarter of a core | No margin to the limit of 1 second | More computing power, higher cost |

:::

{{paths}} The detailed documentation is in docs/cloud/README.md.

:::table tbl:cl-check Requirements of the criterion Cloud

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: deployed, public address | Met | docs/cloud/README.md contains the address | infra/scripts/smoke-test.sh with the address |
| All steps documented | Met | docs/cloud/README.md, "Deployment" | Read |
| A managed service | Met | infra/main.bicep, foundation.bicep | docs/cloud/evidence/azure-resources-2026-12-19.txt |
| Secrets in a store of the cloud | Met | Key Vault; infra/scripts/bootstrap.sh | The evidence file lists names only |
| History, description of the resources | Met | docs/cloud/README.md, "Resources" | git log infra |
| Reachable, network rules | Met | infra/main.bicep; uptime.yml | Runs of the workflow uptime |
| No unnecessary cost during and after the evaluation | Met so far | Smallest sizes; deletion after the final defence with infra/scripts/teardown.sh | cost-analysis-2026-12-18_22.csv |
| Works after a restart; settings outside the code; no outdated services | Met | infra/scripts/fault-test.sh; parameters in infra/main.bicep | Result files of 19 December |
| Maximum: full stack with pipeline | Met | @@app:adr-cicd | cd.yml |
| Two or more managed services | Met | PostgreSQL, Blob Storage, Key Vault, Log Analytics | The evidence file |
| Infrastructure as code | Met | infra: two templates, two modules | Job infra in the pipeline |
| Monitoring, logs | Met | Log Analytics, four alert rules | docs/cloud/evidence/screenshots |
| Restart, growth | Partly | Checks and limits in infra/modules/containerapp.bicep | Restart observed; growth not tested |
| Test of fault tolerance | Met | infra/scripts/fault-test.sh | Two result files of 19 December |
| Roles with few rights | Partly | infra/foundation.bicep | Limited to one group of resources, but not per application |
| Evidence without secrets | Met | docs/cloud/evidence | Ten screenshots, identifiers hidden |
| Scripts for repetition | Met | infra/scripts | test-scripts.sh: {{infra_checks}} checks with a simulated cloud |

:::
