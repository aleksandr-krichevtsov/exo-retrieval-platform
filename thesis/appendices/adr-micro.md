# Microservices: decision record and checklist {.appendix #app:adr-micro}

**Status.** Accepted. First version on 15 November 2026, changed after the review of the expert, present form since 4 December 2026.

**Context.** The parts of the platform differ in data, users and load. Sign-in is many small requests; a batch keeps retrieval and inference busy for minutes; the registry grows with every result and must be the only place that can write shared results (BG1). The model needs Python, the business rules are written in TypeScript. Work must survive the restart of any part.

**First version and review.** In the first version, retrieval called the model directly and kept waiting jobs in its memory. After a restart they were lost. The expert recommended 8 of 10 points and named the reasons: only synchronous communication, minimal logging and some services without tests. The architecture was therefore changed between 30 November and 4 December: jobs and results move through RabbitMQ, logs and traces are collected centrally, and every service has tests.

**Decision.** Each service covers one domain (bounded context): identity (accounts), catalog (datasets, licences, models), retrieval (spectra, jobs), registry (results, exports). Inference runs the model and owns no data. Analytics and the assistant were added later. Every service has its own code and image; the four that own data also have their own database schema and role. A gateway is the only entrance.

The work of a retrieval is a chain of messages without a central coordinator (@@fig:messages). Commands go to one queue; events are published to every queue that subscribed. Each service reacts to events and announces its own. If the registry refuses a result, it says so in an event, and retrieval marks the job as failed. This is a saga by choreography: three steps with one compensation.

**Safety of messages.** In retrieval and the registry, a message is stored in the same transaction as the change that causes it and sent afterwards (outbox). Both also store the numbers of handled messages (inbox), so a second delivery has no effect. Inference has no database: it derives the numbers of its answers from the request, so that a repeated answer is recognised. A message that cannot be handled returns after 5 seconds; after the fifth attempt it goes to a separate queue for the operator, and the job fails with a reason. A running job without an answer for 15 minutes fails as well.

**Direct calls** remain where an answer is needed at once, for example whether a model may be used. Each has a time limit and repeats reading calls with growing pauses. After five failures in a row, a circuit breaker stops calling the service for 15 seconds, so that a broken service is not flooded and the caller answers immediately. At most ten calls to one service run at the same time. In the retrieval process no chain of direct calls contains more than three services. The assistant is an exception: it asks the platform through the gateway, so its chain has four steps (gateway, assistant, gateway, registry).

@@tbl:ms-alt gives the alternatives, @@tbl:ms-lim the limitations and @@tbl:ms-check the checklist.

:::table tbl:ms-alt Alternatives for the architecture

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| One application with modules | Simplest to build and operate | A large batch slows every request; the model needs a second process anyway | Different load and languages |
| One service for each table | Very small services | Many calls, no real borders | The domains are the natural borders |
| Direct calls to the model with a list of jobs in memory (first version) | Few parts | Jobs lost after a restart | Replaced after the review |
| Kafka | Messages can be read again; high throughput | No delayed repetition or separate queue for failed messages out of the box | Single jobs with retries matter more here |
| Azure Service Bus | No broker to operate | Other protocol version; cannot run on the author's computer | RabbitMQ is the same everywhere |
| Central coordinator | The whole process is visible in one place | One more service with its own state | Three steps are clear without it |
| Message sent directly after saving | Simpler | A crash between the two steps loses the message | The outbox joins both |

:::

**Consequences.** *Positive:* a job survives the restart of each part; heavy work never blocks a web request; more copies of inference can be started without a change. *Negative:* more parts to operate, and two places to look for an error. *Neutral:* for some milliseconds a stored result belongs to a job that is still shown as running.

:::table tbl:ms-lim Known limitations of the architecture

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| One broker without a second copy | If it stops, jobs wait | Cluster or managed broker |
| In the cloud, the broker has no permanent storage | A restart there loses waiting messages; their jobs stay in the state *queued*, and the user cannot start them again | Permanent volume |
| The rate is limited only at the gateway | A faulty internal caller is limited only by the ten parallel calls | Limits in every service |
| Failed messages are inspected by hand | The operator decides what to do | A small tool to send them again |

:::

{{paths}} The detailed documentation is in docs/architecture/README.md.

:::table tbl:ms-check Requirements of the criterion Microservices

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: diagram of services and protocols; domains; reasons for the split | Met | @@fig:components; docs/architecture/README.md | Read |
| Contracts between services | Met | docs/api/reference; docs/architecture/asyncapi.yaml | npm run asyncapi in docs/api/tools |
| Deployment diagram | Met | @@fig:azure; docs/architecture/deployment.png | Read |
| At least three business services, loosely coupled, released separately | Met | identity, catalog, retrieval, registry | services; one image each |
| No shared database | Met | One schema and role for each service | db/scripts/verify.sh: access is refused |
| Time limits, retries, handling of unavailable services | Met | services/common/src/http-client.ts | Unit tests in the same folder |
| Gateway: routing, authentication, rate limit | Met | services/gateway/src/app.ts | app.test.ts; a burst of more than 30 requests is answered with 429 |
| Health addresses, correlation identifier, central log of errors | Met | services/common/src/health.ts, context.ts, logger.ts | /health/ready of the gateway |
| Graceful degradation, partial results, correct codes | Met | Export refuses only restricted results; 503 names the service | registry.service.test.ts |
| Unit, integration and contract tests | Met | {{node_tests}} + {{node_int_tests}} tests (Node.js); {{e2e_checks}} end-to-end and {{contract_checks}} contract checks | scripts/e2e.sh; docs/api/tools |
| Restrictions: no foreign database, no distributed transaction, no business rules in shared code | Met | services/common; docs/architecture/README.md | Read |
| Restriction: at most three services in a chain of direct calls | Partly | Met for retrieval, not for the assistant | services/assistant/tools.py |
| Maximum 1: asynchronous communication | Met | messaging.ts, outbox.ts in services/common/src | scripts/resilience.mjs: {{resilience_checks}} checks |
| Maximum 2: resilience | Met | http-client.ts | Limits between services only at the gateway |
| Maximum 3: observability | Met locally | tracing.ts, metrics.ts, logger.ts; deploy | In the cloud: logs and metrics of Azure, no traces |
| Maximum 4: further patterns | Partly | Saga with compensation | Separate read and write models and a back end for each interface were not needed |
| Maximum 5: management of interfaces | Partly | Rate per user, versions, tokens | No cache in the gateway |

:::

The criterion asks for two or three of the five directions; directions 1 to 3 are claimed.
