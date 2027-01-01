# Database

PostgreSQL 16, one database (`exo`) with one schema per service. This document describes the design;
the column-level reference is the generated [data dictionary](docs/data-dictionary.md), and the picture is
the [logical schema](docs/logical-schema.png).

![Logical schema](docs/logical-schema.png)

## Contents of this folder

| Path | What it is |
|---|---|
| `bootstrap/00-roles.sh` | Runs once as the superuser when the database volume is created: creates the roles and hands the database to `exo_admin` |
| `migrations/*.sql` | Versioned structure changes, plain SQL, applied in order by `node-pg-migrate` |
| `test-data/01_test_data.sql` | Invented test data with edge cases; repeatable |
| `scripts/load-test-data.sh` | Loads the test data |
| `scripts/verify.sh` | 44 checks of access rights, constraints and triggers |
| `scripts/generate_docs.py` | Builds the data dictionary and the schema diagram from the live database |
| `docs/` | Generated data dictionary and logical schema |

## How to run

```bash
cp .env.example .env                 # set your own passwords
docker compose up -d db              # first start runs bootstrap/00-roles.sh
docker compose run --rm migrate      # apply all migrations
docker compose run --rm dbtools bash db/scripts/load-test-data.sh
docker compose run --rm dbtools bash db/scripts/verify.sh      # expected: Passed: 44   Failed: 0
```

To start from an empty database again: `docker compose down -v` (deletes the data volume).

## Why one database with four schemas

The platform is built from services, and each service owns its data:

| Schema | Service | Content |
|---|---|---|
| `identity` | identity | users, roles, erasure requests, password-reset tokens, action log |
| `catalog` | catalog | datasets, licences, fixed splits, models and model versions |
| `retrieval` | retrieval | uploaded spectra, batches, retrieval jobs |
| `registry` | registry | results, provenance records, visibility, exports |

A service logs in with its own role and can reach only its own schema. A reference to an object of another
service (for example `registry.results.job_id`) is stored as a plain identifier **without a foreign key**;
the list of such references is at the end of the data dictionary. This is deliberate: a foreign key across
schemas would tie the services together, and they could no longer be deployed or moved to separate databases
independently. Inside a schema every relationship is a real foreign key.

Separate schemas in one PostgreSQL instance, instead of four instances, keep the project runnable on one
small machine; the isolation is enforced by roles (see below), and moving a schema to its own instance later
needs no change in the tables.

## Normalisation

The tables are in third normal form:

- every table has a primary key and every non-key column depends on the whole key and only on the key;
- repeating groups are separate tables: the points of a spectrum (`spectrum_points`), the parameters of a
  result (`result_parameters`), the roles of a user (`user_roles`), the items of an export (`export_items`);
- fixed lists are reference tables (`roles`, `action_types`, `licences`, `split_types`, `model_statuses`,
  `job_statuses`, `visibilities`, `export_formats`), referenced by key, not repeated as text;
- no JSON columns: the posterior summary and the provenance record are ordinary typed columns.

Two deliberate repetitions, both protected by keys so that they cannot become inconsistent:

- `spectrum_points.grid_id` repeats the grid of the spectrum. It allows two composite foreign keys that
  together guarantee that every point lies on the grid of its own spectrum.
- `provenance_records` stores the checksums of the spectrum and of the model at the time of the run. A
  provenance record is a snapshot: it must stay true even if the source rows change later.

## Integrity

- **Keys.** UUID primary keys for data created by users; small integers for reference tables.
- **Constraints.** `NOT NULL`, `UNIQUE` and `CHECK` on every table: e-mail format and case-insensitive
  uniqueness, Argon2id hash format, SHA-256 format, positive uncertainties, transit depth between 0 and 1,
  nested credible intervals, time order of a job, a reason for every flagged result and refused export,
  one open erasure request per user, erasure deadline of at most 30 days.
- **Structural rules.** The primary key of `catalog.split_instances` makes it impossible for one instance to
  be in two splits (no leakage between training and test data); a composite foreign key keeps the split in
  the same dataset version.
- **Triggers.** A result that has been shared with the registry is frozen: it, its values and its provenance
  can no longer be changed or deleted; `shared_at` is set by the database. `users.updated_at` is maintained
  by a trigger.
- **Transactions.** Rule for the services: every write that touches more than one table runs in one
  transaction (for example a result with its parameters and its provenance record). The procedure
  `identity.anonymize_user` and the test-data script are transactional as well: either everything is applied
  or nothing. PostgreSQL's default isolation level (READ COMMITTED) is used; the unique constraints
  (`results.job_id`, `spectra (owner_user_id, checksum_sha256)`) make repeated requests safe.
- **No transactions across services.** A retrieval job and its result live in two schemas and are written by
  two services; consistency between them is reached by the unique `results.job_id` (a repeated call cannot
  create a second result), not by a distributed transaction.

## Roles and access rights

| Role | Login | Rights |
|---|---|---|
| `postgres` | yes | Superuser of the container. Used only by the bootstrap script; no application connects with it |
| `exo_admin` | yes | Owns all objects and runs migrations. Not a superuser, cannot create roles or databases |
| `identity_app`, `catalog_app`, `retrieval_app`, `registry_app` | yes | One per service: read and write in the own schema only, no DDL |
| `exo_readonly` | yes | Read-only: `catalog`, `retrieval`, `registry`, and the masked view of users |
| `identity_rw`, `catalog_rw`, `retrieval_rw`, `registry_rw`, `app_read` | no | Group roles that carry the privileges; the logins above are their members |

Rules:

- Privileges are granted to group roles, never directly to logins.
- `PUBLIC` has no rights on the database or on schema `public`.
- New tables get the right privileges automatically (`ALTER DEFAULT PRIVILEGES` in each schema migration);
  in schema `identity` nothing is granted to `app_read` by default, so new tables with personal data stay closed.
- Passwords of the roles come from environment variables; none is stored in the repository.

## Personal data

The only personal data are in `identity.users` (e-mail, full name) and `identity.action_log`.

- Passwords are stored only as Argon2id hashes; a `CHECK` rejects anything else.
- Password reset: only the SHA-256 of a one-time token is stored (`identity.password_reset_tokens`); a token is
  valid for at most one hour and only once. Erasure removes the account's tokens.
- The read-only role cannot read `identity.users`; it gets the view `identity.users_masked`
  (`t***@example.org`, `T.`).
- Erasure: `CALL identity.anonymize_user(<user_id>)` replaces the e-mail and the name, disables the account,
  removes the roles and closes the erasure request. The identity service calls it when a user deletes the account
  (`POST /users/me/delete`, confirmed with the password), in one transaction with the request and the log entry.
- Retention: `SELECT identity.purge_action_log()` deletes log entries older than 12 months; the identity service runs it at
  start and once a day.

## Indexes

Primary keys and unique constraints create their indexes. The additional ones exist for a concrete query:

| Index | Query it serves |
|---|---|
| `users_email_lower_uq` | Sign-in by e-mail regardless of letter case; also enforces uniqueness |
| `deletion_requests_open_uq` (partial) | One open erasure request per user |
| `action_log_user_time_idx`, `action_log_time_idx` | A user's recent actions; the 12-month purge |
| `spectra_owner_time_idx`, `batches_owner_time_idx` | "My uploads" and "my batches", newest first |
| `jobs_status_time_idx` | The worker takes the oldest queued job |
| `jobs_batch_idx` (partial) | Progress of a batch |
| `results_owner_time_idx` | "My results", newest or oldest first |
| `password_reset_tokens_user_idx` | At most one reset e-mail per minute per account |
| `results_shared_idx` (partial) | Registry search over shared results only |
| `results_model_version_idx`, `provenance_dataset_version_idx` | All results of a model version or of a dataset version (export checks) |
| `result_parameters_param_idx` | Search by parameter value (US-5.2) |
| `provenance_target_idx` | Search by the start of the target name, in any letter case (US-5.2) |
| `user_roles_role_idx`, `datasets_licence_idx`, `split_instances_split_idx`, `model_versions_dataset_idx`, `model_versions_status_idx`, `model_version_parameters_param_idx`, `export_items_result_idx` | Joins from the parent side and the check when a parent row is deleted |

Foreign keys to the small reference tables (a handful of rows) are not indexed on purpose: an index on a column
with three or four distinct values would not be used.

## Views, procedures and triggers

| Object | Purpose |
|---|---|
| view `identity.users_masked` | Users without personal data |
| view `registry.shared_result_values` | Shared and public results with values and provenance, one row per parameter |
| view `retrieval.batch_progress` | Jobs per state for every batch |
| procedure `identity.anonymize_user(uuid)` | Erasure of an account |
| function `identity.purge_action_log()` | Retention of the action log |
| triggers on `registry.results`, `result_parameters`, `provenance_records` | Freeze shared results |
| trigger on `identity.users` | Maintain `updated_at` |

## Versioning of the structure

- The structure is created only by migrations, never by hand. Files in `migrations/` are numbered and applied
  in order; each has an `Up` and a `Down` part.
- Applied migrations are recorded in `public.schema_migrations`; running `migrate` again applies only new files.
- A released migration is never edited. A change is a new file, so the Git history of `migrations/` is the
  history of the database structure.
- Reference data are part of the structure (migration `0005`); test data are not, and live in `test-data/`.
- Changes after the first release, as new files: `0008` password-reset tokens (and two action types),
  `0009` the out-of-distribution threshold stored with each result, `0010` the outbox and inbox tables of the
  retrieval and registry services for the messages sent through RabbitMQ (transactional outbox, idempotent consumers;
  docs/architecture/README.md, section Communication), `0011` the threshold of `0009` added to what the trigger freezes
  on a shared result (`0007` was written before the column existed), `0012` the source, reduction pipeline and target of
  the input spectrum (US-5.1, US-5.2), on the spectrum and in the provenance record. Older rows say `not recorded`; the
  default stays, so that the previous version of the services still works after a rollback. `0013` fills in the details of
  older spectra whose origin is recorded (1,010 files of the ABC database, one file of the usability test and the sample
  file of the web interface), recognised by the SHA-256 of the file; for this it opens the freeze of shared provenance
  records once, because their new columns did not exist when they were shared.
- The `Down` part of `0005` removes the reference data and therefore works only while the data tables are empty.

## Test data

`test-data/01_test_data.sql` is invented: fictitious people, `example.org` addresses, generated checksums, an
8-bin demo grid and three illustrative parameters. It is not scientific data. It covers the edge cases used by
`verify.sh`: a user with two roles, an open erasure request, a log entry older than 12 months, a dataset whose
terms forbid export, a batch of 200 spectra with succeeded, failed, running and queued jobs, an empty batch,
private, shared and public results, flagged results, a delivered and a refused export.

`test-data/on-demand/registry_10000.sql` fills the registry to 10,000 searchable results for
`scripts/registry-search-check.mjs` (US-5.2, NFR-2). It is not loaded by `load-test-data.sh`.

## Known limitations

- The real wavelength grid and parameter list of the ABC database are not loaded yet; they are added by a
  migration after the dataset has been inspected.
- The schema for the evaluation service (calibration reports) is not designed yet.
- Posterior samples are not stored, only their summaries.

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code, SQL and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../README.md#use-of-ai-tools) in the root README.
