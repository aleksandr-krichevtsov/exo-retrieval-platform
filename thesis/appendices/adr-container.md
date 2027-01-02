# Containerization: decision record and checklist {.appendix #app:adr-container}

**Status.** Accepted. First images on 16 November 2026, present structure since 8 December, corrections after the review on 29 and 30 December 2026; measured on {{cont_date}} 2027.

**Context.** A result can be repeated only if the environment of the calculation can be repeated. An archive that wants to run the platform itself receives it as images and must be able to trust them: they must contain no secret, must not need administrator rights and must say whether they work. The author needs the same system for development, for tests and in the cloud, without three different set-ups.

**Decision.** Every service is an image of its own. There are eleven images: the eight services, the web server, the migration of the database and the shared base. Programs that must be compiled or bundled are built in a first step, so the tools of the build do not reach the final image. The six services in Node.js share a base image with their libraries. The layers are ordered by how often they change: first the system, then the libraries, last the code.

**Set-ups.** One basic file describes images, networks, limits and protection. Small additional files change it for development, for the debugger, for tests and for production. In production only the web server and the monitoring page have an open port, and both only on the computer itself.

**Protection.** The project's own containers run as ordinary users and give up all special rights of the system. The services have a file system that can only be read; the web server is an exception, because it writes its settings at the start. Six networks separate the parts (@@fig:networks): a captured web server could not reach the database, and of the services only the assistant has a way to the internet. The sixth network, *public*, contains only the two containers with an open port, the web server and the monitoring page. In production, 14 secrets are files that are mounted at the start. All 24 references to foreign images are fixed by checksums.

:::figure fig:networks container-networks.png 17cm
Networks of the production set-up
:::

**Operation.** Each permanent container has a health check, a limit for memory and processor, and is restarted after a failure. At the order to stop, a service finishes its present message and closes its connections. Logs are written as JSON and collected centrally. Since 29 December, cAdvisor measures memory and processor time of every container for the monitoring page.

**Questions of the review.** *Why do PostgreSQL and RabbitMQ start as administrator?* They must first take over their empty storage; then they change to their own user. Redis has no storage and now starts as an ordinary user. *Can others read the files with secrets?* The files must be readable for the users of the containers; therefore the folder above them is closed to all other users of the computer. *What happens if inference is stopped during a calculation?* It takes one message at a time and confirms it only after the answer has been accepted. A calculation that is cut off is delivered again, and a second answer is recognised.

@@tbl:co-alt, @@tbl:co-res, @@tbl:co-lim and @@tbl:co-check contain the alternatives, the measurements, the limitations and the requirements.

:::table tbl:co-alt Alternatives for the containers

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Alpine for all images | Smaller | The password library and NumPy are delivered ready for another system library; they would have to be compiled | Debian (slim) for these, Alpine for database job, web server and Redis |
| Images without a shell (distroless) | Less to attack | No health check by script, hard to examine | Few rights and a read-only file system instead |
| One image for all services | Simple | Every change releases everything | The shared base image keeps the advantage |
| Migration and test data at every start | One step less | The test data empty all tables | A start script with a fixed order |
| cAdvisor with full rights (privileged mode) | Works on more systems | Opens the whole computer to one container | Only reading access to the needed folders |
| Warning instead of a stop for vulnerabilities | No interrupted release | Findings are forgotten | The pipeline stops if a correction exists |

:::

:::table tbl:co-res Measurements of the containers ({{cont_date}})

| Measurement | Result |
|:----------------------------------------------|:----------------------------------------------|
| Size of the images, compressed; uncompressed | {{cont_sizes}}; {{cont_sizes_raw}} |
| Image of inference, compressed | {{cont_inf_size}} |
| Build of everything without a cache | {{cont_build_cold}} |
| Build after a change of one line | {{cont_build_change}} |
| Start of the test set-up with {{cont_start_n}} containers until all are healthy | {{cont_start}} |
| Memory of these containers without load | {{cont_idle}} |
| Ordered stop of all | {{cont_stop}}, none was killed |
| Known serious vulnerabilities with a correction ({{scan_date}}) | None in eleven images |

:::

The values of @@tbl:co-res come from one run on the author's computer with Docker Desktop. The start and the memory were measured with the simple test model, so they do not include the trained one. The minimum computer, 4 GB of memory and two cores, is derived from the measured use; for the full load 8 GB and four cores are advised, because the limits of all 19 containers add up to 7,104 MiB.

**Consequences.** *Positive:* the same images run at home, in the pipeline and in the cloud; the first scan found 66 vulnerabilities in system packages and in an unused tool, and all were removed. *Negative:* five set-up files must fit together; a script with {{container_rules}} rules checks them. *Neutral:* foreign images must be renewed by hand, because their checksums are fixed.

:::table tbl:co-lim Known limitations of the containers

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| PostgreSQL, RabbitMQ and cAdvisor start as administrator | A fault in their start phase has more rights | Prepare the storage in a separate step |
| Vulnerabilities without a correction do not stop the pipeline | They can be present in an image | Regular look at the complete report |
| The container metrics depend on the system of the computer | In some set-ups of Docker they stay empty | The platform works without them |
| One copy of each container; no cluster | A failure interrupts a service until the restart | More copies, as prepared in the cloud |

:::

{{paths}} The detailed documentation is in docs/containerization/README.md.

:::table tbl:co-check Requirements of the criterion Containerization

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: one Dockerfile per service, order of layers, filter for files | Met | services/\*/Dockerfile, web, db; .dockerignore | node scripts/check-containers.mjs |
| Settings outside the image; permanent storage; ports | Met | docker-compose.yml, .env.example | The same script |
| Size below 1 GB and 500 MB | Met | @@tbl:co-res | scripts/container-metrics.mjs |
| Builds in several steps where needed, no tools or caches left | Met | The Dockerfiles | Read one of them |
| No secrets, no administrator, versions instead of "latest" | Met | USER in every Dockerfile; VERSION | The same script; docker history |
| Start with one command, dependencies, separate networks | Met | scripts/stack-up.sh; docker-compose.yml | bash scripts/stack-up.sh \-\-build |
| Description of images, variables, diagram, minimum computer | Met | docs/containerization/README.md | Read |
| Maximum: own base image, cache, cleaning | Met | services/base/Dockerfile; scripts/clean-images.mjs | Build twice |
| Alpine or distroless where possible | Met | Reasons in @@tbl:co-alt | Read |
| Health checks, limits, orderly stop, restart, JSON logs | Met | docker-compose.yml; web/nginx.conf | docker compose ps; docker compose stop |
| Files for development, test, production | Met | Five files docker-compose\*.yml | docker compose config |
| Secrets as files, rules for networks | Met | docker-compose.prod.yml; scripts/make-secrets.mjs | The same script |
| Metrics, central logs, debugger | Met | deploy; docker-compose.debug.yml | Monitoring page on port 3000 |
| Forbidden: privileged mode, known vulnerabilities, several tasks in one container | Met | scripts/scan-images.sh | Job images of the pipeline |

:::
