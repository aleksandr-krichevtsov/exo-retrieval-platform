-- Up Migration
-- Schema "registry": retrieval results with provenance, sharing and exports.
-- Owned by the registry service (BA: US-5.1, US-5.2, US-5.3, US-6.1, UC-2).

CREATE SCHEMA registry AUTHORIZATION exo_admin;
COMMENT ON SCHEMA registry IS 'Registry service: results with provenance records, visibility and exports.';

CREATE TABLE registry.visibilities (
    visibility_id smallint PRIMARY KEY,
    code          text NOT NULL UNIQUE CHECK (code = lower(code)),
    description   text NOT NULL
);
COMMENT ON TABLE  registry.visibilities IS 'Reference table: who can see a result.';
COMMENT ON COLUMN registry.visibilities.visibility_id IS 'Visibility identifier: 1 private, 2 shared, 3 public.';
COMMENT ON COLUMN registry.visibilities.code IS 'Machine name: private, shared, public.';
COMMENT ON COLUMN registry.visibilities.description IS 'Meaning of the visibility level.';

CREATE TABLE registry.results (
    result_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id             uuid NOT NULL UNIQUE,
    owner_user_id      uuid NOT NULL,
    model_version_id   uuid NOT NULL,
    is_in_distribution boolean NOT NULL,
    ood_score          double precision NOT NULL CHECK (ood_score >= 0),
    ood_reason         text,
    visibility_id      smallint NOT NULL DEFAULT 1 REFERENCES registry.visibilities (visibility_id),
    public_identifier  text UNIQUE CHECK (public_identifier ~ '^[a-z0-9][a-z0-9.-]{5,60}$'),
    created_at         timestamptz NOT NULL DEFAULT now(),
    shared_at          timestamptz,
    CHECK (is_in_distribution OR ood_reason IS NOT NULL),
    CHECK ((visibility_id = 1) = (shared_at IS NULL)),
    CHECK (visibility_id <> 3 OR public_identifier IS NOT NULL)
);
CREATE INDEX results_owner_time_idx ON registry.results (owner_user_id, created_at DESC);
CREATE INDEX results_model_version_idx ON registry.results (model_version_id);
CREATE INDEX results_shared_idx ON registry.results (shared_at DESC) WHERE visibility_id > 1;
COMMENT ON TABLE  registry.results IS 'One stored retrieval result. Private until the owner shares it with the registry (US-5.4).';
COMMENT ON COLUMN registry.results.result_id IS 'Result identifier.';
COMMENT ON COLUMN registry.results.job_id IS 'Retrieval job that produced the result (retrieval.jobs; no foreign key). One result per job.';
COMMENT ON COLUMN registry.results.owner_user_id IS 'Owner of the result (identity.users; no foreign key).';
COMMENT ON COLUMN registry.results.model_version_id IS 'Model version that produced it (catalog.model_versions; no foreign key).';
COMMENT ON COLUMN registry.results.is_in_distribution IS 'Reliability flag: false when the input is unlike the training data (US-4.2, K3).';
COMMENT ON COLUMN registry.results.ood_score IS 'Out-of-distribution score behind the flag.';
COMMENT ON COLUMN registry.results.ood_reason IS 'Why the result was flagged; required when the flag is raised.';
COMMENT ON COLUMN registry.results.visibility_id IS 'Who can see the result.';
COMMENT ON COLUMN registry.results.public_identifier IS 'Stable public identifier (US-5.3); required for public results.';
COMMENT ON COLUMN registry.results.created_at IS 'When the result was stored.';
COMMENT ON COLUMN registry.results.shared_at IS 'When the owner shared it; NULL exactly when the result is private.';

CREATE TABLE registry.result_parameters (
    result_id    uuid NOT NULL REFERENCES registry.results (result_id) ON DELETE CASCADE,
    parameter_id smallint NOT NULL,
    median       double precision NOT NULL,
    ci68_low     double precision NOT NULL,
    ci68_high    double precision NOT NULL,
    ci95_low     double precision NOT NULL,
    ci95_high    double precision NOT NULL,
    PRIMARY KEY (result_id, parameter_id),
    CHECK (ci95_low <= ci68_low AND ci68_low <= median AND median <= ci68_high AND ci68_high <= ci95_high)
);
CREATE INDEX result_parameters_param_idx ON registry.result_parameters (parameter_id, median);
COMMENT ON TABLE  registry.result_parameters IS 'Posterior summary of a result: one row per atmospheric parameter.';
COMMENT ON COLUMN registry.result_parameters.result_id IS 'Result the values belong to.';
COMMENT ON COLUMN registry.result_parameters.parameter_id IS 'Parameter (catalog.parameters; no foreign key across services).';
COMMENT ON COLUMN registry.result_parameters.median IS 'Posterior median.';
COMMENT ON COLUMN registry.result_parameters.ci68_low IS 'Lower bound of the 68% credible interval.';
COMMENT ON COLUMN registry.result_parameters.ci68_high IS 'Upper bound of the 68% credible interval.';
COMMENT ON COLUMN registry.result_parameters.ci95_low IS 'Lower bound of the 95% credible interval.';
COMMENT ON COLUMN registry.result_parameters.ci95_high IS 'Upper bound of the 95% credible interval; the bounds must be nested around the median.';

CREATE TABLE registry.provenance_records (
    result_id            uuid PRIMARY KEY REFERENCES registry.results (result_id) ON DELETE CASCADE,
    spectrum_sha256      char(64) NOT NULL CHECK (spectrum_sha256 ~ '^[0-9a-f]{64}$'),
    model_artifact_sha256 char(64) NOT NULL CHECK (model_artifact_sha256 ~ '^[0-9a-f]{64}$'),
    dataset_version_id   uuid NOT NULL,
    software_version     text NOT NULL CHECK (length(software_version) BETWEEN 1 AND 60),
    activity_started_at  timestamptz NOT NULL,
    activity_ended_at    timestamptz NOT NULL,
    agent_user_id        uuid NOT NULL,
    agent_service        text NOT NULL CHECK (length(agent_service) BETWEEN 1 AND 60),
    CHECK (activity_ended_at >= activity_started_at)
);
CREATE INDEX provenance_dataset_version_idx ON registry.provenance_records (dataset_version_id);
COMMENT ON TABLE  registry.provenance_records IS 'Provenance of a result after W3C PROV: entities (spectrum, model, data), the activity (the run) and the agents (user, service). Exactly one per result (NFR-3).';
COMMENT ON COLUMN registry.provenance_records.result_id IS 'Result described by the record.';
COMMENT ON COLUMN registry.provenance_records.spectrum_sha256 IS 'Entity: checksum of the input spectrum file.';
COMMENT ON COLUMN registry.provenance_records.model_artifact_sha256 IS 'Entity: checksum of the model file.';
COMMENT ON COLUMN registry.provenance_records.dataset_version_id IS 'Entity: dataset version the model was trained on (catalog; no foreign key).';
COMMENT ON COLUMN registry.provenance_records.software_version IS 'Version of the inference software.';
COMMENT ON COLUMN registry.provenance_records.activity_started_at IS 'Activity: start of the retrieval run.';
COMMENT ON COLUMN registry.provenance_records.activity_ended_at IS 'Activity: end of the retrieval run.';
COMMENT ON COLUMN registry.provenance_records.agent_user_id IS 'Agent: user who started the run (identity; no foreign key).';
COMMENT ON COLUMN registry.provenance_records.agent_service IS 'Agent: service that executed the run.';

CREATE TABLE registry.export_formats (
    export_format_id smallint PRIMARY KEY,
    code             text NOT NULL UNIQUE CHECK (code = lower(code)),
    media_type       text NOT NULL
);
COMMENT ON TABLE  registry.export_formats IS 'Reference table: file formats of an export (US-6.1).';
COMMENT ON COLUMN registry.export_formats.export_format_id IS 'Format identifier.';
COMMENT ON COLUMN registry.export_formats.code IS 'Machine name: csv, json.';
COMMENT ON COLUMN registry.export_formats.media_type IS 'Media type of the file.';

CREATE TABLE registry.exports (
    export_id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requested_by_user_id uuid NOT NULL,
    export_format_id     smallint NOT NULL REFERENCES registry.export_formats (export_format_id),
    requested_at         timestamptz NOT NULL DEFAULT now(),
    is_refused           boolean NOT NULL DEFAULT false,
    refusal_reason       text,
    CHECK (is_refused = (refusal_reason IS NOT NULL))
);
CREATE INDEX exports_user_time_idx ON registry.exports (requested_by_user_id, requested_at DESC);
COMMENT ON TABLE  registry.exports IS 'Export requests. A request is refused when a result derives from data whose terms forbid it (US-1.3, UC-2 A1).';
COMMENT ON COLUMN registry.exports.export_id IS 'Export identifier.';
COMMENT ON COLUMN registry.exports.requested_by_user_id IS 'User who asked for the export (identity; no foreign key).';
COMMENT ON COLUMN registry.exports.export_format_id IS 'File format.';
COMMENT ON COLUMN registry.exports.requested_at IS 'When the export was requested.';
COMMENT ON COLUMN registry.exports.is_refused IS 'True when the export was refused.';
COMMENT ON COLUMN registry.exports.refusal_reason IS 'Terms that caused the refusal; present exactly when the export is refused.';

CREATE TABLE registry.export_items (
    export_id uuid NOT NULL REFERENCES registry.exports (export_id) ON DELETE CASCADE,
    result_id uuid NOT NULL REFERENCES registry.results (result_id),
    PRIMARY KEY (export_id, result_id)
);
CREATE INDEX export_items_result_idx ON registry.export_items (result_id);
COMMENT ON TABLE  registry.export_items IS 'Results included in an export (many-to-many).';
COMMENT ON COLUMN registry.export_items.export_id IS 'The export.';
COMMENT ON COLUMN registry.export_items.result_id IS 'A result in it.';

GRANT USAGE ON SCHEMA registry TO registry_rw, app_read;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA registry TO registry_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA registry TO app_read;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA registry
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO registry_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA registry
    GRANT SELECT ON TABLES TO app_read;

-- Down Migration
DROP SCHEMA registry CASCADE;
