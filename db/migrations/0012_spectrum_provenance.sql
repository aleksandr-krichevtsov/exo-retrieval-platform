-- Up Migration
-- US-5.1: the provenance of a result names the source and the reduction pipeline of its input spectrum.
-- US-5.2: curators search by target. The three values are given when the spectrum is uploaded and travel with the
-- result into its provenance record. Rows that existed before have no such information: they say 'not recorded'.
-- The default stays, because a migration must keep the previous version of the services working (docs/cicd, Rollback):
-- that version inserts rows without these columns. The current version always names the values: the upload and the
-- message ResultProduced are refused without them. The default can be dropped in a later release.

ALTER TABLE retrieval.spectra
    ADD COLUMN source             text NOT NULL DEFAULT 'not recorded' CHECK (length(btrim(source)) BETWEEN 1 AND 200),
    ADD COLUMN reduction_pipeline text NOT NULL DEFAULT 'not recorded' CHECK (length(btrim(reduction_pipeline)) BETWEEN 1 AND 200),
    ADD COLUMN target_name        text CHECK (length(btrim(target_name)) BETWEEN 1 AND 100);
COMMENT ON COLUMN retrieval.spectra.source IS 'Where the spectrum comes from (observatory and instrument, archive or simulation), as stated by the uploader.';
COMMENT ON COLUMN retrieval.spectra.reduction_pipeline IS 'Software and steps that produced the spectrum from the observation or simulation, as stated by the uploader.';
COMMENT ON COLUMN retrieval.spectra.target_name IS 'Name of the observed planet or object; optional.';

ALTER TABLE registry.provenance_records
    ADD COLUMN spectrum_source    text NOT NULL DEFAULT 'not recorded' CHECK (length(btrim(spectrum_source)) BETWEEN 1 AND 200),
    ADD COLUMN reduction_pipeline text NOT NULL DEFAULT 'not recorded' CHECK (length(btrim(reduction_pipeline)) BETWEEN 1 AND 200),
    ADD COLUMN target_name        text CHECK (length(btrim(target_name)) BETWEEN 1 AND 100);
CREATE INDEX provenance_target_idx ON registry.provenance_records (lower(target_name) text_pattern_ops);
COMMENT ON COLUMN registry.provenance_records.spectrum_source IS 'Entity: source of the input spectrum.';
COMMENT ON COLUMN registry.provenance_records.reduction_pipeline IS 'Entity: reduction pipeline of the input spectrum.';
COMMENT ON COLUMN registry.provenance_records.target_name IS 'Entity: target of the input spectrum (US-5.2 search); NULL when not given.';

-- Down Migration
DROP INDEX registry.provenance_target_idx;
ALTER TABLE registry.provenance_records DROP COLUMN spectrum_source, DROP COLUMN reduction_pipeline, DROP COLUMN target_name;
ALTER TABLE retrieval.spectra DROP COLUMN source, DROP COLUMN reduction_pipeline, DROP COLUMN target_name;
