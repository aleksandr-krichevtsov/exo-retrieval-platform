# Back-end: decision record and checklist {.appendix #app:adr-backend}

**Status.** Accepted. First services on 16 November 2026; caching, alerts and the inference service in its present form since 5 December 2026.

**Context.** A stored result is useful only if one can trust which spectrum, model and data it came from. The back end must therefore check every input, keep private data private, lose no job when a part fails, and show errors to the operator. It is developed by one person, so all services should be built in the same way.

**Decision.** The business services are written in TypeScript with NestJS and have three layers. The controller receives the request, checks its form and the role of the user. The service applies the rules, for example who may see a result. The repository reads and writes the database through the object–relational mapper TypeORM; queries over several tables are written in SQL with parameters, but only inside this layer. The inference service uses Python and FastAPI with the same separation: interface, service and model. The model is hidden behind one interface (ModelBackend), so the trained model and the simple test model can be exchanged by a setting. Code that every service needs is in one package without business rules: logs, metrics, error format, token check, messages and cache.

**Operation.** Every log line is a JSON object with the correlation identifier of the request. In the local set-up, Loki collects the logs, Prometheus the metrics and Jaeger the traces; Grafana shows them together, and 14 alert rules send e-mails to a local test mailbox. The gateway limits each user to 120 requests per minute.

**Cache.** Datasets, parameters, model versions, the wavelength grid and public results are kept in Redis for 60 to 300 seconds. Redis never decides whether an answer is correct: if it is down or needs more than 100 ms, the services read the source instead: their database or the catalog service. @@fig:components draws Redis only at the analytics service; the cache is a second use of the same server by catalog, retrieval and registry.

Alternatives, limitations and requirements are in @@tbl:be-alt, @@tbl:be-lim and @@tbl:be-check.

:::table tbl:be-alt Alternatives for the back end

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Flask for the Python service | Small and well known | Input checks and the description of the interface must be added | FastAPI does both from the same type definitions |
| Separate containers for the interface and the message worker of the model | Each part can be scaled | The model is loaded twice | One process keeps one model in memory; inference uses one core |
| Cache inside each process | No additional server | Copies of a service would give different answers | Redis is shared and an entry can be deleted for all |
| Older versions of the frameworks | No migration work | Known vulnerabilities without a correction | After the change the audit found none |

:::

**Consequences.** *Positive:* the same structure in every service; an error can be followed through all services with one identifier; the platform works without its cache. *Negative:* the shared package must stay free of business rules, otherwise the services become dependent on each other; two languages need two sets of tools. *Neutral:* the simple test model remains in the code; its results are marked as demonstration values in the interface and in every export.

:::table tbl:be-lim Known limitations of the back end

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| Training runs are not managed by the platform, although the topic application promised it | Training is started by scripts; the platform can only show the progress of a run | A service that starts and records training runs |
| SonarCloud needs an access key that is not set | The external code analysis is skipped | Add the key to the repository settings |
| All services use one account of the message broker | A compromised service could read every queue | One account for each service |
| In the cloud, no mail server is connected | A password cannot be reset there | Connect a mail service |

:::

{{paths}} The detailed documentation is in docs/backend/README.md.

:::table tbl:be-check Requirements of the criterion Back-end

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: modern framework | Met | services: NestJS 11, Express; services/inference: FastAPI | services/package.json; requirements.txt |
| Database for the state | Met | @@app:adr-db | db/scripts/verify.sh |
| Object–relational mapper | Met | entities.ts and the repository file of each service | services/catalog/src/catalog.repository.ts |
| Layers | Met | controller, service and repository files in services/retrieval/src | Read one request from controller to repository |
| Design principles (SOLID) | Met | docs/backend/README.md, "Layers and SOLID"; services/inference/model_backend.py | One example for each principle |
| Description of the interface | Met | @@app:adr-api | docs/api/reference |
| Central handling of errors | Met | services/common/src/errors.ts | A request without a token returns 401 in the common format |
| Structured logs | Met | services/common/src/logger.ts; services/inference/observability.py | Log of any service |
| Production deployment | Met | Azure, @@app:adr-cloud | Open the public address |
| Unit tests, at least 70% of the code | Met | {{node_tests}} tests, {{node_cov}} of the lines (Node.js); {{inf_tests}} tests (inference) | npm run coverage in services |
| No paid or vulnerable packages, no secrets in Git | Met | package-lock.json; .env.example | npm audit: 0 findings; pip-audit in the pipeline |
| Checked input, correct codes, JSON, settings outside the code | Met | dto.ts of each service; services/inference/api.py; .env.example | Contract test: {{contract_checks}} checks |
| No fixed answers instead of a real interface | Met | The cloud runs the trained model; the simple model serves only test data with 8 wavelength bins and is marked | MODEL_BACKEND in infra/main.bicep |
| No own cryptography, no teaching libraries, modular code | Met | argon2, jsonwebtoken; one package for each service | services |
| Maximum: pipeline from image to deployment | Met | @@app:adr-cicd | .github/workflows |
| Microservices, released separately | Met | @@app:adr-micro | One image for each service |
| Asynchronous communication | Met | services/common/src/messaging.ts | scripts/resilience.mjs |
| Caching | Met | services/common/src/cache.ts | docs/backend/evidence/redis-down.txt |
| Monitoring | Met | deploy/prometheus, deploy/grafana (local); Azure Monitor | Dashboard on port 3000 |
| Central logs with search | Met | Loki (local), Log Analytics (cloud) | Search for a correlation identifier |
| Tracing of requests | Met locally | services/common/src/tracing.ts | Jaeger, port 16686; not set up in the cloud |
| Alerts | Met | deploy/prometheus/rules.yml; deploy/alertmanager | docs/backend/evidence/alerting.txt |
| Quality gates | Partly | ci.yml: style, tests, coverage, audits | The analysis by SonarCloud is prepared but skipped |

:::
