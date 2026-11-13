-- Up Migration
-- Schema "catalog": datasets with licences and fixed splits, models and their versions.
-- Owned by the catalog service (BA: US-1.1, US-1.3, US-2.4).

CREATE SCHEMA catalog AUTHORIZATION exo_admin;
COMMENT ON SCHEMA catalog IS 'Catalog service: datasets, licences, fixed data splits, models and model versions.';

CREATE TABLE catalog.licences (
    licence_id         smallint PRIMARY KEY,
    code               text NOT NULL UNIQUE,
    name               text NOT NULL,
    url                text NOT NULL CHECK (url ~ '^https://'),
    commercial_use_allowed boolean NOT NULL
);
COMMENT ON TABLE  catalog.licences IS 'Reference table: licences of the datasets.';
COMMENT ON COLUMN catalog.licences.licence_id IS 'Licence identifier.';
COMMENT ON COLUMN catalog.licences.code IS 'SPDX-style code, for example CC-BY-4.0.';
COMMENT ON COLUMN catalog.licences.name IS 'Full name of the licence.';
COMMENT ON COLUMN catalog.licences.url IS 'Link to the licence text.';
COMMENT ON COLUMN catalog.licences.commercial_use_allowed IS 'Whether the licence allows commercial use.';

CREATE TABLE catalog.datasets (
    dataset_id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code                    text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9-]{2,40}$'),
    name                    text NOT NULL,
    source_url              text NOT NULL CHECK (source_url ~ '^https://'),
    licence_id              smallint NOT NULL REFERENCES catalog.licences (licence_id),
    redistribution_allowed  boolean NOT NULL,
    derived_export_allowed  boolean NOT NULL,
    terms_note              text,
    created_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX datasets_licence_idx ON catalog.datasets (licence_id);
COMMENT ON TABLE  catalog.datasets IS 'Datasets known to the platform, each with its source and terms of use (US-1.3).';
COMMENT ON COLUMN catalog.datasets.dataset_id IS 'Dataset identifier.';
COMMENT ON COLUMN catalog.datasets.code IS 'Short machine name, for example abc or adc-2025.';
COMMENT ON COLUMN catalog.datasets.name IS 'Human-readable name.';
COMMENT ON COLUMN catalog.datasets.source_url IS 'Where the dataset is published.';
COMMENT ON COLUMN catalog.datasets.licence_id IS 'Licence of the dataset.';
COMMENT ON COLUMN catalog.datasets.redistribution_allowed IS 'Whether the terms of use allow passing the data on.';
COMMENT ON COLUMN catalog.datasets.derived_export_allowed IS 'Whether results derived from the dataset may be exported; false makes the export refuse them (US-1.3).';
COMMENT ON COLUMN catalog.datasets.terms_note IS 'Extra terms beyond the licence, for example competition rules.';
COMMENT ON COLUMN catalog.datasets.created_at IS 'When the dataset was registered.';

CREATE TABLE catalog.dataset_versions (
    dataset_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id         uuid NOT NULL REFERENCES catalog.datasets (dataset_id),
    version_label      text NOT NULL CHECK (length(version_label) BETWEEN 1 AND 40),
    checksum_sha256    char(64) NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
    instance_count     integer NOT NULL CHECK (instance_count >= 0),
    registered_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dataset_id, version_label)
);
COMMENT ON TABLE  catalog.dataset_versions IS 'Immutable versions of a dataset, identified by checksum (US-1.1).';
COMMENT ON COLUMN catalog.dataset_versions.dataset_version_id IS 'Dataset version identifier; other schemas store it without a foreign key.';
COMMENT ON COLUMN catalog.dataset_versions.dataset_id IS 'Dataset this version belongs to.';
COMMENT ON COLUMN catalog.dataset_versions.version_label IS 'Version label, unique inside the dataset.';
COMMENT ON COLUMN catalog.dataset_versions.checksum_sha256 IS 'SHA-256 of the imported files (lower-case hex).';
COMMENT ON COLUMN catalog.dataset_versions.instance_count IS 'Number of instances (spectra) in this version.';
COMMENT ON COLUMN catalog.dataset_versions.registered_at IS 'When the version was imported.';

CREATE TABLE catalog.split_types (
    split_type_id smallint PRIMARY KEY,
    code          text NOT NULL UNIQUE CHECK (code = lower(code)),
    description   text NOT NULL
);
COMMENT ON TABLE  catalog.split_types IS 'Reference table: kinds of data split.';
COMMENT ON COLUMN catalog.split_types.split_type_id IS 'Split type identifier.';
COMMENT ON COLUMN catalog.split_types.code IS 'Machine name: train, validation, held_out, test.';
COMMENT ON COLUMN catalog.split_types.description IS 'What the split is used for.';

CREATE TABLE catalog.dataset_splits (
    dataset_split_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES catalog.dataset_versions (dataset_version_id),
    split_type_id      smallint NOT NULL REFERENCES catalog.split_types (split_type_id),
    random_seed        integer,
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dataset_version_id, split_type_id),
    UNIQUE (dataset_split_id, dataset_version_id)
);
COMMENT ON TABLE  catalog.dataset_splits IS 'Fixed splits of a dataset version: one row per split type.';
COMMENT ON COLUMN catalog.dataset_splits.dataset_split_id IS 'Split identifier.';
COMMENT ON COLUMN catalog.dataset_splits.dataset_version_id IS 'Dataset version that is split.';
COMMENT ON COLUMN catalog.dataset_splits.split_type_id IS 'Kind of split.';
COMMENT ON COLUMN catalog.dataset_splits.random_seed IS 'Seed used to draw the split; NULL when the split is given by the dataset authors.';
COMMENT ON COLUMN catalog.dataset_splits.created_at IS 'When the split was fixed.';

CREATE TABLE catalog.split_instances (
    dataset_version_id uuid NOT NULL,
    instance_key       text NOT NULL CHECK (length(instance_key) BETWEEN 1 AND 100),
    dataset_split_id   uuid NOT NULL,
    PRIMARY KEY (dataset_version_id, instance_key),
    FOREIGN KEY (dataset_split_id, dataset_version_id)
        REFERENCES catalog.dataset_splits (dataset_split_id, dataset_version_id)
);
CREATE INDEX split_instances_split_idx ON catalog.split_instances (dataset_split_id);
COMMENT ON TABLE  catalog.split_instances IS 'Which split each instance belongs to. The primary key makes it impossible for an instance to be in two splits (US-1.1).';
COMMENT ON COLUMN catalog.split_instances.dataset_version_id IS 'Dataset version of the instance.';
COMMENT ON COLUMN catalog.split_instances.instance_key IS 'Identifier of the instance inside the dataset files.';
COMMENT ON COLUMN catalog.split_instances.dataset_split_id IS 'Split the instance is assigned to; must be a split of the same dataset version.';

CREATE TABLE catalog.parameters (
    parameter_id smallint PRIMARY KEY,
    code         text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{1,40}$'),
    name         text NOT NULL,
    unit         text NOT NULL,
    description  text
);
COMMENT ON TABLE  catalog.parameters IS 'Reference table: atmospheric parameters that models can retrieve.';
COMMENT ON COLUMN catalog.parameters.parameter_id IS 'Parameter identifier; other schemas store it without a foreign key.';
COMMENT ON COLUMN catalog.parameters.code IS 'Machine name of the parameter.';
COMMENT ON COLUMN catalog.parameters.name IS 'Human-readable name.';
COMMENT ON COLUMN catalog.parameters.unit IS 'Unit of the value; "dimensionless" or "log10 mixing ratio" where applicable.';
COMMENT ON COLUMN catalog.parameters.description IS 'Optional explanation.';

CREATE TABLE catalog.models (
    model_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9-]{2,40}$'),
    name        text NOT NULL,
    stage       smallint NOT NULL CHECK (stage IN (1, 2)),
    description text
);
COMMENT ON TABLE  catalog.models IS 'Models of the pipeline: stage 1 extracts the spectrum, stage 2 retrieves the parameters.';
COMMENT ON COLUMN catalog.models.model_id IS 'Model identifier.';
COMMENT ON COLUMN catalog.models.code IS 'Short machine name.';
COMMENT ON COLUMN catalog.models.name IS 'Human-readable name.';
COMMENT ON COLUMN catalog.models.stage IS 'Pipeline stage: 1 = signal extraction, 2 = atmospheric retrieval.';
COMMENT ON COLUMN catalog.models.description IS 'Optional description.';

CREATE TABLE catalog.model_statuses (
    model_status_id smallint PRIMARY KEY,
    code            text NOT NULL UNIQUE CHECK (code = lower(code)),
    description     text NOT NULL
);
COMMENT ON TABLE  catalog.model_statuses IS 'Reference table: life-cycle states of a model version.';
COMMENT ON COLUMN catalog.model_statuses.model_status_id IS 'Status identifier.';
COMMENT ON COLUMN catalog.model_statuses.code IS 'Machine name: candidate, active, retired.';
COMMENT ON COLUMN catalog.model_statuses.description IS 'Meaning of the status.';

CREATE TABLE catalog.model_versions (
    model_version_id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id                    uuid NOT NULL REFERENCES catalog.models (model_id),
    version_label               text NOT NULL CHECK (length(version_label) BETWEEN 1 AND 40),
    trained_on_dataset_version_id uuid NOT NULL REFERENCES catalog.dataset_versions (dataset_version_id),
    artifact_sha256             char(64) NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
    model_status_id             smallint NOT NULL REFERENCES catalog.model_statuses (model_status_id),
    calibration_passed          boolean NOT NULL DEFAULT false,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (model_id, version_label)
);
CREATE INDEX model_versions_dataset_idx ON catalog.model_versions (trained_on_dataset_version_id);
CREATE INDEX model_versions_status_idx ON catalog.model_versions (model_status_id);
COMMENT ON TABLE  catalog.model_versions IS 'Trained versions of a model, tied to the data they were trained on.';
COMMENT ON COLUMN catalog.model_versions.model_version_id IS 'Model version identifier; other schemas store it without a foreign key.';
COMMENT ON COLUMN catalog.model_versions.model_id IS 'Model this version belongs to.';
COMMENT ON COLUMN catalog.model_versions.version_label IS 'Version label, unique inside the model.';
COMMENT ON COLUMN catalog.model_versions.trained_on_dataset_version_id IS 'Dataset version used for training; its terms decide whether results may be exported.';
COMMENT ON COLUMN catalog.model_versions.artifact_sha256 IS 'SHA-256 of the model file (lower-case hex).';
COMMENT ON COLUMN catalog.model_versions.model_status_id IS 'Life-cycle status.';
COMMENT ON COLUMN catalog.model_versions.calibration_passed IS 'True when the version has passed its calibration report (precondition of UC-1).';
COMMENT ON COLUMN catalog.model_versions.created_at IS 'When the version was registered.';

CREATE TABLE catalog.model_version_parameters (
    model_version_id uuid NOT NULL REFERENCES catalog.model_versions (model_version_id) ON DELETE CASCADE,
    parameter_id     smallint NOT NULL REFERENCES catalog.parameters (parameter_id),
    PRIMARY KEY (model_version_id, parameter_id)
);
CREATE INDEX model_version_parameters_param_idx ON catalog.model_version_parameters (parameter_id);
COMMENT ON TABLE  catalog.model_version_parameters IS 'Which parameters a model version outputs (many-to-many).';
COMMENT ON COLUMN catalog.model_version_parameters.model_version_id IS 'The model version.';
COMMENT ON COLUMN catalog.model_version_parameters.parameter_id IS 'A parameter it retrieves.';

GRANT USAGE ON SCHEMA catalog TO catalog_rw, app_read;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA catalog TO catalog_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA catalog TO app_read;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA catalog
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO catalog_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA catalog
    GRANT SELECT ON TABLES TO app_read;

-- Down Migration
DROP SCHEMA catalog CASCADE;
