# Idempotency: which calls are safe to repeat

A network error or a `503` leaves a client unsure whether its request was processed. This page says, for every
operation that changes something, what happens when the same request is sent again.

| Operation | Sent again with the same input | Safe to repeat? |
|---|---|---|
| Every `GET` | Same answer (or a newer state) | Yes |
| `POST /api/retrieval/jobs` | The **existing job** of this spectrum and model version is returned (`201`, same `id`); a job that **failed** is queued again | **Yes** |
| `POST /api/retrieval/batches` | A new batch; spectra that already have a job with this model version, in any state, are left out of it (not run again, not counted; a batch can even end up with `jobsTotal` 0) | Yes for the retrievals (no work is done twice); the batch record itself is new. A failed job is started again with `POST /api/retrieval/jobs` |
| `POST /api/registry/results/{id}/share` | The result stays shared; nothing changes (`200`) | Yes |
| `POST /api/retrieval/spectra` | `409`: the same file is stored once per user; the message names the stored spectrum | Yes (the second call changes nothing) |
| `POST /api/identity/auth/register` | `409`: the e-mail is taken | Yes (the second call changes nothing) |
| `POST /api/identity/auth/password-reset` | `202` again; within a minute no new e-mail is sent | Yes |
| `POST /api/identity/auth/password-reset/confirm` | `400`: the link was used | Yes (the second call changes nothing) |
| `POST /api/registry/exports` | A **new export** is recorded (each export is kept for audit) with the same content | Harmless, but creates a second record |

## How it is enforced

The guarantees come from the database, not only from the code, so no duplicate is created even by two requests that
arrive at the same moment. The second of two such requests then gets `409` with the general message
`"The object already exists"` instead of the existing object; sending it again gives the normal answer. The keys:

- jobs: a unique key on (spectrum, model version) in `retrieval.jobs`; batch jobs are inserted with
  `ON CONFLICT DO NOTHING`;
- spectra: a unique key on (owner, SHA-256 of the file);
- results: one result per job (`registry.results.job_id` is unique). The retrieval service may retry storing a result
  after a timeout, and the registry returns the stored one instead of creating a second;
- accounts: a unique index on the lower-case e-mail;
- shared results: a trigger refuses any change or deletion, so repeating a share cannot alter them.

## Not supported

There is no `Idempotency-Key` header: the operations above are idempotent by their natural keys (the file content, the
spectrum and model version), which covers the cases the platform has. If an operation without a natural key is added
(for example, an export that runs in the background), an `Idempotency-Key` header is the planned way
([Versioning](versioning.md), [Changelog](../CHANGELOG.md)).
