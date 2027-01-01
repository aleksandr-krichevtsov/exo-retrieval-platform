## Microservices {#sec:adr-micro}

**Context.** At first, waiting jobs were processed from memory and never resumed after a restart. The expert named three gaps: only direct calls between services, minimal logging and some services without tests.

**Decision.** The work now goes through RabbitMQ (@@fig:messages). Retrieval saves the job and its message in one transaction, and a relay sends the message afterwards (*transactional outbox* [@richardson2026outbox]). Retrieval and the registry record handled messages, so a repeated delivery changes nothing. A failed message returns after 5 seconds; after five attempts it is set aside, and the job fails with a reason. Direct calls remain only where an answer is needed at once, with time limits, retries and a circuit breaker.

:::figure fig:messages message-flow.png 17cm
Processing of one retrieval job
:::

**Alternatives.** A single application is simpler, but a large batch would slow it down. Kafka suits event streams; here retries of single jobs matter more.

**Requirements** (@@app:adr-micro)**.** Own data per service, contracts, central logs, traces (local set-up only), tests of every service. In a local test, the worker, the registry, retrieval and the broker were stopped in turn; every job finished after the restart. *Limitation:* more parts must be operated.
