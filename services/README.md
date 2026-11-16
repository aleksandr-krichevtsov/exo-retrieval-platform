# Services

| Folder | Service | Stack |
|---|---|---|
| `common` | Shared infrastructure: JSON logger, correlation ID, HTTP client with timeouts, retries and circuit breaker, error format, token and role check, health endpoints. No business logic | TypeScript |
| `identity` | Accounts, roles, sign-in (JWT) | NestJS, TypeORM, Argon2id |
| `catalog` | Datasets, licences and terms, model versions | NestJS, TypeORM |
| `retrieval` | Spectrum upload and validation, retrieval jobs and batches | NestJS, TypeORM |
| `registry` | Results with provenance, sharing, search, export | NestJS, TypeORM |
| `gateway` | Single entry point: routing, token check, rate limiting, correlation ID | Express, http-proxy-middleware |
| `inference` | **Stub** of the model service; returns placeholders marked `stub-0.1.0` | Python standard library |

Design, contracts and the state of the work: [docs/architecture](../docs/architecture/README.md).

## Build and test without Docker

```bash
cd services
npm ci
npm test          # builds all services and runs the unit tests
```

## Run one service locally

Each service reads its settings from environment variables: `PORT`, `DATABASE_URL` (with the service's own
database role), `JWT_SECRET`, `INTERNAL_TOKEN`, and the URLs of the services it calls
(`CATALOG_URL`, `INFERENCE_URL`, `REGISTRY_URL`; the gateway also `IDENTITY_URL`, `RETRIEVAL_URL`).
With Docker Compose these are set for you from `.env`.
