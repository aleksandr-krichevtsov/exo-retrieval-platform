# Database: decision record and checklist {.appendix #app:adr-db}

**Status.** Accepted. First schema on 13 November 2026; last structural change, the tables for messages, on 4 December 2026.

**Context.** Published values must stay unchanged and traceable to spectrum, model and data (BG1, NFR-3). Private results must not be visible to others (US-5.4), and personal data must be deleted on request within 30 days. Four services own different data, so one service must not be able to change the data of another. The whole platform must still run on one small computer.

**Decision.** PostgreSQL 16 holds one database with 36 tables in four schemas: identity, catalog, retrieval and registry. The tables are in third normal form. Repeating groups are tables of their own (points of a spectrum, parameters of a result), and fixed lists are reference tables. Two values are repeated on purpose. The wavelength grid is stored with every point, so that a foreign key can guarantee that the point belongs to the grid of its spectrum. The provenance record keeps the checksums of the time of the run, because it must stay true if other rows change later. JSON is used in one place only: the messages that wait in the two outbox tables; their structure is fixed by the message schemas.

**Integrity.** Rules are enforced by the database, not only by the services: formats of e-mail addresses and hashes, positive uncertainties, nested intervals, a reason for every flagged result and every refused export, at most one open deletion request. The primary key of the split table makes it impossible for a spectrum to be in the training and the test data. Triggers freeze a shared result: its values, flag, score and provenance. Every write to several tables is one transaction; between services there are no common transactions, and unique keys make a repeated request harmless.

**Access.** No application uses the superuser. Each service signs in with its own role, which can read and write only its own schema and cannot create tables. A read-only role sees users only through a view that masks names and addresses. Passwords are stored as Argon2id hashes, and a constraint rejects anything else.

The rubric offers three kinds of databases; the platform is assessed as a transactional one, because it stores single results and never analyses large tables. @@tbl:db-alt gives the alternatives, @@tbl:db-lim the limitations and @@tbl:db-check the checklist. The complete schema is in @@app:db-schema.

:::table tbl:db-alt Alternatives for the database

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| One server for each service | Strongest isolation | Four servers to operate and pay for | Schemas and roles separate the data; a schema can move to its own server later without a change of its tables |
| Foreign keys between schemas | The database protects every reference | Services can no longer be released or moved separately | Eleven references are plain identifiers; the model version is checked through the catalog, the others come from the token or from a message |
| Document database | Flexible records | Rules such as nested intervals must be checked by the programs | The records have a fixed structure |
| Rules only in the services | Less SQL | One faulty service can store a wrong value | A wrong published value is the most harmful error |

:::

**Consequences.** *Positive:* wrong or changed values are refused even if a service has an error; the isolation can be tested; every change of the structure is a file in the version history. *Negative:* some rules exist both in SQL and in the services; references between schemas are not guarded by the database. *Neutral:* moving to a managed server needed a separate set-up script, because its administrator is not a superuser.

:::table tbl:db-lim Known limitations of the database

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| Only summaries of the posteriors are stored, not the 2,000 samples | Samples cannot be downloaded (US-2.3) | Store them as files with a checksum |
| The limit used for the reliability flag was added later and is not yet covered by the trigger | The registry service could change this one value of a shared result | A migration that extends the trigger |
| Deletion of an account and the yearly deletion of the log exist only as procedures of the database | The operator must start them by hand | An operation in the identity service and a scheduled job |
| No tables for calibration reports | Reports show only whether a model passed | Schema of an evaluation service |
| Sent and handled messages are never deleted | Two tables per service grow slowly | Daily deletion after 30 days |
| The search over 10,000 results was not timed (NFR-2) | The limit of 2 seconds is not proven at that size | Test with generated results |

:::

{{paths}} The detailed documentation is in db/README.md.

:::table tbl:db-check Requirements of the criterion Database (transactional databases)

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: data dictionary | Met | db/docs/data-dictionary.md | Generated from the database by db/scripts/generate_docs.py |
| Integrity and transactions described | Met | db/README.md | Read; paragraph "Integrity" above |
| Logical schema, clear picture | Met | @@app:db-schema | Compare with the data dictionary |
| Script that creates the structure | Met | db/migrations: ten files | docker compose run \-\-rm migrate |
| Modern relational system, third normal form | Met | PostgreSQL 16; db/README.md | @@app:db-schema |
| Keys, constraints, suitable data types | Met | db/migrations | db/scripts/verify.sh: {{db_checks}} checks |
| Created by migrations, stored in Git | Met | db/migrations | git log db/migrations |
| Test data with edge cases, reference data | Met | db/test-data; migration 0005 | db/scripts/load-test-data.sh |
| Roles; no superuser for the application | Met | db/bootstrap/00-roles.sh | First checks of verify.sh |
| New objects receive the right privileges | Met | Default privileges in the migrations 0001 to 0004 | Read |
| Hashed passwords | Met | services/identity/src/identity.service.ts | verify.sh: plain text is rejected |
| JSON only with a justified structure | Met | Migration 0010 | services/common/contracts: a schema for every message |
| Maximum: several types of database, if justified | Met | PostgreSQL; Redis as cache and for live data | @@app:adr-backend, @@app:adr-analytics |
| Layers from raw data to a data mart, if needed | Not needed | – | The platform has no analytical store; training data are prepared outside it |
| Versioned structure | Met | Table schema_migrations | Running migrate again changes nothing |
| Justified indexes | Met | db/README.md, table of indexes with their queries | Compare with db/migrations |
| Triggers, procedures, functions | Met | Migration 0007 | verify.sh: a shared result cannot be changed |
| Views | Met | Three views, migration 0006 | shared_result_values, batch_progress, users_masked |
| Masked personal data | Met | View users_masked; procedure anonymize_user | verify.sh: the read-only role sees only masked data |

:::
