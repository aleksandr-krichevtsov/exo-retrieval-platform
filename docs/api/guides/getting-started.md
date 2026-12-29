# Getting started

From nothing to your first API answer in about ten minutes. Then continue with the
[tutorial](tutorial-retrieval-to-export.md).

## 1. What you need

- Docker Desktop and Git.
- For the example scripts: Node.js 18 or later, or Python 3.8 or later. For the documentation tools (mock server,
  lint): Node.js 22 (22.12 or later) or 24.
- `curl`. On Windows use Git Bash, which has both `curl` and `bash`.

## 2. Start the sandbox

A live deployment runs on Azure (see [docs/cloud](../../cloud/README.md)). For local development and testing against invented data, start the Docker Compose sandbox:

```bash
git clone https://github.com/aleksandr-krichevtsov/exo-retrieval-platform.git
cd exo-retrieval-platform
cp .env.example .env                 # then set your own passwords and secrets in .env
docker compose up -d db
docker compose run --rm migrate
docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose up -d --build
```

The API gateway listens on `http://localhost:8080`. Check that everything is ready:

```bash
curl http://localhost:8080/health/ready
```

```json
{"status":"ok","services":{"identity":"ok","catalog":"ok","retrieval":"ok","registry":"ok"}}
```

## 3. The test users

| E-mail | Roles | Can do |
|---|---|---|
| `tom.novak@example.org` | researcher | upload spectra, run retrievals, read and share own results |
| `anna.weber@example.org` | curator | search shared results, export them |
| `admin@example.org` | admin | the same as a curator, plus models and data in the web interface |
| `Lea.Martin@Example.org` | researcher, curator | both |

All of them have the password `Test-password-1`. These accounts exist only in the test data; never use this
password anywhere else.

## 4. Your first call without a token

Some endpoints are public, for example the list of atmospheric parameters:

```bash
curl http://localhost:8080/api/catalog/parameters
```

```json
[{"id":1,"code":"temperature","name":"Atmospheric temperature","unit":"K"},
 {"id":2,"code":"log_h2o","name":"Water abundance","unit":"log10 mixing ratio"}, ...]
```

## 5. Sign in and call with a token

```bash
curl -X POST http://localhost:8080/api/identity/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"tom.novak@example.org","password":"Test-password-1"}'
```

```json
{"accessToken":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>","expiresIn":3600}
```

Put the token into a variable and send it in the `Authorization` header:

```bash
TOKEN='<the accessToken from the answer>'
curl http://localhost:8080/api/identity/users/me -H "Authorization: Bearer $TOKEN"
```

```json
{"id":"00000000-0000-4000-8000-000000000001","email":"tom.novak@example.org","fullName":"Tom Novak",
 "roles":["researcher"],"createdAt":"2026-11-24T14:52:09.867Z"}
```

The token is valid for one hour. After that every call answers `401` and you sign in again. Read
[Authentication](authentication.md) before you write a client.

## 6. When something goes wrong

Every error has the same body:

```json
{"statusCode":401,"error":"UNAUTHORIZED","message":"Sign in to continue","correlationId":"b8bad48a-cf39-499e-bb41-211218c52fb1"}
```

`message` is written for people; `correlationId` finds the request in the logs of every service. See
[Errors](errors.md) for every status and what to do about it.

## 7. Where to look next

| You want to | Read |
|---|---|
| Run a retrieval from start to export | [Tutorial](tutorial-retrieval-to-export.md), or run [`examples/tutorial.py`](../examples/tutorial.py), [`tutorial.mjs`](../examples/tutorial.mjs) or [`tutorial.sh`](../examples/tutorial.sh) |
| See every endpoint with examples | The reference online at https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/api/reference/, or open [`reference/index.html`](../reference/index.html) in a browser, or [`reference/openapi.yaml`](../reference/openapi.yaml) in any OpenAPI tool |
| Try requests in the browser | Swagger UI of each service, through the gateway: `http://localhost:8080/api/identity/docs`, `.../catalog/docs`, `.../retrieval/docs`, `.../registry/docs` |
| Build a client before the stack runs | The mock server: `cd docs/api/tools && npm install && npm run mock` (answers on port 4010 with the examples) |
| Understand how the services work together | [Architecture](architecture.md) |
| Read lists page by page, respect the rate limit, repeat calls safely | [Pagination](pagination.md), [Rate limits](rate-limits.md), [Idempotency](idempotency.md) |
| Know what changed | [Changelog](../CHANGELOG.md) and [Versioning](versioning.md) |
