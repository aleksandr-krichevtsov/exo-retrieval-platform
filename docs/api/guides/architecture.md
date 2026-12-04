# Architecture of the API

How the API fits into the platform, what happens to a request, and what the services promise each other. The full
architecture (decomposition, deployment, observability) is in [docs/architecture](../../architecture/README.md); this
page is the part an API user needs.

## System context

![System context](diagrams/context.png)

*Source: [diagrams/context.mmd](diagrams/context.mmd)*

Clients (the web interface, your scripts) talk only to the **API gateway**. Behind it are four business services, each
with its own schema in PostgreSQL and its own database role; no service reads another service's tables. The work of a
retrieval itself moves between the services as messages through RabbitMQ (described in
[docs/architecture/asyncapi.yaml](../../architecture/asyncapi.yaml)); for an API client this is invisible except that
`POST /api/retrieval/jobs` answers at once and the job is polled.

| Service | Resources | Base path |
|---|---|---|
| identity | accounts, roles, tokens, password reset | `/api/identity` |
| catalog | datasets and their terms, atmospheric parameters, model versions | `/api/catalog` |
| retrieval | the wavelength grid, spectra, jobs, batches | `/api/retrieval` |
| registry | results with provenance, sharing, public pages, registry search, exports | `/api/registry` |
| inference | worker that runs the model (a stub today); takes work from RabbitMQ, not exposed | — |

## The life of a request

![Request lifecycle](diagrams/request-lifecycle.png)

*Source: [diagrams/request-lifecycle.mmd](diagrams/request-lifecycle.mmd)*

1. **Correlation ID.** The gateway takes `X-Correlation-Id` from the request or creates one, passes it to every
   service and returns it on the answer. Every log line of every service carries it.
2. **Internal paths** (`/api/<service>/internal/...`) are refused with `404`.
3. **Token.** Except on public paths, the gateway checks the JWT (`401` if missing, invalid or expired).
4. **Rate limit** per user or IP (`429` + `Retry-After`).
5. **Routing.** `/api/<service>/<path>` goes to `<service>/<path>`, with a 10-second timeout (`503` if the service does
   not answer).
6. **In the service:** the token is checked again, then the roles of the endpoint (`403`); path, query and body are
   validated and unknown fields refused (`400`); then the business rules run (`404`, `409`, `422`), and calls to other
   services (`503` if they are down). Every error leaves through one filter that writes the common
   [error body](errors.md).

## Request flows across services

The tutorial flow, from sign-in to export:

![Sequence of the tutorial](diagrams/sequence-tutorial.png)

*Source: [diagrams/sequence-tutorial.mmd](diagrams/sequence-tutorial.mmd)*

The same flow inside the retrieval service, with the calls it makes, is in
[docs/architecture/sequence-uc1.png](../../architecture/sequence-uc1.png).

## Failure flows

What a client sees when a service behind the retrieval fails, and how it recovers. Flow B was run on the sandbox on
26–27 November 2026 with the catalog stopped by hand; flow A (and the same with the registry or RabbitMQ stopped) is
checked by `scripts/resilience.mjs` since 30 November 2026.

![Failure flows](diagrams/sequence-failure.png)

*Source: [diagrams/sequence-failure.mmd](diagrams/sequence-failure.mmd)*

- **A.** The job stays `queued` (the command waits in RabbitMQ) and succeeds once the worker is back; nothing has to be
  sent again. A job ends `failed` only when the model cannot process the spectrum, or a step keeps failing after three
  attempts; then the same `POST /api/retrieval/jobs` queues it again ([Idempotency](idempotency.md)).
- **B.** Nothing is started; the client waits and sends the request again ([Errors](errors.md), 503).

## Cross-service contracts

The services call each other with synchronous REST and JSON for questions that need an answer at once, and with
messages for the work (see [asyncapi.yaml](../../architecture/asyncapi.yaml)). Neither is part of the public API, but
both decide how the public API behaves when something fails:

| Caller → callee | Endpoint | Why | Timeout | Retries | Public effect when the callee is down |
|---|---|---|---|---|---|
| retrieval → catalog | `GET /model-versions/{id}` | Is the version active and calibrated? | 2 s | 2 | `POST /jobs`, `POST /batches` answer `503`; nothing is started |
| retrieval → inference (message) | `InferenceRequested` | Run the model | — | Up to 5 deliveries, 5 s apart (when handling fails) | The job stays `queued` until the worker is back |
| retrieval → registry (message) | `ResultProduced` | Store the result | — | Up to 5 deliveries, 5 s apart (when handling fails) | The job stays `running` until the registry is back; after 15 minutes it fails, and a result stored later still makes it `succeeded`; one result per job |
| retrieval → registry | `GET /internal/results/by-job/{id}/visibility` | May a curator read this input spectrum? | 2 s | 1 | `GET /jobs/{id}/spectrum` answers `503` |
| registry → catalog | `GET /model-versions/{id}` | Terms of the training data before an export | 2 s | 2 | `POST /exports` answers `503`; **nothing is exported** |

Retries happen only after a timeout, a network error or a 5xx answer, never after a 4xx answer, and wait 100 ms, then
200 ms. A **circuit breaker** in the shared HTTP client (`services/common`) stops calling a dependency for 15 s after
5 failed calls in a row (each after its retries), then lets one call through. The figures come from
`services/common/src/http-client.ts`, the `clients.ts` of each service and `services/common/src/messaging.ts`.

The internal endpoints are described in the per-service files [`reference/services`](../reference/services) (with
the security scheme `internal`). The contract test checks the public side of these contracts: the answers of every
public operation against the reference.

## Component diagram

The components of the platform with their databases and the calls between them:

![Components of the platform](../../architecture/architecture.png)

*Source: [docs/architecture/architecture.dot](../../architecture/architecture.dot)*

## Dependency map

| Service | Depends on | Depended on by |
|---|---|---|
| gateway | identity, catalog, retrieval, registry (routing; readiness) | clients |
| identity | PostgreSQL, mail server | gateway |
| catalog | PostgreSQL | gateway, retrieval, registry |
| retrieval | PostgreSQL, catalog, registry, RabbitMQ | gateway |
| registry | PostgreSQL, catalog, RabbitMQ | gateway, retrieval |
| inference | RabbitMQ | retrieval (through RabbitMQ) |

`GET /health/ready` on the gateway reports each of the four business services as `ok` or `down` (retrieval and
registry are `down` also when they lost RabbitMQ).
