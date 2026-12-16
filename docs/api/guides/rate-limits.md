# Rate limits

The gateway limits how many requests one client may send, so that one script cannot slow the platform down for
everyone. The limit is checked before the request reaches a service.

| Setting | Value (default) | Configured by |
|---|---|---|
| Sustained rate | 120 requests per minute | `RATE_LIMIT_PER_MINUTE` of the gateway |
| Burst | 30 requests at once | `RATE_LIMIT_BURST` of the gateway |
| Counted per | signed-in user (from the token) on protected paths; the IP address on public paths and for requests without a token | — |
| Applies to | every request under `/api` that passes the token check, public paths included (internal paths and requests refused with 401 are not counted) | — |
| Does not apply to | `/health/live`, `/health/ready` | — |

## How it works: a token bucket

Each client has a bucket of 30 tokens. Every request takes one; the bucket refills at 2 tokens per second
(120 per minute) up to 30. A short burst of 30 requests passes at once; a steady flood above 2 per second is refused.

When the bucket is empty, the answer is `429` with the number of seconds to wait in `Retry-After`:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 1
Content-Type: application/json

{"statusCode":429,"error":"TOO_MANY_REQUESTS","message":"Too many requests. Try again in 1 s.","correlationId":"…"}
```

(A real answer, recorded after 30 quick requests of one user.)

## What clients should do

- Wait `Retry-After` seconds after a `429`, then repeat the request (it was not processed).
- Poll a job or a batch at most once a second.
- For many spectra use one batch (`POST /api/retrieval/batches`, up to 1,000 spectra) instead of one job per request.
- Read lists with `limit=100` rather than many small pages.

## Other limits

| Limit | Value | Answer when exceeded |
|---|---|---|
| Spectrum file size | 100 MB (`maxFileBytes` in `GET /api/retrieval/grid`) | `422`; files over 110 MB `413` |
| Spectra per batch, results per export | 1,000 | `400` |
| Password reset e-mails | one per minute per account | `202` as usual, but no new e-mail |
| Time the gateway waits for a service | 10 s | `503` |

## Notes for operators

The bucket lives in the memory of the gateway, so the limit holds per gateway instance; with several instances it
would need a shared store (for example Redis). Behind the web container the gateway must know the client's address:
`TRUST_PROXY` (set to `uniquelocal` in `docker-compose.yml`) lets it read `X-Forwarded-For` from nginx, otherwise all
anonymous users would share one bucket. `uniquelocal` trusts every private address, which also includes requests from
the host to the gateway's port through the Docker network: such a client could set `X-Forwarded-For` itself and choose
its bucket. Locally the gateway listens on 127.0.0.1 only, so this concerns only the own machine; a deployment must set
`TRUST_PROXY` to the address of its proxy.
