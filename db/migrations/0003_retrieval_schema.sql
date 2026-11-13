-- Up Migration
-- Schema "retrieval": uploaded spectra, batches and retrieval jobs.
-- Owned by the retrieval service (BA: US-2.1, US-2.2, UC-1).

CREATE SCHEMA retrieval AUTHORIZATION exo_admin;
COMMENT ON SCHEMA retrieval IS 'Retrieval service: uploaded spectra, batches and retrieval jobs.';

CREATE TABLE retrieval.wavelength_grids (
    grid_id     smallint PRIMARY KEY,
    code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9-]{2,40}$'),
    description text NOT NULL,
    bin_count   smallint NOT NULL CHECK (bin_count > 0)
);
COMMENT ON TABLE  retrieval.wavelength_grids IS 'Reference table: wavelength grids that uploaded spectra are validated against (UC-1, step 2).';
COMMENT ON COLUMN retrieval.wavelength_grids.grid_id IS 'Grid identifier.';
COMMENT ON COLUMN retrieval.wavelength_grids.code IS 'Short machine name of the grid.';
COMMENT ON COLUMN retrieval.wavelength_grids.description IS 'Where the grid comes from.';
COMMENT ON COLUMN retrieval.wavelength_grids.bin_count IS 'Number of wavelength bins in the grid.';

CREATE TABLE retrieval.grid_bins (
    grid_id       smallint NOT NULL REFERENCES retrieval.wavelength_grids (grid_id) ON DELETE CASCADE,
    bin_index     smallint NOT NULL CHECK (bin_index >= 0),
    wavelength_um numeric(9,6) NOT NULL CHECK (wavelength_um > 0),
    PRIMARY KEY (grid_id, bin_index),
    UNIQUE (grid_id, wavelength_um)
);
COMMENT ON TABLE  retrieval.grid_bins IS 'Bins of a wavelength grid.';
COMMENT ON COLUMN retrieval.grid_bins.grid_id IS 'Grid the bin belongs to.';
COMMENT ON COLUMN retrieval.grid_bins.bin_index IS 'Position of the bin in the grid, starting at 0.';
COMMENT ON COLUMN retrieval.grid_bins.wavelength_um IS 'Central wavelength of the bin, micrometres.';

CREATE TABLE retrieval.spectra (
    spectrum_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id     uuid NOT NULL,
    grid_id           smallint NOT NULL REFERENCES retrieval.wavelength_grids (grid_id),
    original_filename text NOT NULL CHECK (length(original_filename) BETWEEN 1 AND 255),
    checksum_sha256   char(64) NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
    uploaded_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_user_id, checksum_sha256),
    UNIQUE (spectrum_id, grid_id)
);
CREATE INDEX spectra_owner_time_idx ON retrieval.spectra (owner_user_id, uploaded_at DESC);
COMMENT ON TABLE  retrieval.spectra IS 'Spectra uploaded by users. A spectrum is private to its owner (US-5.4).';
COMMENT ON COLUMN retrieval.spectra.spectrum_id IS 'Spectrum identifier.';
COMMENT ON COLUMN retrieval.spectra.owner_user_id IS 'User who uploaded it (identity.users.user_id; no foreign key across services).';
COMMENT ON COLUMN retrieval.spectra.grid_id IS 'Wavelength grid the spectrum was validated against.';
COMMENT ON COLUMN retrieval.spectra.original_filename IS 'Name of the uploaded file.';
COMMENT ON COLUMN retrieval.spectra.checksum_sha256 IS 'SHA-256 of the uploaded file; the same user cannot upload the same file twice.';
COMMENT ON COLUMN retrieval.spectra.uploaded_at IS 'When the file was uploaded.';

CREATE TABLE retrieval.spectrum_points (
    spectrum_id       uuid NOT NULL,
    grid_id           smallint NOT NULL,
    bin_index         smallint NOT NULL,
    transit_depth     double precision NOT NULL CHECK (transit_depth > 0 AND transit_depth < 1),
    depth_uncertainty double precision NOT NULL CHECK (depth_uncertainty > 0),
    PRIMARY KEY (spectrum_id, bin_index),
    FOREIGN KEY (spectrum_id, grid_id) REFERENCES retrieval.spectra (spectrum_id, grid_id) ON DELETE CASCADE,
    FOREIGN KEY (grid_id, bin_index) REFERENCES retrieval.grid_bins (grid_id, bin_index)
);
COMMENT ON TABLE  retrieval.spectrum_points IS 'Values of a spectrum, one row per wavelength bin. The keys guarantee that every point lies on the grid of its spectrum.';
COMMENT ON COLUMN retrieval.spectrum_points.spectrum_id IS 'Spectrum the point belongs to.';
COMMENT ON COLUMN retrieval.spectrum_points.grid_id IS 'Grid of the spectrum (repeated so that the bin can be checked by a foreign key).';
COMMENT ON COLUMN retrieval.spectrum_points.bin_index IS 'Wavelength bin of the point.';
COMMENT ON COLUMN retrieval.spectrum_points.transit_depth IS 'Transit depth (fraction of starlight blocked), between 0 and 1.';
COMMENT ON COLUMN retrieval.spectrum_points.depth_uncertainty IS 'One-sigma uncertainty of the transit depth; must be positive.';

CREATE TABLE retrieval.job_statuses (
    job_status_id smallint PRIMARY KEY,
    code          text NOT NULL UNIQUE CHECK (code = lower(code)),
    is_final      boolean NOT NULL,
    description   text NOT NULL
);
COMMENT ON TABLE  retrieval.job_statuses IS 'Reference table: states of a retrieval job.';
COMMENT ON COLUMN retrieval.job_statuses.job_status_id IS 'Status identifier.';
COMMENT ON COLUMN retrieval.job_statuses.code IS 'Machine name: queued, running, succeeded, failed.';
COMMENT ON COLUMN retrieval.job_statuses.is_final IS 'True for states that end the job.';
COMMENT ON COLUMN retrieval.job_statuses.description IS 'Meaning of the status.';

CREATE TABLE retrieval.batches (
    batch_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    label         text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
    submitted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX batches_owner_time_idx ON retrieval.batches (owner_user_id, submitted_at DESC);
COMMENT ON TABLE  retrieval.batches IS 'A batch groups the jobs submitted together, for example 1,000 spectra (US-2.2, K1).';
COMMENT ON COLUMN retrieval.batches.batch_id IS 'Batch identifier.';
COMMENT ON COLUMN retrieval.batches.owner_user_id IS 'User who submitted the batch (identity.users.user_id; no foreign key).';
COMMENT ON COLUMN retrieval.batches.label IS 'Name given by the user.';
COMMENT ON COLUMN retrieval.batches.submitted_at IS 'When the batch was submitted.';

CREATE TABLE retrieval.jobs (
    job_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    spectrum_id      uuid NOT NULL REFERENCES retrieval.spectra (spectrum_id),
    batch_id         uuid REFERENCES retrieval.batches (batch_id),
    model_version_id uuid NOT NULL,
    job_status_id    smallint NOT NULL REFERENCES retrieval.job_statuses (job_status_id),
    submitted_at     timestamptz NOT NULL DEFAULT now(),
    started_at       timestamptz,
    finished_at      timestamptz,
    error_message    text,
    correlation_id   uuid,
    UNIQUE (spectrum_id, model_version_id),
    CHECK (started_at IS NULL OR started_at >= submitted_at),
    CHECK (finished_at IS NULL OR (started_at IS NOT NULL AND finished_at >= started_at)),
    CHECK (error_message IS NULL OR finished_at IS NOT NULL)
);
CREATE INDEX jobs_batch_idx ON retrieval.jobs (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX jobs_status_time_idx ON retrieval.jobs (job_status_id, submitted_at);
COMMENT ON TABLE  retrieval.jobs IS 'One retrieval run: a spectrum processed by one model version.';
COMMENT ON COLUMN retrieval.jobs.job_id IS 'Job identifier; the registry stores it without a foreign key.';
COMMENT ON COLUMN retrieval.jobs.spectrum_id IS 'Input spectrum.';
COMMENT ON COLUMN retrieval.jobs.batch_id IS 'Batch the job belongs to; NULL for a single upload.';
COMMENT ON COLUMN retrieval.jobs.model_version_id IS 'Model version used (catalog.model_versions; no foreign key across services).';
COMMENT ON COLUMN retrieval.jobs.job_status_id IS 'Current state.';
COMMENT ON COLUMN retrieval.jobs.submitted_at IS 'When the job was queued.';
COMMENT ON COLUMN retrieval.jobs.started_at IS 'When processing started.';
COMMENT ON COLUMN retrieval.jobs.finished_at IS 'When processing ended; cannot be earlier than the start.';
COMMENT ON COLUMN retrieval.jobs.error_message IS 'Reason of a failure; only finished jobs can have it.';
COMMENT ON COLUMN retrieval.jobs.correlation_id IS 'Correlation ID of the request that created the job.';

GRANT USAGE ON SCHEMA retrieval TO retrieval_rw, app_read;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA retrieval TO retrieval_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA retrieval TO app_read;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA retrieval
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO retrieval_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA retrieval
    GRANT SELECT ON TABLES TO app_read;

-- Down Migration
DROP SCHEMA retrieval CASCADE;
