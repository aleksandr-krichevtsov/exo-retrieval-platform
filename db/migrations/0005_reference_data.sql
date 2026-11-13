-- Up Migration
-- Reference (fixed) data. Loaded by a migration so that every environment has the same values.

INSERT INTO identity.roles (role_id, code, description) VALUES
    (1, 'researcher', 'Uploads spectra, runs retrievals, sees own results and reports'),
    (2, 'curator',    'Searches the registry, selects shared results and exports them'),
    (3, 'admin',      'Manages models, evaluations, datasets and users');

INSERT INTO identity.action_types (action_type_id, code, description) VALUES
    (1, 'sign_in',          'User signed in'),
    (2, 'upload_spectrum',  'User uploaded a spectrum'),
    (3, 'submit_batch',     'User submitted a batch of spectra'),
    (4, 'share_result',     'User shared a result with the registry'),
    (5, 'export_results',   'User requested an export'),
    (6, 'request_deletion', 'User asked to erase the account');

INSERT INTO catalog.licences (licence_id, code, name, url, commercial_use_allowed) VALUES
    (1, 'CC-BY-4.0',    'Creative Commons Attribution 4.0 International',
        'https://creativecommons.org/licenses/by/4.0/', true),
    (2, 'CC-BY-NC-4.0', 'Creative Commons Attribution-NonCommercial 4.0 International',
        'https://creativecommons.org/licenses/by-nc/4.0/', false);

INSERT INTO catalog.split_types (split_type_id, code, description) VALUES
    (1, 'train',      'Used to fit the model'),
    (2, 'validation', 'Used to tune the model during training'),
    (3, 'held_out',   'In-distribution spectra never used in training; used for K1 and K2'),
    (4, 'test',       'Official test set of the dataset authors; used for K3');

INSERT INTO catalog.model_statuses (model_status_id, code, description) VALUES
    (1, 'candidate', 'Registered, calibration report not yet passed'),
    (2, 'active',    'Passed the calibration report; can be used for retrieval'),
    (3, 'retired',   'No longer offered for new retrievals');

INSERT INTO retrieval.job_statuses (job_status_id, code, is_final, description) VALUES
    (1, 'queued',    false, 'Waiting to be processed'),
    (2, 'running',   false, 'Being processed'),
    (3, 'succeeded', true,  'Finished; the result is in the registry'),
    (4, 'failed',    true,  'Finished with an error');

INSERT INTO registry.visibilities (visibility_id, code, description) VALUES
    (1, 'private', 'Visible to the owner only'),
    (2, 'shared',  'Shared with the registry: visible to curators'),
    (3, 'public',  'Public result page, readable without an account');

INSERT INTO registry.export_formats (export_format_id, code, media_type) VALUES
    (1, 'csv',  'text/csv'),
    (2, 'json', 'application/json');

-- Down Migration
DELETE FROM registry.export_formats;
DELETE FROM registry.visibilities;
DELETE FROM retrieval.job_statuses;
DELETE FROM catalog.model_statuses;
DELETE FROM catalog.split_types;
DELETE FROM catalog.licences;
DELETE FROM identity.action_types;
DELETE FROM identity.roles;
