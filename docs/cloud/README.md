# Cloud (criterion 11)

**Status:** **deployed** on 19 December 2026 in the author's Azure subscription (region Sweden Central, resource group `rg-exo`), public URL **<https://web.jollycoast-059e67f8.swedencentral.azurecontainerapps.io>** for the review window (until 23 December 2026; see [Operating schedule](#operating-schedule)). The first deployment of 18–19 December found six problems that no local test could show; each was fixed in the code and is listed under [Known limitations](#known-limitations), item 1. The evidence of 19 December is in [evidence/](evidence/) (resource inventory, two fault tests, full smoke test, redacted screenshots) and in [docs/cicd](../cicd/README.md#evidence) (pipeline runs). Marks: ✅ = verified by a command listed in "How to check" or by a file in `evidence/`; 🟡 = written from the vendor documentation and not observed; ⚠️ = a known limitation.

Exo Retrieval runs on **Microsoft Azure** as eleven container apps on **Azure Container Apps** (the nine of the platform, the AI assistant and the real-time analytics service), with **Azure Database for PostgreSQL – Flexible Server** (managed database, private network only), **Azure Blob Storage** (the trained model artifact and the benchmark dataset of KPI K1 / K4), **Azure Key Vault** (every secret) and **Azure Monitor / Log Analytics** (logs, metrics, alerts). Everything is created from two Bicep files (`infra/`), images come from the CI pipeline, and releases are made by the CD pipeline ([docs/cicd](../cicd/README.md)). Only the web interface has a public address among the apps (the Key Vault and Storage endpoints are public too, but accept only Entra ID roles; see limitation 4).

## Context

The BA names archives of observatory data as the main stakeholder: they need the platform to be reachable without installing anything, to keep their data in a service that is backed up, and to see who can reach what (NFR availability, security, data protection). The diploma rules require a public URL during the evaluation (11–23 December 2026) and a deployed application at the pre-defense (9 January 2027) and at the final defense (6–9 February 2027, exact date not yet set). The design was made for a student subscription (Azure for Students, 100 USD credit, no card); it expired on 14 December 2026 and could not be renewed (the university e-mail was not confirmed), so the author deploys on a **new Azure subscription with his own card** (Azure free account: 200 USD credit for 30 days, then pay-as-you-go; see [Cost](#cost)). The constraints stay: **nothing runs, and nothing costs money, outside the evaluation windows**, and **no cloud password may exist** that could leak. The platform is therefore deployed for each window and deleted after it (`teardown.sh`), and re-created from the same scripts for the next one ([Operating schedule](#operating-schedule)).

## Claimed → where → how to check

"Check" commands run from the repository root. `bicep` = `bicep build infra/main.bicep` and `bicep build infra/foundation.bicep` (checked here with Bicep CLI 0.49.2: 0 errors, 0 warnings; the CI job `infra` runs the same commands with the Bicep version that `az bicep install` provides on the runner: green on GitHub in runs #9–#15, [docs/cicd evidence](../cicd/evidence/ci-runs-2026-12-18.md)). `fake-az` = `bash infra/scripts/test-scripts.sh` (93 checks, no Azure needed; `Passed: 93  Failed: 0`; in Git Bash on Windows the four checks against a local HTTPS server are skipped: `Passed: 89  Failed: 0  Skipped: 4`).

### Minimum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| At least one component deployed with a public URL | ✅ | `web` container app, external ingress, HTTPS with the platform certificate, HTTP redirected (`infra/main.bicep`, module `web`); URL above | `bash infra/scripts/smoke-test.sh https://web.jollycoast-059e67f8.swedencentral.azurecontainerapps.io` (`Passed: 9  Failed: 0`; full run with an end-to-end retrieval job: [smoke-test-2026-12-19.txt](evidence/smoke-test-2026-12-19.txt), `Passed: 10  Failed: 0`) |
| Documentation of all deployment steps | ✅ | section [Deployment](#deployment) below; every step is a command in `infra/scripts/` | read it; `fake-az` runs the scripted steps |
| At least one managed service | ✅ | PostgreSQL Flexible Server (`postgres` in `infra/main.bicep`), Blob Storage, Key Vault, Log Analytics (`infra/foundation.bicep`) | `bicep`; running: [azure-resources-2026-12-19.txt](evidence/azure-resources-2026-12-19.txt) (PostgreSQL 16, B1ms, public access Disabled; Key Vault RBAC; Storage without shared key) |
| Secrets in a cloud-native store | ✅ | Key Vault with RBAC (running: the apps' secrets are Key Vault references, listed by name in [azure-resources-2026-12-19.txt](evidence/azure-resources-2026-12-19.txt)); apps read **Key Vault references** with a managed identity; the pipeline reads one secret and masks it | no real secret is in any file; the only literals are throw-away test values (`ci.yml` test database and JWT secret, the password of the probe user in `fault-test.sh`); `fake-az` ("no secret value appears on any command line or in the output", "the saved log does not contain the password") |
| Git history and description of architecture and resources | ✅ | this document, [diagram](diagrams/azure-architecture.svg), [resource table](#resources) | `git log -- infra docs/cloud` |
| Reachable during evaluation, firewall / network settings documented | ✅ | [Network](#network) (only `web` is public; database has no public endpoint: [screenshot](evidence/screenshots/azure-postgres-networking.png), private access through the virtual network); [uptime workflow](../../.github/workflows/uptime.yml) checks the URL every 30 min | Actions → `uptime` (runs #16–#18 on 19 December green, [docs/cicd evidence](../cicd/evidence/ci-runs-2026-12-19.md)) |
| No unnecessary paid resources | ✅ (design) / ⚠️ (bill checked once) | [Cost](#cost): fixed 32 GB database disk, daily log cap, no registry, no gateway, one region, `teardown.sh` | `bash infra/scripts/teardown.sh` after each evaluation window ([Operating schedule](#operating-schedule)); Cost Management on 19 December 2026 showed USD 0.08 accumulated for the account ([screenshot](evidence/screenshots/azure-cost-analysis.png)); the bill of the whole window is read again before the teardown |

### Maximum requirements

| Claimed | State | Where | How to check |
|---|---|---|---|
| Full stack in containers + CI/CD | ✅ | eleven apps from the images built by CI, all `Healthy` ([azure-resources-2026-12-19.txt](evidence/azure-resources-2026-12-19.txt), [screenshot](evidence/screenshots/azure-container-apps-list.png)); `.github/workflows/cd.yml` | [docs/cicd](../cicd/README.md) |
| At least two managed services | ✅ (template) | PostgreSQL Flexible Server (database), Blob Storage (model artifact; benchmark dataset), Key Vault (secrets), Log Analytics / Azure Monitor | `bicep` |
| Infrastructure as code | ✅ | `infra/foundation.bicep`, `infra/main.bicep`, `infra/modules/*.bicep` | `bicep` |
| Cloud-native monitoring and logging | ✅ | Log Analytics (container logs, PostgreSQL logs and metrics), four Azure Monitor alert rules (created and enabled), optional budget | [Monitoring](#monitoring-and-alerts); screenshots [log query](evidence/screenshots/azure-log-analytics-query.png), [alert rules](evidence/screenshots/azure-alert-rules.png) |
| Auto-restart and scaling | ✅ (restart observed) / 🟡 (scaling not load-tested) | startup and liveness probes on every app, readiness probes on the seven services that need the database, the model, the broker or their knowledge base; HTTP scale rules (web ≤ 3, gateway ≤ 3, database-using services and analytics ≤ 2; the assistant stays at one replica, limitation 14) | `bicep`; [Fault tolerance](#fault-tolerance) |
| Basic fault-tolerance test | ✅ | `infra/scripts/fault-test.sh`; a failed release that does not touch the live service: CD run #33 ([docs/cicd](../cicd/README.md#evidence)) | results of 19 December: [catalog](evidence/fault-test-catalog-2026-12-19.txt), [gateway](evidence/fault-test-gateway-2026-12-19.txt); section [Fault tolerance](#fault-tolerance) |
| IAM with least privilege | ⚠️ partly (see [Security](#security-and-identity)) | two managed identities, role assignments in `infra/foundation.bicep`; the deployment identity cannot assign roles | [Security](#security-and-identity) |
| Cost and security documentation | ✅ | sections [Cost](#cost) and [Security](#security-and-identity) | read them |
| Screenshots (redacted) | ✅ | ten screenshots of 19 December 2026, see [Evidence](#evidence) | `evidence/screenshots/` |
| Scripts for full reproducibility | ✅ | `infra/scripts/{bootstrap,deploy,smoke-test,fault-test,collect-evidence,teardown,pick-region,check-images,upload-datasets,measure-kpi}.sh`; database setup `db/cloud/setup.mjs` | `fake-az`; `bash db/cloud/test-cloud-setup.sh` (17 checks on a PostgreSQL whose administrator is not a superuser and whose schema `public` belongs to `azure_pg_admin`, as on Azure) |

### Penalties of the rubric

| Penalty | State | Why |
|---|---|---|
| URL not reachable | ✅ (review window) | reachable since 19 December 2026; uptime workflow and alerts watch it; between the evaluation windows the platform is deleted on purpose (limitation 16) |
| No managed service | ✅ | four are used |
| Cloud set-up not described | ✅ | this document |
| Credentials in the repository | ✅ | no real credential: secrets are generated into Key Vault by `bootstrap.sh`; `.gitignore` already excludes `secrets/` and `.env`; the one value passed to Bicep is read at run time and masked; only throw-away test values appear in `ci.yml` and `fault-test.sh` |
| Legacy services | ✅ | Container Apps and Flexible Server are current; no classic cloud services, no VMs |
| Fails after a restart | ✅ | `fault-test.sh` on 19 December: `catalog` and `gateway` restarted and healthy again, smoke test 9/9 after each |
| Hard-coded local paths, no environment variables | ✅ | all settings are parameters (`infra/main.bicep` params, repository variables); the `web` image takes its upstream from the environment (`web/nginx.conf` template, tested by `web/scripts/test-nginx-template.sh`, 16 checks) |
| Wasted resources | ✅ (design) | see [Cost](#cost) |

## Architecture

![Azure architecture](diagrams/azure-architecture.svg)

*Figure 1 – Resources in one resource group. Source: [azure-architecture.dot](diagrams/azure-architecture.dot).*

### Resources

| Resource | Name pattern | Why | Layer |
|---|---|---|---|
| Resource group | `rg-exo` | one unit to deploy into, to give a role on, and to delete | by `bootstrap.sh` |
| Key Vault (RBAC mode, soft delete 7 days, no purge protection) | `kv-exo-<hash>` | all secrets | foundation |
| Storage account (no shared key, no public blob access, TLS 1.2) + containers `models`, `datasets` | `stexo<hash>` | `models`: the model artifact `surrogate-abc-v1.npz`, downloaded by `inference` with its identity and checked against `MODEL_SHA256`; `datasets`: the 1,000 held-out ABC spectra of the [KPI measurement](#kpi-measurement-on-the-deployed-instance-k1-k4) (CC BY 4.0), with their SHA-256 as blob metadata | foundation |
| Log Analytics workspace (30 days, 1 GB/day cap) | `log-exo-<hash>` | logs and metrics | foundation |
| Managed identity `id-exo-app` | | the apps read Key Vault secrets and the model blob | foundation |
| Managed identity `id-exo-deploy` + four federated credentials (two subjects, each in the name-based and the immutable form) | | GitHub Actions deploys without a stored password | foundation |
| Virtual network, two subnets, network security group | `vnet-exo` | apps in `snet-apps`, database in `snet-db` | main |
| Private DNS zone + link | `psql-exo-<hash>.private.postgres.database.azure.com` | name resolution of the private database | main |
| PostgreSQL Flexible Server 16, Burstable `Standard_B1ms`, 32 GB fixed, 7-day backup, private access only | `psql-exo-<hash>` | managed database (service 1) | main |
| Container Apps environment (workload profile Consumption) | `cae-exo` | runs the apps and jobs | main |
| Container apps: `web` (public), `gateway`, `identity`, `catalog`, `retrieval`, `registry`, `inference`, `rabbitmq`, `redis` | same | the platform | main |
| Container apps `analytics` and `assistant` | same | real-time analytics ([docs/realtime-analytics](../realtime-analytics/README.md)) and the AI assistant ([docs/ai-assistant](../ai-assistant/README.md)); both behind the gateway, no public address | main |
| Container Apps jobs: `exo-dbinit`, `exo-migrate`, `exo-seed`, `exo-promote` | same | database set-up, migrations, seed, account promotion | main |
| Action group + 4 metric alert rules (+ optional budget) | `ag-exo-owner`, `alert-exo-*` | e-mail on failure | main |

Each app has 0.25 vCPU / 0.5 GiB, except RabbitMQ (0.5 vCPU / 1 GiB): 3.0 vCPU and 6 GiB at the minimum of one replica each (eleven apps). The size of `inference` is a parameter (`inferenceCpu` in `main.bicep`, repository variable `EXO_INFERENCE_CPU`: 0.25, 0.5, 0.75 or 1.0 vCPU, memory twice the vCPU in GiB); KPI K1 is defined for at most one CPU core, and the measurement records the size it ran on. Every 0.25 vCPU more adds 21,600 vCPU-s and 43,200 GiB-s per day [C].

### Network

* Only `web` has an external ingress (HTTPS, platform-managed certificate; plain HTTP is redirected). Every other app has an **internal** ingress: it can be reached only from inside the environment, by name (`http://gateway`, `http://catalog` …). RabbitMQ and Redis have internal TCP ingress.
* The database sits in its own delegated subnet with `publicNetworkAccess: Disabled`; its network security group admits port 5432 only from the apps' subnet and denies other traffic from the virtual network.
* Key Vault and Storage have public endpoints, protected by Entra ID roles (no keys, no access policies). ⚠️ A private endpoint for each would remove the public endpoint, but costs money every hour and is outside the free amounts; see [Known limitations](#known-limitations).
* Outbound: the apps reach the internet through the environment (not restricted). Only the assistant uses it on purpose: it calls the Google Gemini API over HTTPS with the key from Key Vault.

### Deployment sequence (why two layers and two stages)

1. `foundation.bicep` creates the secret store, the storage and the identities. It contains **role assignments**, which need the Owner role, so the author runs it once by hand (`bootstrap.sh`).
2. `main.bicep` is run by the pipeline with the **Contributor** role, which cannot assign roles: the pipeline can create and replace resources in this one resource group, but cannot give itself or anybody else more rights.
3. Within `main.bicep`, stage 1 (`deployApps=false`) creates the network, the database, the environment and the jobs. The jobs then prepare the database (roles, migrations, seed) and only then stage 2 starts the apps. Later releases repeat: stage 1 with the new image tag → migrate job → apps.

## Deployment

All commands are run in a shell with the Azure CLI (Azure Cloud Shell works), `node` and `gh` optional, from a clone of the repository. Steps 1–2 are done once.

1. **Azure account.** Create an Azure account ([Azure free account](https://azure.microsoft.com/free/): phone, a credit or debit card, 200 USD credit for 30 days; do **not** move to pay-as-you-go while the credit lasts) — or use an existing pay-as-you-go subscription. (The design was first written for Azure for Students; any subscription where the author is Owner works.) In the shell: `az login`.
2. **Region.** `bash infra/scripts/pick-region.sh` lists the regions where Container Apps and PostgreSQL B1ms are both offered to this subscription. Use the first that works: `export EXO_LOCATION=<region>`. A listed region may still refuse a new subscription (`RequestDisallowedByAzure: The selected region is currently not accepting new customers`, seen for `westeurope` on 18 December 2026): delete the empty group (`az group delete -n rg-exo --yes`) and run `bootstrap.sh` with the next region; the platform runs in `swedencentral`.
3. **Foundation, secrets, model.** `bash infra/scripts/bootstrap.sh`. It registers the resource providers, creates the group, deploys `foundation.bicep`, generates the twelve random secrets **directly into Key Vault** and asks for the Gemini API key of the assistant (typing is not shown; or `EXO_GEMINI_KEY_FILE=<file>`), which it stores as the thirteenth (never printed; each value passes through a temporary file with mode 600, which is emptied and deleted), uploads the model artifact and prints the GitHub settings.
4. **GitHub settings** (printed by the script): three secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`; variables `EXO_RG`, `EXO_MODEL_SHA256` (the pipeline does nothing without it), `EXO_ALERT_EMAIL` (optional `EXO_BUDGET`, `EXO_PG_SSLMODE`); the environment `production` with the author as required reviewer.
5. **Images public.** CI pushes the images to GitHub Container Registry as private packages. Make each of the twelve `exo-*` packages the cloud pulls public (all except `exo-node-base`, which is only a build base; package page → Package settings → Change visibility), then `bash infra/scripts/check-images.sh sha-<12 characters of the commit>` must print `all images can be pulled anonymously`. (Container Apps pulls without any registry password.)
6. **First deployment.** Actions → `cd` → Run workflow → `image_tag = sha-<12 characters>`, `first_deployment = true`. After approval it creates everything, sets up the database, loads the seed and checks the result. By hand: set `EXO_RG`, `EXO_MODEL_SHA256`, `EXO_ALERT_EMAIL` in the shell, then `bash infra/scripts/deploy.sh first sha-<…>`.
7. **First account.** Open the public URL, register. Then give it the administrator role: `az containerapp job update -g rg-exo -n exo-promote --set-env-vars PROMOTE_EMAIL=<e-mail> PROMOTE_ROLE=admin` and `az containerapp job start -g rg-exo -n exo-promote`. (The three demo accounts of the development seed are deliberately **not** loaded in the cloud: their password hash is public in the repository.)
8. **Uptime.** Set the repository variable `EXO_PUBLIC_URL` to the address printed by the run; the `uptime` workflow then checks it every 30 minutes.
9. **Benchmark data and KPI measurement** (once, after the first deployment): see [KPI measurement on the deployed instance](#kpi-measurement-on-the-deployed-instance-k1-k4).
10. **Later releases** need no manual step: a green CI run on `main` starts `cd`, which waits for the approval. A manual run with an older tag is the manual rollback.
11. **After each evaluation window:** `bash infra/scripts/teardown.sh` (see [Operating schedule](#operating-schedule)).

## Secrets

* All thirteen secrets live in Key Vault: the database administrator and the six role passwords, `jwt-secret`, `internal-token`, `rabbitmq-password`, `redis-password`, `analytics-anon-salt` (the salt with which the analytics service makes user identifiers anonymous) and `gemini-api-key`. The first twelve are random (24 bytes, hexadecimal); the Gemini key is the author's own key from Google AI Studio, typed into `bootstrap.sh` (or read from a file) and stored without being shown. All are created only when missing, so a re-run never rotates them; a new Gemini key is written with `az keyvault secret set --vault-name <vault> -n gemini-api-key --file <file>` and used from the assistant's next restart.
* An app declares a **Key Vault reference** (`keyVaultUrl` + the identity); Container Apps fetches the value with the managed identity and hands it to the container as an environment variable (`secretRef`). The services already understood `NAME` as well as `NAME_FILE` and expand `${NAME}` inside `*_URL` variables (`services/common/src/secrets.ts`), so the database URL is `postgres://identity_app:${DB_PASSWORD}@<host>:5432/exo` in the template and the password never appears in a template, a log or `az containerapp show`.
* The only value that passes through the pipeline is the database administrator password for the `main.bicep` parameter. The script reads it from Key Vault, masks it in the log (`::add-mask::`), and gives it to Azure CLI through a temporary file with mode 600, not on a command line (`fake-az` checks that it appears nowhere in the recorded calls or the output).
* Secrets can be changed by writing a new Key Vault secret version; the apps pick it up at their next restart. Rotating the six role passwords also needs the `exo-dbinit` job (it sets the passwords again).

## Security and identity

| Identity | Can | Cannot |
|---|---|---|
| `id-exo-app` (all apps and jobs) | read secrets of **this** vault (Key Vault Secrets User); read blobs of **this** storage account (Storage Blob Data Reader) | write secrets or blobs, touch any other resource |
| `id-exo-deploy` (GitHub Actions, through OIDC) | Contributor on **this resource group** only; read secrets of this vault; write blobs of this storage account (a new model version) | assign roles (Contributor cannot), act on other groups or the subscription, be used from any other repository, branch or environment than the two named in its federated credentials |
| the author (bootstrap) | write secrets and blobs (Key Vault Secrets Officer, Storage Blob Data Contributor) | — (the creator of a student subscription is expected to be its Owner, which the one-time role assignments need: to be seen in the portal) |

* **Scope of the roles is coarse.** One identity (`id-exo-app`) is attached to every app and job, including the public `web`, and its secret-reading role covers the whole vault, so a compromised container could read all thirteen secrets (the Gemini key included); the deployment identity likewise can read all secrets and is a Contributor on the whole group. The roles are limited to one vault, one storage account and one resource group, not per app or per secret. Per-app identities with per-secret role assignments are the tighter design and are not built (limitation 11).
* **The approval gate exists in GitHub, not in Azure.** The `main`-branch federated credential gives the same rights as the environment one to any workflow that runs on `main` without the environment (the `plan` job uses it); the protection is the review of what is pushed to `main`.
* **OIDC federation** (`infra/foundation.bicep`): the trust is for the subject `repo:<owner>/<repo>:environment:production` (deployment job, after approval) and `repo:<owner>/<repo>:ref:refs/heads/main` (plan job), and for the same two subjects in GitHub's immutable form `repo:<owner>@<owner id>/<repo>@<repo id>:...`, which GitHub presents by default for repositories created after 15 July 2026 (this one; seen at the first deployment, 18 December 2026); `bootstrap.sh` reads the two IDs from the GitHub API or takes `EXO_GITHUB_SUBJECT`; issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`. A pull request from a fork or another branch cannot obtain a token.
* Role definition IDs in the template were checked against Microsoft Learn (Contributor, Key Vault Secrets User/Officer, Storage Blob Data Reader/Contributor).
* **In transit:** HTTPS for the public address; TLS to PostgreSQL (`PGSSLMODE=require`: encrypted and, with the Node driver, verified against the system trust store; observed on 19 December 2026: with the default `require` the migrations and every database-using service connect, so the managed server's certificate passed the check); Blob Storage over HTTPS with TLS 1.2 minimum. Traffic between apps inside the environment is plain HTTP/TCP in a private network (see limitations).
* **At rest:** managed disks of the database and Storage are encrypted by the platform (default, not configured by us).
* **Application level** (unchanged from the other criteria): JWT, role checks, rate limit at the gateway, internal endpoints not routed by the gateway ([docs/cryptography](../cryptography/README.md)).
* **Model integrity:** `inference` refuses to start unless the downloaded model has exactly the SHA-256 pinned in `MODEL_SHA256` (`services/inference/artifact_store.py`, 17 tests, including a wrong file, a wrong host, a too-large file and a missing pin).

## Monitoring and alerts

* **Logs.** Every container writes JSON to stdout; the Container Apps environment ships it to the Log Analytics workspace (30 days, 1 GB/day cap, which limits how fast the logging bill can grow). PostgreSQL logs and metrics are shipped by a diagnostic setting. Example query (also run by `collect-evidence.sh`): `ContainerAppConsoleLogs_CL | where TimeGenerated > ago(1h) | summarize count() by ContainerAppName_s`.
* **Metrics and alert rules** (e-mail through one action group): web 5xx responses > 5 in 5 minutes; gateway without a running replica for 5 minutes; PostgreSQL CPU > 80 % for 15 minutes; PostgreSQL storage > 80 %. The four rules were created by the deployment and are enabled ([screenshot](evidence/screenshots/azure-alert-rules.png)); none was triggered on purpose, so the delivery of an alert e-mail is not observed.
* **Platform self-healing:** a failing liveness probe restarts the container; for the seven services with a readiness probe, a failing probe takes the replica out of the traffic. Probes use the `/health/live` and `/health/ready` endpoints that the services already had (readiness includes the database; for the assistant, a loaded knowledge base). `web`, `gateway`, RabbitMQ and Redis have startup and liveness probes only (the gateway's `/health/ready` route exists but is not used by the template).
* **Outside view:** the `uptime` workflow.

## Fault tolerance

What is built in: single-revision mode (a new revision receives traffic only when ready; a failed release leaves the previous one serving), probes, restart by the platform, HTTP autoscaling, the database backup (7 days), and automatic rollback in the pipeline ([CI/CD](../cicd/README.md#rollback)).

**Test** (`infra/scripts/fault-test.sh <app>`): registers a throw-away probe user, restarts the latest revision of the chosen app (`az containerapp revision restart`) ten seconds after the start, while one authenticated request per second goes through the public address for 150 s; it prints the number of probes, failures, the longest outage, waits until the revision is healthy again and runs the smoke test. It is a **restart / self-healing test** of a single replica (most apps run one replica), not a test of redundancy. Run it for `catalog` (a database-using service behind the gateway) and `gateway` (the single entry to the API), and save the output:

```bash
bash infra/scripts/fault-test.sh catalog | tee docs/cloud/evidence/fault-test-catalog-$(date -u +%F).txt
bash infra/scripts/fault-test.sh gateway | tee docs/cloud/evidence/fault-test-gateway-$(date -u +%F).txt
```

**Expectation, stated before measuring** (so the result can contradict it): with one replica per app a restart is a short outage of that app (seconds to about a minute); the platform brings it back without human action; no platform data is lost because that state is in PostgreSQL (the assistant's conversations are the exception, limitation 14). A second test, a deliberately bad release, is in [docs/cicd](../cicd/README.md#evidence). ⚠️ Restarting RabbitMQ loses queued messages (its data are not persistent, see limitations); jobs that were queued stay `queued` and have to be started again.

**Result (19 December 2026).** Both restarts happened inside the test (a new replica was created at 09:27:54 UTC for `catalog` and at 09:33:15 UTC for `gateway`, inside the probing period of each test; `az containerapp replica list`), the platform brought the app back without human action, and the smoke test passed 9/9 afterwards. **The expectation was contradicted:** no probe failed (`catalog` 128 of 128, `gateway` 130 of 130 answered 200 at one probe per second), so no outage was seen at this resolution. Why the restart caused no visible gap was not investigated; the result is reported as observed and is not claimed for every restart. Files: [fault-test-catalog-2026-12-19.txt](evidence/fault-test-catalog-2026-12-19.txt), [fault-test-gateway-2026-12-19.txt](evidence/fault-test-gateway-2026-12-19.txt).

Not tested and not claimed: zone or region failure, database failover (high availability is off to stay within the free amounts).

## Cost

Numbers are from Microsoft pages (linked) or my own arithmetic (marked [C]). The unit prices of Container Apps below are from a Microsoft Tech Community post (Central US, pay-as-you-go, 30 May 2025) because the Azure price page could not be read in an automated way; prices differ by region and change, so the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/) and Cost Management in the portal are the reference for the real bill.

| Item | Free amount or price (source) | Our use |
|---|---|---|
| Account credit | Azure free account: 200 USD credit to be used within the first 30 days; "We'll never charge you unless you decide to move to pay-as-you-go pricing" ([Azure free account FAQ](https://azure.microsoft.com/free/free-account-faq)) | covers the review window and the pre-defense if the account is created on 18 December 2026 (credit until about 17 January 2027) [C] |
| Container Apps, Consumption | free per subscription and month: 180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests ([Microsoft Learn, Container Apps billing](https://learn.microsoft.com/azure/container-apps/billing)); beyond that about 0.000024 USD per vCPU-second while a replica is active, 0.000003 USD per vCPU-second while it is idle, 0.000003 USD per GiB-second of memory ([Understanding idle usage in Azure Container Apps](https://techcommunity.microsoft.com/blog/appsonazureblog/understanding-idle-usage-in-azure-container-apps/4419197)) | 3.0 vCPU and 6 GiB at one replica each: 259,200 vCPU-s and 518,400 GiB-s per day [C]. **About 2.3 USD per day if every replica is billed as idle and about 7.8 USD per day if every replica is billed as active** [C]; the real share of idle time is seen only in Cost Management. The free monthly amount covers less than a day of the stack. This is the **main cost**. |
| PostgreSQL Flexible Server | Azure free account: 750 hours a month of Burstable B1MS, 32 GB storage and 32 GB backup, for 12 months ([Microsoft Learn](https://learn.microsoft.com/azure/postgresql/flexible-server/how-to-deploy-on-azure-free-account)) | one B1ms server, 32 GB fixed disk, backup 7 days: inside the free amount [C] |
| Key Vault, Storage, Log Analytics, private DNS, alerts | not all in the free list | small: thirteen secrets, one 16 MB model blob and one benchmark archive (0.5 MB); logs capped at 1 GB/day. Real amount: Cost Management |
| Gemini API (assistant) | billed by Google, not Azure | the author's own key; its free quota limits the assistant (limitation 17) |
| Registry | — | none: images are public on GitHub |

**Expected total** [C]: review window 18–23 December (6 days) about 14–47 USD and pre-defense (about 3 days) about 7–23 USD, both inside the 200 USD credit; the final defense (about 3 days, after the credit has expired) about 7–23 USD on pay-as-you-go, plus the small items. Every additional day in which the platform runs adds 2.3–7.8 USD.

**Guards.** (1) While the free account has not been moved to pay-as-you-go, Microsoft charges nothing: when the credit or the 30 days end, the subscription is disabled. The move is made on purpose only before the final defense. (2) `EXO_BUDGET` creates a monthly budget with e-mails at 50 %, 80 % and a forecast of 100 % (🟡: not every offer supports budgets; leave it at 0 if the deployment is refused); set it before the move to pay-as-you-go. (3) All resources carry the tags `project` and `purpose=diploma-demo`. (4) `bash infra/scripts/teardown.sh` deletes the whole resource group and purges the soft-deleted Key Vault; after it, nothing remains that can be billed (check: `az group exists -n rg-exo` prints `false`).

## Operating schedule

The platform runs only while it is evaluated, and is deleted in between. Re-creating it is the reproducibility the rubric asks for: the same scripts, no manual resource.

| Window | Up | Down | Paid from |
|---|---|---|---|
| Expert review of the stage-4 criteria | from the first deployment (18 December 2026) | after 23 December 2026 | credit |
| Pre-defense (9 January 2027) | 2–3 days before | after the pre-defense | credit |
| Final defense (6–9 February 2027, date to be set) | 2–3 days before | after the defense | pay-as-you-go |

**Re-creating it for a window** (about one hour, most of it waiting): `bash infra/scripts/bootstrap.sh` (a new vault, new random secrets, the Gemini key asked again, the model uploaded again) → in GitHub, replace the secret `AZURE_CLIENT_ID` by the value printed (the deployment identity is new) → Actions → `cd` with `first_deployment = true` → register and promote the first account → set `EXO_PUBLIC_URL` to the new address (🟡 the address contains a name that Azure generates for each new Container Apps environment, so it is expected to change) → `bash infra/scripts/upload-datasets.sh` if the KPI measurement is repeated. Accounts and results of the previous window are not kept (the database is deleted with the group).

**Deviation from the Business Analysis (NFR-5).** NFR-5 asks for ≥ 99 % availability per month from the pre-defense until the final defense, measured by an external monitor. The platform is deliberately **not** kept running between the two defenses, to avoid about a month of pay-as-you-go cost, so NFR-5 is **not met** in that period; it is up for each evaluation and each defense, and the `uptime` workflow records the windows. This was the author's decision on 18 December 2026; the explanatory note states it as a deviation with this reason.

## How to check the public URL

For an expert, without credentials:

```bash
bash infra/scripts/smoke-test.sh https://web.jollycoast-059e67f8.swedencentral.azurecontainerapps.io     # 9 checks, no account needed
```

or in a browser: open the URL; `/healthz` answers `ok`; the interface offers registration. The smoke test also checks that the assistant and the analytics service answer through the gateway (their public API descriptions) and that the analytics stream refuses a request without a token. The end-to-end path (upload a spectrum, retrieval job through RabbitMQ and the model service, result with provenance) is `SMOKE_FULL=1 bash infra/scripts/smoke-test.sh <url>`; it registers one throw-away account. Which URL is current and when it is expected to be up is stated in the e-mail to the expert; the `uptime` workflow shows the history.

## KPI measurement on the deployed instance (K1, K4)

The Business Analysis (Table 2.2) defines two indicators that can only be measured on the running platform, and the experiment protocol of the ML stage assigns their measurement to this stage. **Status: 🟡 not yet measured.** A first attempt on 19 December 2026 (inference at 0.25 vCPU) finished 505 of the 1,000 jobs in the 60-minute limit of the script at that time (read from its console output); it then stopped on a dropped connection before writing its file, so no evidence file exists and no K1 or K4 value is claimed. The script now saves the result as soon as K1 is known and retries dropped connections; the measurement is repeated before the platform is deleted.

| KPI | What is measured | Target |
|---|---|---|
| K1 Survey turnaround | wall-clock time from sending the batch request with 1,000 in-distribution held-out spectra to the first poll that shows every job finished (poll every 2 s); uploads are not part of it | ≤ 20 min, every job stored a result |
| K4 Publication-ready share | after the researcher shares the results (US-5.4), a curator exports them as JSON; share of the 1,000 spectra whose exported record validates against the published schema [`docs/api/export/export-record.schema.json`](../api/export/export-record.schema.json) (parameters with 68 % and 95 % intervals, complete provenance, the flag "within training domain") | ≥ 90 % of the batch |

**Input.** `ml/scripts/export_heldout_csv.py` takes 1,000 spectra, chosen with a fixed seed, from the held-out split with nested-sampling posteriors (the K2 set of 2,202 spectra), as the same noisy realisations that the K2 evaluation used (generator seed `heldout_noisy_realisation` of `ml/configs/protocol.json`); [`docs/ml/examples/abc_heldout_planet_4.csv`](../ml/examples/abc_heldout_planet_4.csv) is one of these files, byte for byte. It writes them as platform CSV files with a manifest (ABC id and SHA-256 of every file, licence and attribution) and packs them into a reproducible archive. Checked on 12 December 2026 with the processed data listed in `docs/ml/data-manifest.json` (`dataset.npz` SHA-256 `d9f38794…8058`): 1,000 files, 1,678,864 bytes, every file on the 52-bin grid of the database seed; archive `abc-heldout-1000.tar.gz` of 508,899 bytes, SHA-256 `d39aa451543c9b632a05467975c38687aaf164d55a364047a49c1e8d54536298`, the same in two runs. `upload-datasets.sh` puts the archive into the container `datasets` with its SHA-256 as metadata; `measure-kpi.sh` downloads it, checks the SHA-256 and runs `scripts/measure-kpi.mjs`, which also checks every file against the manifest before the run.

**Steps** (after the first deployment; `foundation.bicep` with the container `datasets` must have been deployed, so run `bootstrap.sh` again once if the first run was before this change):

1. Curator account: register a second account on the public URL, then `az containerapp job update -g rg-exo -n exo-promote --set-env-vars PROMOTE_EMAIL=<e-mail> PROMOTE_ROLE=curator` and `az containerapp job start -g rg-exo -n exo-promote`.
2. Data: `python ml/scripts/export_heldout_csv.py --processed <folder with dataset.npz> --out <folder> --n 1000 --archive`, then `bash infra/scripts/upload-datasets.sh <folder>/abc-heldout-1000.tar.gz`.
3. Measurement: `EXO_CURATOR_EMAIL=<curator e-mail> bash infra/scripts/measure-kpi.sh` (asks for the curator password; about 10 min of uploads paced by the gateway's rate limit, the batch, then about 10 min of sharing).
4. Commit the two files it writes to `docs/cloud/evidence/` (`kpi-k1-k4-<time>.json`, `.md`). They hold counts, times, the archive SHA-256, the model version and the vCPU of `inference`; no token, password or e-mail address. The files are written as soon as K1 is known and again after K4; if the run stops on an error, they keep what was measured and name the error. The script waits for the batch for at most 180 min (`--timeout-min`); a dropped connection is retried for requests that are safe to repeat (reads, sharing), never for uploads, the batch request or the export.

**What the result means.** The run registers a new researcher account, so every result of that account belongs to the batch. Failed jobs count against both indicators; a record refused by the export or rejected by the schema counts against K4. A miss is reported as it is: the evidence file is the result, whatever it shows.

## Decisions

| Decision | Alternatives | Reason |
|---|---|---|
| **Azure Container Apps** for the eleven services | App Service for Containers; AKS; virtual machine with Compose | serverless containers with built-in HTTPS, internal DNS, probes, scaling and Key Vault references; no cluster to operate; AKS is far more than a diploma needs; a VM would be "legacy" in the rubric |
| **Bicep**, two layers | Terraform; one template; portal clicks | native to Azure, no state file to protect, the compiler checks the resource schemas; two layers so the pipeline never needs the Owner role |
| **PostgreSQL Flexible Server, private** | PostgreSQL in a container with a disk; Azure SQL | the platform already uses PostgreSQL 16 (no change to code or migrations); managed backups; free for students |
| RabbitMQ and Redis **as containers** | Azure Service Bus; Azure Cache for Redis | Service Bus speaks AMQP 1.0, the services use AMQP 0.9.1 (a rewrite of the messaging layer); Azure Cache for Redis has no free amount. Both are internal; Redis is a cache; RabbitMQ is ephemeral (limitation). Licences of both images: [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) |
| **Blob Storage** for the model artifact, fetched with the managed identity | model baked in the image only | a model version is an artifact of the registry, separate from code; verified by SHA-256 before loading |
| Secrets as **Key Vault references** (environment variables) | secret volume files (`NAME_FILE`) | files would also work with the code, but the file permissions of mounted secrets for non-root users could not be confirmed from the documentation; environment variables from references are the documented basic path |
| **OIDC** with a managed identity | service principal with a client secret in GitHub | no secret to store or rotate |
| Public GHCR images | Azure Container Registry | no registry password anywhere; the repository is public by the diploma rules; the price is one manual visibility change per package |
| Two scripts layers (`deploy.sh` used by CD and by hand) | logic in the workflow YAML | the same code runs in the pipeline and on the author's machine and is tested with a fake `az` |
| Demo accounts not seeded in the cloud | load the development seed | their password hash is public |
| After the student subscription expired (14 December 2026): a **new Azure subscription** with the author's card, deployed only for the evaluation windows | Render, Railway, Google Cloud, a VPS | the templates, the pipeline (OIDC) and the 91 script checks are written for Azure; any other host would mean rewriting the infrastructure code and the deployment pipeline days before the evaluation. Render's free web services sleep after 15 minutes without traffic and its free PostgreSQL expires after 30 days; Railway and Google Cloud also need a card; a VPS would replace the managed services by containers on one machine. The rubric accepts any provider; the choice is about risk and time |
| The AI assistant and the analytics service are **apps of the same environment** | separate hosting; leaving them out of the cloud | they are part of the platform (criteria 6 and 9) and use its gateway, broker and cache; the same template, identity and secret handling apply |

## Known limitations

1. ⚠️ **What only the real cloud showed (first deployment, 18–19 December 2026).** Six problems passed every local check and were found by the first runs on Azure; each was fixed in the code: (a) the region `westeurope` refused new customers although the pre-flight check listed it (`pick-region.sh` now prints how to retry; the deployment uses `swedencentral`); (b) GitHub presented the immutable OIDC subject, so the federated credentials now trust both forms (`foundation.bicep`); (c) on Azure the schema `public` belongs to `azure_pg_admin`, so the database set-up grants the rights it needs (`db/cloud/setup.mjs`, test imitates it); (d) a TCP ingress refused a `null` property (`modules/containerapp.bicep` leaves it out); (e) TCP apps (RabbitMQ, Redis) are reached by app name, not by the internal HTTP name; (f) the ingress refuses HTTP/1.0 with 426, so nginx speaks HTTP/1.1 to the gateway (`web/nginx.conf`, test checks the version). The certificate of the managed database passed the `require` check (no `EXO_PG_SSLMODE=no-verify` needed). Deployment time, quotas and the behaviour under load are known only for this one deployment.
2. ⚠️ **RabbitMQ has no persistent storage.** A restart empties the queues. Documented for the demo; a durable volume (Azure Files) or a managed broker is the production path.
3. ⚠️ **Password reset by e-mail does not work in the cloud demo**: no SMTP relay is configured, so the identity service answers 503 on that endpoint (as it does locally without the mail catcher).
4. ⚠️ **Key Vault and Storage are reachable from the internet** (authorised only by Entra ID roles). Private endpoints would cost per hour.
5. ⚠️ **Inside the environment, service-to-service traffic is not encrypted** (HTTP). Container Apps can enforce mutual TLS between apps; not enabled, not tested.
6. ⚠️ **Single replica per app at the minimum.** In the fault tests of 19 December a restart of `catalog` or `gateway` caused no failed probe (one per second), but that is one observation, not a guarantee; there is no second replica to take over if a replica fails during a request. Two replicas of web and gateway would add redundancy and double their share of the cost.
7. ⚠️ **Database connections:** each Node service opens up to 10 connections per replica; a B1ms server allows a limited number of connections (the exact value is not confirmed here). At most 8 replicas of the four database-using services run, and pools open connections only when needed.
8. ⚠️ **Only redistributable data are in object storage.** Blob Storage holds the model artifact and the benchmark dataset of K1 / K4 (1,000 held-out ABC spectra, CC BY 4.0). The training data are not uploaded: the Kaggle ADC data (CC BY-NC 4.0, competition rules) may not be redistributed, and the ABC training set is not needed at run time. Spectra uploaded by users and the results are rows in PostgreSQL, not blobs.
9. ⚠️ **Client address and rate limit:** `TRUST_PROXY=uniquelocal` assumes that the Container Apps ingress and nginx have private addresses; if the first hop shares an address, all visitors would share one rate-limit bucket. Not checked in the first deployment (it needs requests from several outside addresses).
10. ⚠️ **Database migrations are forward-only.** A rollback restores the previous *images*; it does not undo a migration. Migrations are written to be compatible with the previous version for one release (expand, then contract).

11. ⚠️ **Least privilege is coarse** (one identity for all apps, vault-wide secret access, group-wide Contributor): see [Security and identity](#security-and-identity).
12. **Gateway address in `web`.** nginx resolves the gateway by its full internal name (`gateway.internal.<environment domain>`) because it does not use the search domain of the container; observed on 19 December 2026: the name resolves and `/api` reaches the gateway (smoke test 9/9, after the HTTP/1.1 fix of item 1).
13. ⚠️ **Scripts in Git Bash on Windows.** There `az` and `node` are Windows programs, so every file the scripts give them (templates, the parameter file, secrets, the model, the benchmark archive and folder) is converted with `cygpath -w` (`azpath` in `infra/scripts/lib.sh`). This is tested with a stand-in `cygpath` on Linux; on the author's Windows computer (Git Bash, 12 December 2026) the real `cygpath -w` gave the expected Windows path in the same test. Whether the Windows `az` accepts every converted path is still not observed: the first deployment was run from Azure Cloud Shell.

14. ⚠️ **The assistant keeps its conversations in the container.** Its SQLite file (`DATA_DIR`) is not on a persistent volume: a restart or a new revision starts with no stored conversations, and only one replica may run (two replicas would each have their own file). A persistent volume (Azure Files) would remove this and costs money; the knowledge base itself is in the image and is not lost.
15. ⚠️ **HTTP requests through the Container Apps ingress end after 240 seconds** ([Microsoft Learn, ingress](https://learn.microsoft.com/azure/container-apps/ingress)). The analytics stream is a long-lived request: the web page reconnects by itself when the stream ends (docs/realtime-analytics). Observed on 19 December 2026: one stream stayed open for 15.6 minutes without a reconnect (browser developer tools: a single request, still receiving; status badge Live throughout; screenshots [start](evidence/screenshots/analytics-stream-start.png), [15 min](evidence/screenshots/analytics-stream-15min.png)), so in this run the stream was not cut at 240 s. Why the limit did not apply was not investigated; the reconnect stays as the safeguard. The assistant's answers end within the gateway's 60-second limit.
16. ⚠️ **Not running between the evaluation windows**, so the BA requirement NFR-5 is not met between the pre-defense and the final defense (see [Operating schedule](#operating-schedule)); the public address is expected to change at each re-creation.
17. ⚠️ **The Gemini quota of the author's key** limits the assistant (requests per minute and per day set by Google); when it is used up the assistant answers from its knowledge base only, as it does without a key (docs/ai-assistant).

## Evidence

Made on 19 December 2026 in the review deployment from Azure Cloud Shell, while the platform ran the images `sha-e57291f356fc` (the releases later that day changed the evidence script, documents and the assistant's knowledge snapshot). Subscription and tenant IDs, object IDs and e-mail addresses are redacted (`<guid>`, `<email>`, grey boxes); resource names are kept.

| File | What it shows | How it was made |
|---|---|---|
| [azure-resources-2026-12-19.txt](evidence/azure-resources-2026-12-19.txt) | every resource of `rg-exo`; eleven apps with image tag, size and scale limits, all revisions `Healthy`; four jobs; Key Vault references by name; PostgreSQL (16, B1ms, public access Disabled, 7-day backup); Key Vault RBAC; Storage without shared key; role assignments; alert rules; log lines per app | `bash infra/scripts/collect-evidence.sh` |
| [fault-test-catalog-2026-12-19.txt](evidence/fault-test-catalog-2026-12-19.txt), [fault-test-gateway-2026-12-19.txt](evidence/fault-test-gateway-2026-12-19.txt) | restart of one app under one probe per second; recovery; smoke test afterwards | `bash infra/scripts/fault-test.sh <app>`, see [Fault tolerance](#fault-tolerance) |
| [smoke-test-2026-12-19.txt](evidence/smoke-test-2026-12-19.txt) | the nine public checks and the end-to-end retrieval job through the public URL (job finished in 8.8 s, provenance names `surrogate-maf5-0.1.0`) | `SMOKE_FULL=1 bash infra/scripts/smoke-test.sh <url>` |
| [screenshots/](evidence/screenshots/) | resource group overview; Container Apps list; PostgreSQL networking (private access); Key Vault access control; Log Analytics query; alert rules; cost analysis; the application; the analytics stream at the start and after 15.6 minutes | portal and browser, redacted before saving |

Still to be added: `kpi-k1-k4-<time>.json` / `.md` ([KPI measurement](#kpi-measurement-on-the-deployed-instance-k1-k4)).

## Use of AI tools

Claude (Anthropic) wrote the templates, scripts and this text in sessions with the author; the author chose the cloud (Azure for Students first, then, after it expired, a new Azure subscription with his own card), the service list, the constraints and the operating schedule (running only in the evaluation windows, accepting the NFR-5 deviation), runs every Azure command, owns the subscription and presses every approval. Facts about Azure were read from Microsoft Learn pages at the time of writing (references above); statements that could not be confirmed are marked 🟡 or listed under limitations.
