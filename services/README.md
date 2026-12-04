# Services

| Folder | Service | Stack |
|---|---|---|
| `common` | Shared infrastructure: JSON logger (Loki), tracing (OpenTelemetry), metrics (Prometheus), correlation ID, HTTP client with timeouts, retries, circuit breaker and bulkhead, RabbitMQ messaging with retries and dead letters, outbox and inbox, error format, token and role check, health endpoints; message contracts in `common/contracts`. No business logic | TypeScript |
| `identity` | Accounts, roles, sign-in (JWT) | NestJS, TypeORM, Argon2id |
| `catalog` | Datasets, licences and terms, model versions | NestJS, TypeORM |
| `retrieval` | Spectrum upload and validation, retrieval jobs and batches | NestJS, TypeORM |
| `registry` | Results with provenance, sharing, search, export | NestJS, TypeORM |
| `gateway` | Single entry point: routing, token check, rate limiting, correlation ID | Express, http-proxy-middleware |
| `inference` | Worker that takes `InferenceRequested` from RabbitMQ and answers with events; the model is still a **stub** that returns placeholders marked `stub-0.1.0` | Python: pika, prometheus-client, OpenTelemetry |

Design, contracts and the state of the work: [docs/architecture](../docs/architecture/README.md).

## Build and test without Docker

```bash
cd services
npm ci
npm test          # builds all services and runs the unit tests (Node)
cd inference && pip install -r requirements.txt && python -m unittest   # unit tests of the worker (Python)
```

## Run one service locally

Each service reads its settings from environment variables: `PORT`, `DATABASE_URL` (with the service's own
database role), `JWT_SECRET`, `INTERNAL_TOKEN`, the URLs of the services it calls (`CATALOG_URL`, `REGISTRY_URL`;
the gateway also `IDENTITY_URL`, `RETRIEVAL_URL`), and for retrieval, registry and the worker `AMQP_URL` (RabbitMQ).
Optional: `OTEL_EXPORTER_OTLP_ENDPOINT` (traces), `LOKI_URL` (logs), `METRICS_PORT` (Prometheus metrics), `LOG_LEVEL`.
With Docker Compose these are set for you from `.env`.
