# Best practices for clients

1. **Check the file before you upload it.** `GET /api/retrieval/grid` gives the bins and the size limit; the web
   interface checks a file in the browser before sending it. You save a request and give the user the message at once.
2. **Use the usable model versions only.** List them with `?usable=true` (active, calibrated, stage 2); other versions
   are refused with `422`.
3. **Prefer batches for many spectra.** One `POST /api/retrieval/batches` with up to 1,000 spectra instead of
   1,000 jobs; follow it with `GET /api/retrieval/batches/{id}`.
4. **Poll gently.** Once a second for a job, every few seconds for a batch; stop when nothing is open.
5. **Repeat only what is safe to repeat** ([Idempotency](idempotency.md)); after a `503` or a lost answer, repeating
   `POST /api/retrieval/jobs` is safe and returns the same job.
6. **Respect `Retry-After`** on `429` ([Rate limits](rate-limits.md)).
7. **Show the reliability flag with the values.** A result with `isInDistribution: false` must not be shown without
   the warning; recommend the full nested-sampling retrieval for it.
8. **Keep provenance with the values.** Export with `format: json` when you need the full record (model version,
   training data, checksums, times); the CSV repeats the essential provenance on every row.
9. **Share deliberately.** Sharing cannot be undone; ask the user to confirm, as the web interface does.
10. **Handle errors in one place.** Read `ErrorBody`, show `message`, log `correlationId`, and sign in again on `401`
    ([Errors](errors.md)).
11. **Keep tokens out of logs and URLs** ([Authentication](authentication.md)).
12. **Develop against the mock server** when the stack is not running: `npm run mock` in `docs/api/tools` answers with
    the recorded examples and checks your requests against the schema.
