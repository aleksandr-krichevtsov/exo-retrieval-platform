# Changelog of the API

All changes of the public API contract ([reference/openapi.yaml](reference/openapi.yaml)) and of its reference page. Format:
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semantic versioning](guides/versioning.md).

## [Unreleased]

### Planned (not promised)

- Cursor pagination (`after=<id>`) for the result lists, if they grow large ([Pagination](guides/pagination.md)).
- `Idempotency-Key` header for operations without a natural key, if any are added ([Idempotency](guides/idempotency.md)).
- Endpoints of the evaluation service (calibration reports with coverage per parameter), when it is built.

## [2.0.0] - 2027-01-02

A major version, because an upload without the two new fields is refused. No client outside this repository is known, so
the old version is not served next to it ([Versioning](guides/versioning.md)).

**Migration:** send `source` and `reductionPipeline` with every `POST /api/retrieval/spectra`.

### Added

- `POST /api/retrieval/spectra`: the fields `source` and `reductionPipeline` (required) and `targetName` (optional). They are
  returned with the spectrum, in `provenance` of every result (`spectrumSource`, `reductionPipeline`, `targetName`) and in both
  export formats (US-5.1). Spectra and results stored before answer `not recorded`, except files
  whose origin is known (database migration `0013`).
- `GET /api/registry/registry/results`: the filter `target`, the start of the target name in any letter case (US-5.2).
- `POST /api/identity/users/me/delete`: a user deletes the own account, confirmed with the password.

### Changed

- `POST /api/registry/exports` makes every exported result public, with the identifier `exo.<result ID>` and a page that
  needs no sign-in (US-6.3). Before, the export did not change the visibility; results exported earlier become
  public when they are exported again. This cannot be undone.
- CSV export: three columns at the end (`target`, `spectrum_source`, `reduction_pipeline`).

- The reference is published with GitHub Pages: https://aleksandr-krichevtsov.github.io/exo-retrieval-platform/api/reference/.
- Links to the guides and the changelog in the descriptions (API overview, `bearerAuth` scheme, `ErrorBody`) now point
  to GitHub, so they work from the published page too.
- The reference page no longer sends usage telemetry of the Redoc viewer to Redocly.
- `info.license`: MIT, the licence of the project (30 November 2026).

## [1.0.0] - 2026-11-27

First published contract of the public API through the gateway.

### Added

- Public reference `reference/openapi.yaml` (OpenAPI 3.0.3) with 26 operations: identity (register, sign in,
  password reset, current user), catalog (datasets, parameters, model versions), retrieval (grid, spectra, jobs,
  batches), registry (own results, sharing, public results, registry search, exports), gateway health.
- Every operation under `/api`: `operationId`, summary, description, roles (`x-roles`), every success and error status with
  examples (recorded answers, or messages from the code marked "not recorded"), a curl sample.
- One error body for the gateway and every service (`ErrorBody`).

### Changed (compared with the service descriptions of Stage 2, 15–24 November 2026)

- The gateway's own errors now carry the field `error`, like the services' errors.
- Uploading the same file twice answers `409` with the ID of the stored spectrum (before: "The object already exists").
- `provenance.agentUserId` is optional in the description: public results leave it out (they already did; the
  description was wrong).
- Each service's description names the server `/api/<service>`, so its Swagger UI sends requests through the gateway.
- `GET /api/catalog/model-versions?usable=true` lists only atmospheric retrieval models (stage 2); a stage-1 version
  given to a retrieval is refused with "not an atmospheric retrieval model" instead of "not calibrated".
- Files between 1 and 2 MB get `422` "Choose a CSV file of up to 1 MB."; only larger files get `413`.
- Sign-in takes about as long for an unknown e-mail as for a wrong password.
- Query and path parameters are described (`limit` and `offset` are integers with their ranges and defaults).
- Every operation under `/api` documents `500` and, where it applies, `403` with the roles; the gateway's own `503`
  is documented next to the `503` of a failed dependency.
- A batch label of only spaces is refused with `400` "Enter a label for the batch" (before: `422` from the database).

Earlier changes made during the web interface work (24 November) are listed in
[docs/architecture, Changes after the Stage 2 submission](../architecture/README.md#changes-after-the-stage-2-submission).
