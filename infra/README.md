# infra/

Azure infrastructure as code and the scripts that deploy it. Description, architecture, security, cost and the deployment steps: [docs/cloud](../docs/cloud/README.md); pipeline: [docs/cicd](../docs/cicd/README.md).

| Path | Purpose |
|---|---|
| `foundation.bicep` | Key Vault, Storage, Log Analytics, managed identities and the GitHub OIDC trust; contains role assignments, so it is run once by the owner (`scripts/bootstrap.sh`) |
| `main.bicep`, `modules/` | network, PostgreSQL Flexible Server, Container Apps environment, eleven apps (the platform, the AI assistant, the real-time analytics), four jobs, alerts; run by the pipeline with the Contributor role |
| `scripts/bootstrap.sh` | set-up of a new resource group (providers, group, foundation, secrets into Key Vault — it asks for the Gemini API key of the assistant —, model upload); run again each time the platform is re-created after `teardown.sh` |
| `scripts/deploy.sh` | `plan`, `release` (migrate, apps, verify, rollback), `first`, `verify` |
| `scripts/smoke-test.sh`, `fault-test.sh`, `collect-evidence.sh`, `check-images.sh`, `pick-region.sh`, `teardown.sh` | checks, evidence, region choice, clean-up |
| `scripts/upload-datasets.sh`, `measure-kpi.sh` | benchmark data of KPI K1 / K4 into Blob Storage (container `datasets`), and the measurement on the deployed instance (`docs/cloud`, section KPI measurement) |
| `scripts/test-scripts.sh` | the scripts against a fake `az` (no Azure needed, 99 checks): `bash infra/scripts/test-scripts.sh` |

Check the templates: `bicep build main.bicep && bicep build foundation.bicep` (or `az bicep build -f …`).
