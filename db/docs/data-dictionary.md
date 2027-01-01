# Data dictionary

Generated from the database by `db/scripts/generate_docs.py`; the descriptions are the
`COMMENT ON` texts of the migrations. Do not edit by hand: change a migration and regenerate.

Legend: PK primary key, FK foreign key, UQ unique. Row counts are those of the test data.

## Schema `identity`

Identity service: user accounts, roles, erasure requests and the log of user actions.

### Table `identity.action_log`

Record of user actions (uploads, exports, sign-ins); kept 12 months (BA 2.8).

Rows in the test data: 7.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `action_id` | bigint | no | identity | PK | Log entry number. |
| `user_id` | uuid | no |  | FK | Who acted. |
| `action_type_id` | smallint | no |  | FK | What kind of action. |
| `occurred_at` | timestamp with time zone | no | now() |  | When it happened. |
| `entity_id` | uuid | yes |  |  | Identifier of the affected object in another service (spectrum, export); no foreign key by design. |
| `correlation_id` | uuid | yes |  |  | Correlation ID of the request, to find the same request in service logs. |

Constraints:

- `action_log_pkey`: `PRIMARY KEY (action_id)`
- `action_log_action_type_id_fkey`: `FOREIGN KEY (action_type_id) REFERENCES identity.action_types(action_type_id)`
- `action_log_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES identity.users(user_id) ON DELETE CASCADE`

Indexes (besides those of the keys):

- `action_log_time_idx`: `btree (occurred_at)`
- `action_log_user_time_idx`: `btree (user_id, occurred_at DESC)`

Privileges: `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.action_types`

Reference table: kinds of user actions that are logged.

Rows in the test data: 8.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `action_type_id` | smallint | no |  | PK | Action type identifier. |
| `code` | text | no |  | UQ | Machine name: sign_in, upload_spectrum, export_results, ... |
| `description` | text | no |  |  | Meaning of the action type. |

Constraints:

- `action_types_pkey`: `PRIMARY KEY (action_type_id)`
- `action_types_code_key`: `UNIQUE (code)`
- `action_types_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.deletion_requests`

Requests to erase an account; must be completed within 30 days (BA 2.8).

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `request_id` | uuid | no | gen_random_uuid() | PK | Request identifier. |
| `user_id` | uuid | no |  | FK | Account to erase. |
| `requested_at` | timestamp with time zone | no | now() |  | When the user asked for erasure. |
| `due_at` | timestamp with time zone | no | (now() + '30 days'::interval) |  | Deadline for the erasure: at most 30 days after the request. |
| `completed_at` | timestamp with time zone | yes |  |  | When the account was anonymised; NULL while open. Only one open request per user. |

Constraints:

- `deletion_requests_pkey`: `PRIMARY KEY (request_id)`
- `deletion_requests_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES identity.users(user_id) ON DELETE CASCADE`
- `deletion_requests_check`: `CHECK (((due_at > requested_at) AND ((due_at - requested_at) <= '30 days'::interval)))`
- `deletion_requests_check1`: `CHECK (((completed_at IS NULL) OR (completed_at >= requested_at)))`

Indexes (besides those of the keys):

- `deletion_requests_open_uq`: `btree (user_id) WHERE (completed_at IS NULL)` (unique)

Privileges: `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.password_reset_tokens`

One-time tokens for resetting a forgotten password; valid for at most one hour, usable once.

Rows in the test data: 0.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `token_id` | uuid | no | gen_random_uuid() | PK | Token record identifier. |
| `user_id` | uuid | no |  | FK | Account whose password may be reset. |
| `token_sha256` | text | no |  | UQ | SHA-256 of the token sent by e-mail; the token itself is never stored. |
| `created_at` | timestamp with time zone | no | now() |  | When the reset was requested. |
| `expires_at` | timestamp with time zone | no | (now() + '00:30:00'::interval) |  | After this time the token is refused (default 30 minutes, at most 1 hour). |
| `used_at` | timestamp with time zone | yes |  |  | When the token was used; a used token is refused. |

Constraints:

- `password_reset_tokens_pkey`: `PRIMARY KEY (token_id)`
- `password_reset_tokens_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES identity.users(user_id) ON DELETE CASCADE`
- `password_reset_tokens_token_sha256_key`: `UNIQUE (token_sha256)`
- `password_reset_tokens_check`: `CHECK (((expires_at > created_at) AND ((expires_at - created_at) <= '01:00:00'::interval)))`
- `password_reset_tokens_check1`: `CHECK (((used_at IS NULL) OR (used_at >= created_at)))`
- `password_reset_tokens_token_sha256_check`: `CHECK ((token_sha256 ~ '^[0-9a-f]{64}$'::text))`

Indexes (besides those of the keys):

- `password_reset_tokens_user_idx`: `btree (user_id, created_at DESC)`

Privileges: `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.roles`

Reference table: application roles (US-5.4).

Rows in the test data: 3.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `role_id` | smallint | no |  | PK | Role identifier (fixed by the reference-data migration). |
| `code` | text | no |  | UQ | Machine name of the role: researcher, curator, admin. |
| `description` | text | no |  |  | What the role is allowed to do. |

Constraints:

- `roles_pkey`: `PRIMARY KEY (role_id)`
- `roles_code_key`: `UNIQUE (code)`
- `roles_code_check`: `CHECK (((code = lower(code)) AND ((length(code) >= 3) AND (length(code) <= 30))))`

Privileges: `app_read`: SELECT; `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.user_roles`

Which roles a user has (many-to-many).

Rows in the test data: 10.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | no |  | FK, PK | The user. |
| `role_id` | smallint | no |  | FK, PK | The role. |
| `granted_at` | timestamp with time zone | no | now() |  | When the role was granted. |
| `granted_by` | uuid | yes |  | FK | Administrator who granted the role; NULL for self-registration. |

Constraints:

- `user_roles_pkey`: `PRIMARY KEY (user_id, role_id)`
- `user_roles_granted_by_fkey`: `FOREIGN KEY (granted_by) REFERENCES identity.users(user_id) ON DELETE SET NULL`
- `user_roles_role_id_fkey`: `FOREIGN KEY (role_id) REFERENCES identity.roles(role_id)`
- `user_roles_user_id_fkey`: `FOREIGN KEY (user_id) REFERENCES identity.users(user_id) ON DELETE CASCADE`

Indexes (besides those of the keys):

- `user_roles_role_idx`: `btree (role_id)`

Privileges: `app_read`: SELECT; `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `identity.users`

User accounts. The only personal data in the platform (BA 2.8).

Rows in the test data: 9.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | no | gen_random_uuid() | PK | User identifier; other schemas store it without a foreign key. |
| `email` | text | no |  |  | E-mail address (personal data); unique regardless of letter case. |
| `full_name` | text | no |  |  | Full name (personal data). |
| `password_hash` | text | no |  |  | Argon2id hash of the password; plain-text passwords are never stored. |
| `is_active` | boolean | no | true |  | False when the account is disabled or anonymised. |
| `created_at` | timestamp with time zone | no | now() |  | When the account was created. |
| `updated_at` | timestamp with time zone | no | now() |  | When the account was last changed (set by trigger). |
| `anonymized_at` | timestamp with time zone | yes |  |  | When personal data were erased on request; NULL for normal accounts. |

Constraints:

- `users_pkey`: `PRIMARY KEY (user_id)`
- `users_check`: `CHECK ((updated_at >= created_at))`
- `users_email_check`: `CHECK (((email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text) AND (length(email) <= 254)))`
- `users_full_name_check`: `CHECK (((length(btrim(full_name)) >= 1) AND (length(btrim(full_name)) <= 200)))`
- `users_password_hash_check`: `CHECK ((password_hash ~~ '$argon2id$%'::text))`

Indexes (besides those of the keys):

- `users_email_lower_uq`: `btree (lower(email))` (unique)

Triggers:

- `users_touch_updated_at`: `BEFORE UPDATE`

Privileges: `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### View `identity.users_masked`

Users with masked e-mail and name. The read-only role gets this view instead of the table.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `user_id` | uuid | yes |  |  |  |
| `email_masked` | text | yes |  |  |  |
| `name_initial` | text | yes |  |  |  |
| `is_active` | boolean | yes |  |  |  |
| `created_at` | timestamp with time zone | yes |  |  |  |

Privileges: `app_read`: SELECT; `identity_rw`: DELETE, INSERT, SELECT, UPDATE.

### Functions and procedures of `identity`

- procedure `identity.anonymize_user(IN p_user_id uuid)`: Erases the personal data of an account, removes its reset tokens and closes its deletion request.
- function `identity.purge_action_log()`: Deletes action-log entries older than 12 months; returns how many were deleted.
- function `identity.touch_updated_at()`

## Schema `catalog`

Catalog service: datasets, licences, fixed data splits, models and model versions.

### Table `catalog.dataset_splits`

Fixed splits of a dataset version: one row per split type.

Rows in the test data: 3.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `dataset_split_id` | uuid | no | gen_random_uuid() | PK, UQ | Split identifier. |
| `dataset_version_id` | uuid | no |  | FK, UQ | Dataset version that is split. |
| `split_type_id` | smallint | no |  | FK, UQ | Kind of split. |
| `random_seed` | integer | yes |  |  | Seed used to draw the split; NULL when the split is given by the dataset authors. |
| `created_at` | timestamp with time zone | no | now() |  | When the split was fixed. |

Constraints:

- `dataset_splits_pkey`: `PRIMARY KEY (dataset_split_id)`
- `dataset_splits_dataset_version_id_fkey`: `FOREIGN KEY (dataset_version_id) REFERENCES catalog.dataset_versions(dataset_version_id)`
- `dataset_splits_split_type_id_fkey`: `FOREIGN KEY (split_type_id) REFERENCES catalog.split_types(split_type_id)`
- `dataset_splits_dataset_split_id_dataset_version_id_key`: `UNIQUE (dataset_split_id, dataset_version_id)`
- `dataset_splits_dataset_version_id_split_type_id_key`: `UNIQUE (dataset_version_id, split_type_id)`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.dataset_versions`

Immutable versions of a dataset, identified by checksum (US-1.1).

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `dataset_version_id` | uuid | no | gen_random_uuid() | PK | Dataset version identifier; other schemas store it without a foreign key. |
| `dataset_id` | uuid | no |  | FK, UQ | Dataset this version belongs to. |
| `version_label` | text | no |  | UQ | Version label, unique inside the dataset. |
| `checksum_sha256` | character(64) | no |  |  | SHA-256 of the imported files (lower-case hex). |
| `instance_count` | integer | no |  |  | Number of instances (spectra) in this version. |
| `registered_at` | timestamp with time zone | no | now() |  | When the version was imported. |

Constraints:

- `dataset_versions_pkey`: `PRIMARY KEY (dataset_version_id)`
- `dataset_versions_dataset_id_fkey`: `FOREIGN KEY (dataset_id) REFERENCES catalog.datasets(dataset_id)`
- `dataset_versions_dataset_id_version_label_key`: `UNIQUE (dataset_id, version_label)`
- `dataset_versions_checksum_sha256_check`: `CHECK ((checksum_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `dataset_versions_instance_count_check`: `CHECK ((instance_count >= 0))`
- `dataset_versions_version_label_check`: `CHECK (((length(version_label) >= 1) AND (length(version_label) <= 40)))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.datasets`

Datasets known to the platform, each with its source and terms of use (US-1.3).

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `dataset_id` | uuid | no | gen_random_uuid() | PK | Dataset identifier. |
| `code` | text | no |  | UQ | Short machine name, for example abc or adc-2025. |
| `name` | text | no |  |  | Human-readable name. |
| `source_url` | text | no |  |  | Where the dataset is published. |
| `licence_id` | smallint | no |  | FK | Licence of the dataset. |
| `redistribution_allowed` | boolean | no |  |  | Whether the terms of use allow passing the data on. |
| `derived_export_allowed` | boolean | no |  |  | Whether results derived from the dataset may be exported; false makes the export refuse them (US-1.3). |
| `terms_note` | text | yes |  |  | Extra terms beyond the licence, for example competition rules. |
| `created_at` | timestamp with time zone | no | now() |  | When the dataset was registered. |

Constraints:

- `datasets_pkey`: `PRIMARY KEY (dataset_id)`
- `datasets_licence_id_fkey`: `FOREIGN KEY (licence_id) REFERENCES catalog.licences(licence_id)`
- `datasets_code_key`: `UNIQUE (code)`
- `datasets_code_check`: `CHECK ((code ~ '^[a-z0-9-]{2,40}$'::text))`
- `datasets_source_url_check`: `CHECK ((source_url ~ '^https://'::text))`

Indexes (besides those of the keys):

- `datasets_licence_idx`: `btree (licence_id)`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.licences`

Reference table: licences of the datasets.

Rows in the test data: 2.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `licence_id` | smallint | no |  | PK | Licence identifier. |
| `code` | text | no |  | UQ | SPDX-style code, for example CC-BY-4.0. |
| `name` | text | no |  |  | Full name of the licence. |
| `url` | text | no |  |  | Link to the licence text. |
| `commercial_use_allowed` | boolean | no |  |  | Whether the licence allows commercial use. |

Constraints:

- `licences_pkey`: `PRIMARY KEY (licence_id)`
- `licences_code_key`: `UNIQUE (code)`
- `licences_url_check`: `CHECK ((url ~ '^https://'::text))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.model_statuses`

Reference table: life-cycle states of a model version.

Rows in the test data: 3.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `model_status_id` | smallint | no |  | PK | Status identifier. |
| `code` | text | no |  | UQ | Machine name: candidate, active, retired. |
| `description` | text | no |  |  | Meaning of the status. |

Constraints:

- `model_statuses_pkey`: `PRIMARY KEY (model_status_id)`
- `model_statuses_code_key`: `UNIQUE (code)`
- `model_statuses_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.model_version_parameters`

Which parameters a model version outputs (many-to-many).

Rows in the test data: 6.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `model_version_id` | uuid | no |  | FK, PK | The model version. |
| `parameter_id` | smallint | no |  | FK, PK | A parameter it retrieves. |

Constraints:

- `model_version_parameters_pkey`: `PRIMARY KEY (model_version_id, parameter_id)`
- `model_version_parameters_model_version_id_fkey`: `FOREIGN KEY (model_version_id) REFERENCES catalog.model_versions(model_version_id) ON DELETE CASCADE`
- `model_version_parameters_parameter_id_fkey`: `FOREIGN KEY (parameter_id) REFERENCES catalog.parameters(parameter_id)`

Indexes (besides those of the keys):

- `model_version_parameters_param_idx`: `btree (parameter_id)`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.model_versions`

Trained versions of a model, tied to the data they were trained on.

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `model_version_id` | uuid | no | gen_random_uuid() | PK | Model version identifier; other schemas store it without a foreign key. |
| `model_id` | uuid | no |  | FK, UQ | Model this version belongs to. |
| `version_label` | text | no |  | UQ | Version label, unique inside the model. |
| `trained_on_dataset_version_id` | uuid | no |  | FK | Dataset version used for training; its terms decide whether results may be exported. |
| `artifact_sha256` | character(64) | no |  |  | SHA-256 of the model file (lower-case hex). |
| `model_status_id` | smallint | no |  | FK | Life-cycle status. |
| `calibration_passed` | boolean | no | false |  | True when the version has passed its calibration report (precondition of UC-1). |
| `created_at` | timestamp with time zone | no | now() |  | When the version was registered. |

Constraints:

- `model_versions_pkey`: `PRIMARY KEY (model_version_id)`
- `model_versions_model_id_fkey`: `FOREIGN KEY (model_id) REFERENCES catalog.models(model_id)`
- `model_versions_model_status_id_fkey`: `FOREIGN KEY (model_status_id) REFERENCES catalog.model_statuses(model_status_id)`
- `model_versions_trained_on_dataset_version_id_fkey`: `FOREIGN KEY (trained_on_dataset_version_id) REFERENCES catalog.dataset_versions(dataset_version_id)`
- `model_versions_model_id_version_label_key`: `UNIQUE (model_id, version_label)`
- `model_versions_artifact_sha256_check`: `CHECK ((artifact_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `model_versions_version_label_check`: `CHECK (((length(version_label) >= 1) AND (length(version_label) <= 40)))`

Indexes (besides those of the keys):

- `model_versions_dataset_idx`: `btree (trained_on_dataset_version_id)`
- `model_versions_status_idx`: `btree (model_status_id)`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.models`

Models of the pipeline: stage 1 extracts the spectrum, stage 2 retrieves the parameters.

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `model_id` | uuid | no | gen_random_uuid() | PK | Model identifier. |
| `code` | text | no |  | UQ | Short machine name. |
| `name` | text | no |  |  | Human-readable name. |
| `stage` | smallint | no |  |  | Pipeline stage: 1 = signal extraction, 2 = atmospheric retrieval. |
| `description` | text | yes |  |  | Optional description. |

Constraints:

- `models_pkey`: `PRIMARY KEY (model_id)`
- `models_code_key`: `UNIQUE (code)`
- `models_code_check`: `CHECK ((code ~ '^[a-z0-9-]{2,40}$'::text))`
- `models_stage_check`: `CHECK ((stage = ANY (ARRAY[1, 2])))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.parameters`

Reference table: atmospheric parameters that models can retrieve.

Rows in the test data: 6.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `parameter_id` | smallint | no |  | PK | Parameter identifier; other schemas store it without a foreign key. |
| `code` | text | no |  | UQ | Machine name of the parameter. |
| `name` | text | no |  |  | Human-readable name. |
| `unit` | text | no |  |  | Unit of the value; "dimensionless" or "log10 mixing ratio" where applicable. |
| `description` | text | yes |  |  | Optional explanation. |

Constraints:

- `parameters_pkey`: `PRIMARY KEY (parameter_id)`
- `parameters_code_key`: `UNIQUE (code)`
- `parameters_code_check`: `CHECK ((code ~ '^[a-z0-9_]{1,40}$'::text))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.split_instances`

Which split each instance belongs to. The primary key makes it impossible for an instance to be in two splits (US-1.1).

Rows in the test data: 0.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `dataset_version_id` | uuid | no |  | FK, PK | Dataset version of the instance. |
| `instance_key` | text | no |  | PK | Identifier of the instance inside the dataset files. |
| `dataset_split_id` | uuid | no |  | FK | Split the instance is assigned to; must be a split of the same dataset version. |

Constraints:

- `split_instances_pkey`: `PRIMARY KEY (dataset_version_id, instance_key)`
- `split_instances_dataset_split_id_dataset_version_id_fkey`: `FOREIGN KEY (dataset_split_id, dataset_version_id) REFERENCES catalog.dataset_splits(dataset_split_id, dataset_version_id)`
- `split_instances_instance_key_check`: `CHECK (((length(instance_key) >= 1) AND (length(instance_key) <= 100)))`

Indexes (besides those of the keys):

- `split_instances_split_idx`: `btree (dataset_split_id)`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `catalog.split_types`

Reference table: kinds of data split.

Rows in the test data: 4.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `split_type_id` | smallint | no |  | PK | Split type identifier. |
| `code` | text | no |  | UQ | Machine name: train, validation, held_out, test. |
| `description` | text | no |  |  | What the split is used for. |

Constraints:

- `split_types_pkey`: `PRIMARY KEY (split_type_id)`
- `split_types_code_key`: `UNIQUE (code)`
- `split_types_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `catalog_rw`: DELETE, INSERT, SELECT, UPDATE.

## Schema `retrieval`

Retrieval service: uploaded spectra, batches and retrieval jobs.

### Table `retrieval.batches`

A batch groups the jobs submitted together, for example 1,000 spectra (US-2.2, K1).

Rows in the test data: 2.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `batch_id` | uuid | no | gen_random_uuid() | PK | Batch identifier. |
| `owner_user_id` | uuid | no |  |  | User who submitted the batch (identity.users.user_id; no foreign key). |
| `label` | text | no |  |  | Name given by the user. |
| `submitted_at` | timestamp with time zone | no | now() |  | When the batch was submitted. |

Constraints:

- `batches_pkey`: `PRIMARY KEY (batch_id)`
- `batches_label_check`: `CHECK (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 120)))`

Indexes (besides those of the keys):

- `batches_owner_time_idx`: `btree (owner_user_id, submitted_at DESC)`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.grid_bins`

Bins of a wavelength grid.

Rows in the test data: 52.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `grid_id` | smallint | no |  | FK, PK, UQ | Grid the bin belongs to. |
| `bin_index` | smallint | no |  | PK | Position of the bin in the grid, starting at 0. |
| `wavelength_um` | numeric(9,6) | no |  | UQ | Central wavelength of the bin, micrometres. |

Constraints:

- `grid_bins_pkey`: `PRIMARY KEY (grid_id, bin_index)`
- `grid_bins_grid_id_fkey`: `FOREIGN KEY (grid_id) REFERENCES retrieval.wavelength_grids(grid_id) ON DELETE CASCADE`
- `grid_bins_grid_id_wavelength_um_key`: `UNIQUE (grid_id, wavelength_um)`
- `grid_bins_bin_index_check`: `CHECK ((bin_index >= 0))`
- `grid_bins_wavelength_um_check`: `CHECK ((wavelength_um > (0)::numeric))`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.inbox`

Messages the retrieval service has already handled (idempotent consumers).

Rows in the test data: 903.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `message_id` | uuid | no |  | PK | AMQP message ID of the handled message. |
| `message_type` | text | no |  |  | Message name of the AsyncAPI description. |
| `handled_at` | timestamp with time zone | no | now() |  | When the change caused by the message was committed. |

Constraints:

- `inbox_pkey`: `PRIMARY KEY (message_id)`
- `inbox_message_type_check`: `CHECK (((length(message_type) >= 1) AND (length(message_type) <= 100)))`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.job_statuses`

Reference table: states of a retrieval job.

Rows in the test data: 4.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `job_status_id` | smallint | no |  | PK | Status identifier. |
| `code` | text | no |  | UQ | Machine name: queued, running, succeeded, failed. |
| `is_final` | boolean | no |  |  | True for states that end the job. |
| `description` | text | no |  |  | Meaning of the status. |

Constraints:

- `job_statuses_pkey`: `PRIMARY KEY (job_status_id)`
- `job_statuses_code_key`: `UNIQUE (code)`
- `job_statuses_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.jobs`

One retrieval run: a spectrum processed by one model version.

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `job_id` | uuid | no | gen_random_uuid() | PK | Job identifier; the registry stores it without a foreign key. |
| `spectrum_id` | uuid | no |  | FK, UQ | Input spectrum. |
| `batch_id` | uuid | yes |  | FK | Batch the job belongs to; NULL for a single upload. |
| `model_version_id` | uuid | no |  | UQ | Model version used (catalog.model_versions; no foreign key across services). |
| `job_status_id` | smallint | no |  | FK | Current state. |
| `submitted_at` | timestamp with time zone | no | now() |  | When the job was queued. |
| `started_at` | timestamp with time zone | yes |  |  | When processing started. |
| `finished_at` | timestamp with time zone | yes |  |  | When processing ended; cannot be earlier than the start. |
| `error_message` | text | yes |  |  | Reason of a failure; only finished jobs can have it. |
| `correlation_id` | uuid | yes |  |  | Correlation ID of the request that created the job. |

Constraints:

- `jobs_pkey`: `PRIMARY KEY (job_id)`
- `jobs_batch_id_fkey`: `FOREIGN KEY (batch_id) REFERENCES retrieval.batches(batch_id)`
- `jobs_job_status_id_fkey`: `FOREIGN KEY (job_status_id) REFERENCES retrieval.job_statuses(job_status_id)`
- `jobs_spectrum_id_fkey`: `FOREIGN KEY (spectrum_id) REFERENCES retrieval.spectra(spectrum_id)`
- `jobs_spectrum_id_model_version_id_key`: `UNIQUE (spectrum_id, model_version_id)`
- `jobs_check`: `CHECK (((started_at IS NULL) OR (started_at >= submitted_at)))`
- `jobs_check1`: `CHECK (((finished_at IS NULL) OR ((started_at IS NOT NULL) AND (finished_at >= started_at))))`
- `jobs_check2`: `CHECK (((error_message IS NULL) OR (finished_at IS NOT NULL)))`

Indexes (besides those of the keys):

- `jobs_batch_idx`: `btree (batch_id) WHERE (batch_id IS NOT NULL)`
- `jobs_status_time_idx`: `btree (job_status_id, submitted_at)`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.outbox`

Messages of the retrieval service waiting to be published to RabbitMQ (transactional outbox).

Rows in the test data: 903.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `message_id` | uuid | no | gen_random_uuid() | PK | AMQP message ID; consumers use it to recognise a repeated delivery. |
| `exchange` | text | no |  |  | RabbitMQ exchange: exo.commands (work for one consumer) or exo.events (domain events for every subscriber). |
| `routing_key` | text | no |  |  | Routing key, for example inference.request or retrieval.result.produced. |
| `message_type` | text | no |  |  | Message name of the AsyncAPI description, for example InferenceRequested. |
| `payload` | jsonb | no |  |  | Message body (JSON), valid against the message schema. |
| `headers` | jsonb | no | '{}'::jsonb |  | AMQP headers captured when the message was written: correlation ID and trace context (traceparent). |
| `created_at` | timestamp with time zone | no | now() |  | When the message was written, in the transaction of the change it announces. |
| `published_at` | timestamp with time zone | yes |  |  | When the broker confirmed the message; NULL while it waits. |
| `attempts` | integer | no | 0 |  | How many times publishing failed. |
| `last_error` | text | yes |  |  | Last publishing error, for the operator. |

Constraints:

- `outbox_pkey`: `PRIMARY KEY (message_id)`
- `outbox_attempts_check`: `CHECK ((attempts >= 0))`
- `outbox_check`: `CHECK (((published_at IS NULL) OR (published_at >= created_at)))`
- `outbox_exchange_check`: `CHECK ((exchange = ANY (ARRAY['exo.commands'::text, 'exo.events'::text])))`
- `outbox_message_type_check`: `CHECK (((length(message_type) >= 1) AND (length(message_type) <= 100)))`
- `outbox_routing_key_check`: `CHECK (((length(routing_key) >= 1) AND (length(routing_key) <= 100)))`

Indexes (besides those of the keys):

- `outbox_pending_idx`: `btree (created_at) WHERE (published_at IS NULL)`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.spectra`

Spectra uploaded by users. A spectrum is private to its owner (US-5.4).

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `spectrum_id` | uuid | no | gen_random_uuid() | PK, UQ | Spectrum identifier. |
| `owner_user_id` | uuid | no |  | UQ | User who uploaded it (identity.users.user_id; no foreign key across services). |
| `grid_id` | smallint | no |  | FK, UQ | Wavelength grid the spectrum was validated against. |
| `original_filename` | text | no |  |  | Name of the uploaded file. |
| `checksum_sha256` | character(64) | no |  | UQ | SHA-256 of the uploaded file; the same user cannot upload the same file twice. |
| `uploaded_at` | timestamp with time zone | no | now() |  | When the file was uploaded. |
| `source` | text | no | 'not recorded'::text |  | Where the spectrum comes from (observatory and instrument, archive or simulation), as stated by the uploader. |
| `reduction_pipeline` | text | no | 'not recorded'::text |  | Software and steps that produced the spectrum from the observation or simulation, as stated by the uploader. |
| `target_name` | text | yes |  |  | Name of the observed planet or object; optional. |

Constraints:

- `spectra_pkey`: `PRIMARY KEY (spectrum_id)`
- `spectra_grid_id_fkey`: `FOREIGN KEY (grid_id) REFERENCES retrieval.wavelength_grids(grid_id)`
- `spectra_owner_user_id_checksum_sha256_key`: `UNIQUE (owner_user_id, checksum_sha256)`
- `spectra_spectrum_id_grid_id_key`: `UNIQUE (spectrum_id, grid_id)`
- `spectra_checksum_sha256_check`: `CHECK ((checksum_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `spectra_original_filename_check`: `CHECK (((length(original_filename) >= 1) AND (length(original_filename) <= 255)))`
- `spectra_reduction_pipeline_check`: `CHECK (((length(btrim(reduction_pipeline)) >= 1) AND (length(btrim(reduction_pipeline)) <= 200)))`
- `spectra_source_check`: `CHECK (((length(btrim(source)) >= 1) AND (length(btrim(source)) <= 200)))`
- `spectra_target_name_check`: `CHECK (((length(btrim(target_name)) >= 1) AND (length(btrim(target_name)) <= 100)))`

Indexes (besides those of the keys):

- `spectra_owner_time_idx`: `btree (owner_user_id, uploaded_at DESC)`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.spectrum_points`

Values of a spectrum, one row per wavelength bin. The keys guarantee that every point lies on the grid of its spectrum.

Rows in the test data: 15652.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `spectrum_id` | uuid | no |  | FK, PK | Spectrum the point belongs to. |
| `grid_id` | smallint | no |  | FK | Grid of the spectrum (repeated so that the bin can be checked by a foreign key). |
| `bin_index` | smallint | no |  | FK, PK | Wavelength bin of the point. |
| `transit_depth` | double precision | no |  |  | Transit depth (fraction of starlight blocked), between 0 and 1. |
| `depth_uncertainty` | double precision | no |  |  | One-sigma uncertainty of the transit depth; must be positive. |

Constraints:

- `spectrum_points_pkey`: `PRIMARY KEY (spectrum_id, bin_index)`
- `spectrum_points_grid_id_bin_index_fkey`: `FOREIGN KEY (grid_id, bin_index) REFERENCES retrieval.grid_bins(grid_id, bin_index)`
- `spectrum_points_spectrum_id_grid_id_fkey`: `FOREIGN KEY (spectrum_id, grid_id) REFERENCES retrieval.spectra(spectrum_id, grid_id) ON DELETE CASCADE`
- `spectrum_points_depth_uncertainty_check`: `CHECK ((depth_uncertainty > (0)::double precision))`
- `spectrum_points_transit_depth_check`: `CHECK (((transit_depth > (0)::double precision) AND (transit_depth < (1)::double precision)))`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `retrieval.wavelength_grids`

Reference table: wavelength grids that uploaded spectra are validated against (UC-1, step 2).

Rows in the test data: 1.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `grid_id` | smallint | no |  | PK | Grid identifier. |
| `code` | text | no |  | UQ | Short machine name of the grid. |
| `description` | text | no |  |  | Where the grid comes from. |
| `bin_count` | smallint | no |  |  | Number of wavelength bins in the grid. |

Constraints:

- `wavelength_grids_pkey`: `PRIMARY KEY (grid_id)`
- `wavelength_grids_code_key`: `UNIQUE (code)`
- `wavelength_grids_bin_count_check`: `CHECK ((bin_count > 0))`
- `wavelength_grids_code_check`: `CHECK ((code ~ '^[a-z0-9-]{2,40}$'::text))`

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

### View `retrieval.batch_progress`

Number of jobs per state for every batch.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `batch_id` | uuid | yes |  |  |  |
| `owner_user_id` | uuid | yes |  |  |  |
| `label` | text | yes |  |  |  |
| `submitted_at` | timestamp with time zone | yes |  |  |  |
| `jobs_total` | bigint | yes |  |  |  |
| `jobs_succeeded` | bigint | yes |  |  |  |
| `jobs_failed` | bigint | yes |  |  |  |
| `jobs_open` | bigint | yes |  |  |  |
| `last_finished_at` | timestamp with time zone | yes |  |  |  |

Privileges: `app_read`: SELECT; `retrieval_rw`: DELETE, INSERT, SELECT, UPDATE.

## Schema `registry`

Registry service: results with provenance records, visibility and exports.

### Table `registry.export_formats`

Reference table: file formats of an export (US-6.1).

Rows in the test data: 2.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `export_format_id` | smallint | no |  | PK | Format identifier. |
| `code` | text | no |  | UQ | Machine name: csv, json. |
| `media_type` | text | no |  |  | Media type of the file. |

Constraints:

- `export_formats_pkey`: `PRIMARY KEY (export_format_id)`
- `export_formats_code_key`: `UNIQUE (code)`
- `export_formats_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.export_items`

Results included in an export (many-to-many).

Rows in the test data: 0.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `export_id` | uuid | no |  | FK, PK | The export. |
| `result_id` | uuid | no |  | FK, PK | A result in it. |

Constraints:

- `export_items_pkey`: `PRIMARY KEY (export_id, result_id)`
- `export_items_export_id_fkey`: `FOREIGN KEY (export_id) REFERENCES registry.exports(export_id) ON DELETE CASCADE`
- `export_items_result_id_fkey`: `FOREIGN KEY (result_id) REFERENCES registry.results(result_id)`

Indexes (besides those of the keys):

- `export_items_result_idx`: `btree (result_id)`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.exports`

Export requests. A request is refused when a result derives from data whose terms forbid it (US-1.3, UC-2 A1).

Rows in the test data: 0.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `export_id` | uuid | no | gen_random_uuid() | PK | Export identifier. |
| `requested_by_user_id` | uuid | no |  |  | User who asked for the export (identity; no foreign key). |
| `export_format_id` | smallint | no |  | FK | File format. |
| `requested_at` | timestamp with time zone | no | now() |  | When the export was requested. |
| `is_refused` | boolean | no | false |  | True when the export was refused. |
| `refusal_reason` | text | yes |  |  | Terms that caused the refusal; present exactly when the export is refused. |

Constraints:

- `exports_pkey`: `PRIMARY KEY (export_id)`
- `exports_export_format_id_fkey`: `FOREIGN KEY (export_format_id) REFERENCES registry.export_formats(export_format_id)`
- `exports_check`: `CHECK ((is_refused = (refusal_reason IS NOT NULL)))`

Indexes (besides those of the keys):

- `exports_user_time_idx`: `btree (requested_by_user_id, requested_at DESC)`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.inbox`

Messages the registry service has already handled (idempotent consumers).

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `message_id` | uuid | no |  | PK | AMQP message ID of the handled message. |
| `message_type` | text | no |  |  | Message name of the AsyncAPI description. |
| `handled_at` | timestamp with time zone | no | now() |  | When the change caused by the message was committed. |

Constraints:

- `inbox_pkey`: `PRIMARY KEY (message_id)`
- `inbox_message_type_check`: `CHECK (((length(message_type) >= 1) AND (length(message_type) <= 100)))`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.outbox`

Messages of the registry service waiting to be published to RabbitMQ (transactional outbox).

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `message_id` | uuid | no | gen_random_uuid() | PK | AMQP message ID; consumers use it to recognise a repeated delivery. |
| `exchange` | text | no |  |  | RabbitMQ exchange: exo.commands (work for one consumer) or exo.events (domain events for every subscriber). |
| `routing_key` | text | no |  |  | Routing key, for example registry.result.stored. |
| `message_type` | text | no |  |  | Message name of the AsyncAPI description, for example ResultStored. |
| `payload` | jsonb | no |  |  | Message body (JSON), valid against the message schema. |
| `headers` | jsonb | no | '{}'::jsonb |  | AMQP headers captured when the message was written: correlation ID and trace context (traceparent). |
| `created_at` | timestamp with time zone | no | now() |  | When the message was written, in the transaction of the change it announces. |
| `published_at` | timestamp with time zone | yes |  |  | When the broker confirmed the message; NULL while it waits. |
| `attempts` | integer | no | 0 |  | How many times publishing failed. |
| `last_error` | text | yes |  |  | Last publishing error, for the operator. |

Constraints:

- `outbox_pkey`: `PRIMARY KEY (message_id)`
- `outbox_attempts_check`: `CHECK ((attempts >= 0))`
- `outbox_check`: `CHECK (((published_at IS NULL) OR (published_at >= created_at)))`
- `outbox_exchange_check`: `CHECK ((exchange = ANY (ARRAY['exo.commands'::text, 'exo.events'::text])))`
- `outbox_message_type_check`: `CHECK (((length(message_type) >= 1) AND (length(message_type) <= 100)))`
- `outbox_routing_key_check`: `CHECK (((length(routing_key) >= 1) AND (length(routing_key) <= 100)))`

Indexes (besides those of the keys):

- `outbox_pending_idx`: `btree (created_at) WHERE (published_at IS NULL)`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.provenance_records`

Provenance of a result after W3C PROV: entities (spectrum, model, data), the activity (the run) and the agents (user, service). Exactly one per result (NFR-3).

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `result_id` | uuid | no |  | FK, PK | Result described by the record. |
| `spectrum_sha256` | character(64) | no |  |  | Entity: checksum of the input spectrum file. |
| `model_artifact_sha256` | character(64) | no |  |  | Entity: checksum of the model file. |
| `dataset_version_id` | uuid | no |  |  | Entity: dataset version the model was trained on (catalog; no foreign key). |
| `software_version` | text | no |  |  | Version of the inference software. |
| `activity_started_at` | timestamp with time zone | no |  |  | Activity: start of the retrieval run. |
| `activity_ended_at` | timestamp with time zone | no |  |  | Activity: end of the retrieval run. |
| `agent_user_id` | uuid | no |  |  | Agent: user who started the run (identity; no foreign key). |
| `agent_service` | text | no |  |  | Agent: service that executed the run. |
| `spectrum_source` | text | no | 'not recorded'::text |  | Entity: source of the input spectrum. |
| `reduction_pipeline` | text | no | 'not recorded'::text |  | Entity: reduction pipeline of the input spectrum. |
| `target_name` | text | yes |  |  | Entity: target of the input spectrum (US-5.2 search); NULL when not given. |

Constraints:

- `provenance_records_pkey`: `PRIMARY KEY (result_id)`
- `provenance_records_result_id_fkey`: `FOREIGN KEY (result_id) REFERENCES registry.results(result_id) ON DELETE CASCADE`
- `provenance_records_agent_service_check`: `CHECK (((length(agent_service) >= 1) AND (length(agent_service) <= 60)))`
- `provenance_records_check`: `CHECK ((activity_ended_at >= activity_started_at))`
- `provenance_records_model_artifact_sha256_check`: `CHECK ((model_artifact_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `provenance_records_reduction_pipeline_check`: `CHECK (((length(btrim(reduction_pipeline)) >= 1) AND (length(btrim(reduction_pipeline)) <= 200)))`
- `provenance_records_software_version_check`: `CHECK (((length(software_version) >= 1) AND (length(software_version) <= 60)))`
- `provenance_records_spectrum_sha256_check`: `CHECK ((spectrum_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `provenance_records_spectrum_source_check`: `CHECK (((length(btrim(spectrum_source)) >= 1) AND (length(btrim(spectrum_source)) <= 200)))`
- `provenance_records_target_name_check`: `CHECK (((length(btrim(target_name)) >= 1) AND (length(btrim(target_name)) <= 100)))`

Indexes (besides those of the keys):

- `provenance_dataset_version_idx`: `btree (dataset_version_id)`
- `provenance_target_idx`: `btree (lower(target_name) text_pattern_ops)`

Triggers:

- `provenance_protect_shared`: `BEFORE INSERT OR DELETE OR UPDATE`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.result_parameters`

Posterior summary of a result: one row per atmospheric parameter.

Rows in the test data: 1806.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `result_id` | uuid | no |  | FK, PK | Result the values belong to. |
| `parameter_id` | smallint | no |  | PK | Parameter (catalog.parameters; no foreign key across services). |
| `median` | double precision | no |  |  | Posterior median. |
| `ci68_low` | double precision | no |  |  | Lower bound of the 68% credible interval. |
| `ci68_high` | double precision | no |  |  | Upper bound of the 68% credible interval. |
| `ci95_low` | double precision | no |  |  | Lower bound of the 95% credible interval. |
| `ci95_high` | double precision | no |  |  | Upper bound of the 95% credible interval; the bounds must be nested around the median. |

Constraints:

- `result_parameters_pkey`: `PRIMARY KEY (result_id, parameter_id)`
- `result_parameters_result_id_fkey`: `FOREIGN KEY (result_id) REFERENCES registry.results(result_id) ON DELETE CASCADE`
- `result_parameters_check`: `CHECK (((ci95_low <= ci68_low) AND (ci68_low <= median) AND (median <= ci68_high) AND (ci68_high <= ci95_high)))`

Indexes (besides those of the keys):

- `result_parameters_param_idx`: `btree (parameter_id, median)`

Triggers:

- `result_parameters_protect_shared`: `BEFORE INSERT OR DELETE OR UPDATE`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.results`

One stored retrieval result. Private until the owner shares it with the registry (US-5.4).

Rows in the test data: 301.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `result_id` | uuid | no | gen_random_uuid() | PK | Result identifier. |
| `job_id` | uuid | no |  | UQ | Retrieval job that produced the result (retrieval.jobs; no foreign key). One result per job. |
| `owner_user_id` | uuid | no |  |  | Owner of the result (identity.users; no foreign key). |
| `model_version_id` | uuid | no |  |  | Model version that produced it (catalog.model_versions; no foreign key). |
| `is_in_distribution` | boolean | no |  |  | Reliability flag: false when the input is unlike the training data (US-4.2, K3). |
| `ood_score` | double precision | no |  |  | Out-of-distribution score behind the flag. |
| `ood_reason` | text | yes |  |  | Why the result was flagged; required when the flag is raised. |
| `visibility_id` | smallint | no | 1 | FK | Who can see the result. |
| `public_identifier` | text | yes |  | UQ | Stable public identifier (US-5.3); required for public results. |
| `created_at` | timestamp with time zone | no | now() |  | When the result was stored. |
| `shared_at` | timestamp with time zone | yes |  |  | When the owner shared it; NULL exactly when the result is private. |
| `ood_threshold` | double precision | yes |  |  | Threshold of the out-of-distribution score used for this run; the result is flagged when ood_score is above it. NULL for results stored before this column existed. |

Constraints:

- `results_pkey`: `PRIMARY KEY (result_id)`
- `results_visibility_id_fkey`: `FOREIGN KEY (visibility_id) REFERENCES registry.visibilities(visibility_id)`
- `results_job_id_key`: `UNIQUE (job_id)`
- `results_public_identifier_key`: `UNIQUE (public_identifier)`
- `results_check`: `CHECK ((is_in_distribution OR (ood_reason IS NOT NULL)))`
- `results_check1`: `CHECK (((visibility_id = 1) = (shared_at IS NULL)))`
- `results_check2`: `CHECK (((visibility_id <> 3) OR (public_identifier IS NOT NULL)))`
- `results_ood_score_check`: `CHECK ((ood_score >= (0)::double precision))`
- `results_ood_threshold_check`: `CHECK ((ood_threshold > (0)::double precision))`
- `results_public_identifier_check`: `CHECK ((public_identifier ~ '^[a-z0-9][a-z0-9.-]{5,60}$'::text))`

Indexes (besides those of the keys):

- `results_model_version_idx`: `btree (model_version_id)`
- `results_owner_time_idx`: `btree (owner_user_id, created_at DESC)`
- `results_shared_idx`: `btree (shared_at DESC) WHERE (visibility_id > 1)`

Triggers:

- `results_protect_shared`: `BEFORE DELETE OR UPDATE`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Table `registry.visibilities`

Reference table: who can see a result.

Rows in the test data: 3.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `visibility_id` | smallint | no |  | PK | Visibility identifier: 1 private, 2 shared, 3 public. |
| `code` | text | no |  | UQ | Machine name: private, shared, public. |
| `description` | text | no |  |  | Meaning of the visibility level. |

Constraints:

- `visibilities_pkey`: `PRIMARY KEY (visibility_id)`
- `visibilities_code_key`: `UNIQUE (code)`
- `visibilities_code_check`: `CHECK ((code = lower(code)))`

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### View `registry.shared_result_values`

Shared and public results with their values and provenance; private results are excluded.

| Column | Type | Null | Default | Key | Description |
|---|---|---|---|---|---|
| `result_id` | uuid | yes |  |  |  |
| `public_identifier` | text | yes |  |  |  |
| `visibility` | text | yes |  |  |  |
| `model_version_id` | uuid | yes |  |  |  |
| `is_in_distribution` | boolean | yes |  |  |  |
| `ood_reason` | text | yes |  |  |  |
| `shared_at` | timestamp with time zone | yes |  |  |  |
| `parameter_id` | smallint | yes |  |  |  |
| `median` | double precision | yes |  |  |  |
| `ci68_low` | double precision | yes |  |  |  |
| `ci68_high` | double precision | yes |  |  |  |
| `ci95_low` | double precision | yes |  |  |  |
| `ci95_high` | double precision | yes |  |  |  |
| `spectrum_sha256` | character(64) | yes |  |  |  |
| `model_artifact_sha256` | character(64) | yes |  |  |  |
| `dataset_version_id` | uuid | yes |  |  |  |
| `software_version` | text | yes |  |  |  |

Privileges: `app_read`: SELECT; `registry_rw`: DELETE, INSERT, SELECT, UPDATE.

### Functions and procedures of `registry`

- function `registry.protect_shared_result()`
- function `registry.protect_shared_result_details()`

## References between services

Each service owns one schema. A reference to an object of another service is stored as a plain
identifier without a foreign key, so that the services stay independent. The owning service
checks such identifiers through the other service's API.

| Column | Refers to |
|---|---|
| `retrieval.spectra.owner_user_id` | `identity.users.user_id` |
| `retrieval.batches.owner_user_id` | `identity.users.user_id` |
| `retrieval.jobs.model_version_id` | `catalog.model_versions.model_version_id` |
| `registry.results.job_id` | `retrieval.jobs.job_id` |
| `registry.results.owner_user_id` | `identity.users.user_id` |
| `registry.results.model_version_id` | `catalog.model_versions.model_version_id` |
| `registry.result_parameters.parameter_id` | `catalog.parameters.parameter_id` |
| `registry.provenance_records.dataset_version_id` | `catalog.dataset_versions.dataset_version_id` |
| `registry.provenance_records.agent_user_id` | `identity.users.user_id` |
| `registry.exports.requested_by_user_id` | `identity.users.user_id` |
| `identity.action_log.entity_id` | `(object in another service)` |
