## Database {#sec:adr-db}

**Context.** Published values must stay unchanged and traceable (BG1), and personal data must be kept apart.

**Decision.** One PostgreSQL database holds 36 tables in four schemas, in third normal form (@@fig:er). Each of the four services that own them signs in with its own role and reaches only its own schema. The database itself enforces key rules: a spectrum cannot belong to two data splits, intervals must be nested around the median, and triggers freeze a shared result. A procedure erases the personal data of an account; a view masks them.

:::figure fig:er er-diagram.png 17cm
Main tables of the four schemas; dashed lines are references without a foreign key
:::

**Alternatives.** Four servers would isolate services better, but cost more. Foreign keys between schemas would protect references, but tie the services together.

**Requirements.** Keys, constraints, indexes, ten versioned migrations; 39 checks of the rules run in every build. *Limitation:* only summaries of the posteriors are stored, not the samples.
