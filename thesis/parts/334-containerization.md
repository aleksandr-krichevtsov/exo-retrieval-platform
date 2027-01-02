## Containerization {#sec:adr-container}

**Context.** An archive should be able to run the platform on its own server, and a result can be repeated only in the same environment.

**Decision.** Each service is an image of its own. The six services in Node.js share a base image with their libraries, so a changed line is rebuilt in {{cont_build_change}} instead of {{cont_build_cold}} for everything. One command starts all 19 containers. The project's own containers run without administrator rights; every permanent container has limits for memory and processor, a health check and only the networks it needs. The pipeline rejects an image with a serious known vulnerability that can be corrected.

**Alternatives.** The smaller Alpine system for all images would need compilers for the password library. One image for everything would force all services to be released together.

**Requirements** (@@app:adr-container)**.** Separate settings for development, test and production, secrets as files, {{container_rules}} automatic rules. After the review, container metrics, the vulnerability scan and the minimum computer (4 GB of memory, two cores) were added. The eleven images have {{cont_sizes}} compressed; {{cont_start_n}} containers, with a simple test model, started in {{cont_start}} ({{cont_date}}). *Limitation:* PostgreSQL and RabbitMQ start as administrator to prepare their storage and then give up these rights.
