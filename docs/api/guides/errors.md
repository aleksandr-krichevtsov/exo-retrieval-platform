# Errors

## The error body

Every error, from the gateway and from every service, has the same JSON body (schema `ErrorBody` in the reference,
[`schemas/ErrorBody.schema.json`](../schemas/ErrorBody.schema.json)):

```json
{
  "statusCode": 404,
  "error": "NOT_FOUND",
  "message": "No such job",
  "correlationId": "674b28c7-010c-44b1-9dfa-6670150cbace"
}
```

| Field | Meaning |
|---|---|
| `statusCode` | The HTTP status, repeated in the body |
| `error` | Name of the status (`BAD_REQUEST`, `UNAUTHORIZED`, …): use it in code |
| `message` | What went wrong, written for the user: show it as it is. For validation errors it is a **list** with one entry per problem |
| `correlationId` | ID of the request in the logs of the gateway and every service. Also in the header `X-Correlation-Id` of every answer. Quote it when you report a problem |

Server errors (500) answer only `"Internal server error"`; the details go to the log, never to the client.

## Error taxonomy

| Status | `error` | Comes from | When | What the client should do |
|---|---|---|---|---|
| 400 | `BAD_REQUEST` | service | A path, query or body value breaks a rule; unknown fields are refused too. `message` lists every problem | Fix the request; do not repeat it unchanged |
| 401 | `UNAUTHORIZED` | gateway or service | No token, an invalid or expired token; wrong e-mail or password at sign-in | Sign in again, then repeat the request |
| 403 | `FORBIDDEN` | service | Your roles do not allow this endpoint (`This action needs the role: …`) | Do not retry; use an account with the role |
| 404 | `NOT_FOUND` | gateway or service | The object does not exist **or you may not see it**; `/internal/` paths; unknown paths (under `/api` only with a valid token: without one the gateway answers 401 first) | Check the ID; do not retry |
| 409 | `CONFLICT` | service | The object exists already: same e-mail at registration, same file uploaded again; or two identical requests at the same moment (`"The object already exists"`) | Use the existing object (the message says which); for the general message, send the request again |
| 413 | `PAYLOAD_TOO_LARGE` | service | The uploaded file is larger than 110 MB (through the web container, nginx answers this with an HTML page, not this body) | Send a file of up to 100 MB |
| 422 | `UNPROCESSABLE_ENTITY` | service | The request is well-formed but breaks a business rule: the file is larger than 100 MB or does not match the grid; no grid is configured; the model version is not active, not calibrated, or not an atmospheric retrieval model | Fix the input as the message says |
| 429 | `TOO_MANY_REQUESTS` | gateway | Rate limit reached | Wait the seconds in `Retry-After`, then repeat |
| 500 | `INTERNAL_SERVER_ERROR` | service | A bug | Report it with the correlation ID |
| 503 | `SERVICE_UNAVAILABLE` | gateway or service | A service or one it depends on is down or too slow. When a service refuses because a dependency is down, nothing was changed; when the gateway gave up after 10 s, the service may still have finished the request | Repeat after a short wait (back off: 1 s, 2 s, 4 s…), but only requests that are [safe to repeat](idempotency.md) |

## Examples of each kind

All of them are real answers: recorded in [`examples/captured`](../examples/captured), except the 503, which was seen
with the catalog service stopped by hand (26 November 2026).

**400**, every problem listed (`POST /api/identity/auth/register` with a bad e-mail and a short password):

```json
{"statusCode":400,"error":"BAD_REQUEST",
 "message":["Enter a valid e-mail address","Use at least one letter and one digit","Use at least 10 characters"],
 "correlationId":"…"}
```

**401**, answered by the gateway before the request reaches a service:

```json
{"statusCode":401,"error":"UNAUTHORIZED","message":"Sign in to continue","correlationId":"…"}
```

An expired or invalid token gives `"The session has expired. Sign in again"`.

**403**, a curator tries to upload a spectrum:

```json
{"statusCode":403,"error":"FORBIDDEN","message":"This action needs the role: researcher","correlationId":"…"}
```

**404**, an internal endpoint called from outside (`GET /api/registry/internal/results`):

```json
{"statusCode":404,"error":"NOT_FOUND","message":"Not found","correlationId":"…"}
```

**409**, the same file uploaded twice:

```json
{"statusCode":409,"error":"CONFLICT",
 "message":"You have already uploaded this file (spectrum 4cc2d043-2e01-41b3-9b1f-5f376875dcc4). Use that spectrum, or change the file.",
 "correlationId":"…"}
```

**422**, the file does not match the format; the message says what to fix:

```json
{"statusCode":422,"error":"UNPROCESSABLE_ENTITY",
 "message":"The column depth_err is missing. The file needs wavelength_um, depth, depth_err.","correlationId":"…"}
```

**429**, with the header `Retry-After: 1`:

```json
{"statusCode":429,"error":"TOO_MANY_REQUESTS","message":"Too many requests. Try again in 1 s.","correlationId":"…"}
```

**503**, seen with the catalog service stopped (a curator's export): nothing was exported, because the terms of the
training data could not be checked:

```json
{"statusCode":503,"error":"SERVICE_UNAVAILABLE",
 "message":"The terms of the training data cannot be checked right now, so nothing was exported. Try again in a minute.",
 "correlationId":"…"}
```

## Messages of the spectrum file check (422)

| Message | Cause |
|---|---|
| `The file is empty. It needs a header row and one row per wavelength bin.` | No lines |
| `The column depth_err is missing. The file needs wavelength_um, depth, depth_err.` | A column is missing (names the missing ones) |
| `This file has 7 wavelength bins. The model needs 8 bins on the demo-8 grid, from 1 to 7.3 µm.` | Wrong number of rows |
| `Row 3: every value must be a number.` | A cell is not a number |
| `Row 3: depth must be between 0 and 1.` | Depth given in per cent, or out of range |
| `Row 3: depth_err must be greater than 0.` | Zero or negative uncertainty |
| `The wavelength 1.05 µm is not on the grid. The nearest expected value is 1 µm.` | A wavelength more than 0.001 µm from its bin |
| `Choose a CSV file of up to 100 MB.` | Not a `.csv` file name, or larger than 100 MB (files over 110 MB get 413) |

(The row numbers count the header as row 1; the numbers in the messages depend on the file and the grid.)

## Recovery rules for clients

1. Show `message` to the user; for a list, show each entry next to its field.
2. On `401`, sign in again and repeat the request once.
3. On `429`, wait `Retry-After` seconds. On `503`, wait and repeat a safe request with growing pauses; give up after a
   few tries.
4. Repeat only requests that are safe to repeat: every `GET`, and the `POST`s listed in [Idempotency](idempotency.md).
5. Never repeat a `400`, `403`, `404`, `409` or `422` unchanged: the answer will be the same.
6. Log `correlationId` with every error.
