## Database {#sec:adr-db}

**Context.** Published values must stay unchanged and traceable (BG1), and personal data must be kept apart.

**Decision.** One PostgreSQL database holds 36 tables in four schemas, in third normal form (@@fig:er; all columns in @@app:db-schema). Each of the four services that own them signs in with its own role and reaches only its own schema. The database itself enforces key rules: a spectrum cannot belong to two data splits, intervals must be nested around the median, and triggers freeze the values and the provenance of a shared result. When a user deletes the account, a procedure erases the personal data; a view masks them for reading.

:::figure fig:er er-diagram.png 17cm
Main tables of the four schemas; dashed lines are references without a foreign key
:::

**Alternatives.** Four servers would isolate services better, but cost more. Foreign keys between schemas would protect references, but tie the services together.

**Requirements** (@@app:adr-db)**.** Keys, constraints, indexes, 13 versioned migrations; {{db_checks}} checks of the rules run in every build. *Limitation:* only summaries of the posteriors are stored, not the samples.
