-- Test data for development and for the database review.
-- NOT for production: every value here is invented for testing.
--   * people, e-mail addresses (example.org) and checksums are fictitious;
--   * the parameter list, the 8-bin wavelength grid and all numbers are illustrative,
--     they are NOT scientific results and NOT the real ABC grid or parameter set;
--   * all test users share the password "Test-password-1" (Argon2id hash below).
-- Run as exo_admin after the migrations:  db/scripts/load-test-data.sh
-- The script is repeatable: it empties the data tables first (reference tables are kept).

BEGIN;

-- Triggers that freeze shared results would block the clean-up, so it runs with them disabled.
ALTER TABLE registry.results DISABLE TRIGGER results_protect_shared;
ALTER TABLE registry.result_parameters DISABLE TRIGGER result_parameters_protect_shared;
ALTER TABLE registry.provenance_records DISABLE TRIGGER provenance_protect_shared;
TRUNCATE registry.export_items, registry.exports, registry.provenance_records,
         registry.result_parameters, registry.results,
         retrieval.jobs, retrieval.batches, retrieval.spectrum_points, retrieval.spectra,
         retrieval.grid_bins, retrieval.wavelength_grids,
         catalog.model_version_parameters, catalog.model_versions, catalog.models,
         catalog.parameters, catalog.split_instances, catalog.dataset_splits,
         catalog.dataset_versions, catalog.datasets,
         identity.password_reset_tokens, identity.action_log, identity.deletion_requests, identity.user_roles, identity.users;
ALTER TABLE registry.results ENABLE TRIGGER results_protect_shared;
ALTER TABLE registry.result_parameters ENABLE TRIGGER result_parameters_protect_shared;
ALTER TABLE registry.provenance_records ENABLE TRIGGER provenance_protect_shared;

-- ---------------------------------------------------------------- identity
INSERT INTO identity.users (user_id, email, full_name, password_hash) VALUES
    ('00000000-0000-4000-8000-000000000001', 'tom.novak@example.org',   'Tom Novak',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000002', 'anna.weber@example.org',  'Anna Weber',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000003', 'admin@example.org',       'Platform Admin',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000004', 'Lea.Martin@Example.org',  'Lea Martin',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000005', 'leaving.user@example.org', 'Leaving User',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8');

INSERT INTO identity.user_roles (user_id, role_id, granted_by) VALUES
    ('00000000-0000-4000-8000-000000000001', 1, NULL),                                   -- researcher
    ('00000000-0000-4000-8000-000000000002', 2, '00000000-0000-4000-8000-000000000003'), -- curator
    ('00000000-0000-4000-8000-000000000003', 3, NULL),                                   -- admin
    ('00000000-0000-4000-8000-000000000004', 1, NULL),                                   -- edge case: two roles
    ('00000000-0000-4000-8000-000000000004', 2, '00000000-0000-4000-8000-000000000003'),
    ('00000000-0000-4000-8000-000000000005', 1, NULL);

-- Edge case: an open erasure request (deadline = request + 30 days).
INSERT INTO identity.deletion_requests (user_id, requested_at, due_at) VALUES
    ('00000000-0000-4000-8000-000000000005', now() - interval '3 days', now() + interval '27 days');

-- Edge case: one log entry older than 12 months (removed by identity.purge_action_log()).
INSERT INTO identity.action_log (user_id, action_type_id, occurred_at, entity_id) VALUES
    ('00000000-0000-4000-8000-000000000001', 1, now() - interval '13 months', NULL),
    ('00000000-0000-4000-8000-000000000001', 1, now() - interval '2 hours',   NULL),
    ('00000000-0000-4000-8000-000000000001', 2, now() - interval '110 minutes', '00000000-0000-4000-8000-000000000301'),
    ('00000000-0000-4000-8000-000000000002', 5, now() - interval '30 minutes',  '00000000-0000-4000-8000-000000000601');

-- ---------------------------------------------------------------- catalog
INSERT INTO catalog.datasets (dataset_id, code, name, source_url, licence_id,
                              redistribution_allowed, derived_export_allowed, terms_note) VALUES
    ('00000000-0000-4000-8000-000000000101', 'abc', 'Atmospheric Big Challenge (ABC) database',
     'https://doi.org/10.5281/zenodo.6770103', 1, true, true, NULL),
    ('00000000-0000-4000-8000-000000000102', 'adc-2025', 'Ariel Data Challenge 2025',
     'https://www.kaggle.com/competitions/ariel-data-challenge-2025', 2, false, false,
     'Kaggle competition rules: academic non-commercial use; no redistribution.');

INSERT INTO catalog.dataset_versions (dataset_version_id, dataset_id, version_label, checksum_sha256, instance_count) VALUES
    ('00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-000000000101', 'test-1',
     encode(sha256('abc test-1'), 'hex'), 12),
    ('00000000-0000-4000-8000-000000000112', '00000000-0000-4000-8000-000000000102', 'test-1',
     encode(sha256('adc-2025 test-1'), 'hex'), 4);

INSERT INTO catalog.dataset_splits (dataset_split_id, dataset_version_id, split_type_id, random_seed) VALUES
    ('00000000-0000-4000-8000-000000000121', '00000000-0000-4000-8000-000000000111', 1, 42),
    ('00000000-0000-4000-8000-000000000122', '00000000-0000-4000-8000-000000000111', 2, 42),
    ('00000000-0000-4000-8000-000000000123', '00000000-0000-4000-8000-000000000111', 3, 42),
    ('00000000-0000-4000-8000-000000000124', '00000000-0000-4000-8000-000000000111', 4, NULL),
    ('00000000-0000-4000-8000-000000000125', '00000000-0000-4000-8000-000000000112', 1, 7);

-- 12 instances of the ABC test version: 6 train, 2 validation, 2 held-out, 2 test.
INSERT INTO catalog.split_instances (dataset_version_id, instance_key, dataset_split_id)
SELECT '00000000-0000-4000-8000-000000000111',
       'instance-' || lpad(i::text, 4, '0'),
       CASE WHEN i <= 6  THEN '00000000-0000-4000-8000-000000000121'
            WHEN i <= 8  THEN '00000000-0000-4000-8000-000000000122'
            WHEN i <= 10 THEN '00000000-0000-4000-8000-000000000123'
            ELSE              '00000000-0000-4000-8000-000000000124' END::uuid
FROM generate_series(1, 12) AS i;

-- Illustrative parameter list (to be replaced by the real ABC parameter set).
INSERT INTO catalog.parameters (parameter_id, code, name, unit, description) VALUES
    (1, 'temperature', 'Atmospheric temperature',   'K',                  'Illustrative test parameter'),
    (2, 'log_h2o',     'Water abundance',           'log10 mixing ratio', 'Illustrative test parameter'),
    (3, 'log_co2',     'Carbon dioxide abundance',  'log10 mixing ratio', 'Illustrative test parameter');

INSERT INTO catalog.models (model_id, code, name, stage, description) VALUES
    ('00000000-0000-4000-8000-000000000201', 'surrogate', 'Neural surrogate for atmospheric retrieval', 2, 'Test entry'),
    ('00000000-0000-4000-8000-000000000202', 'extractor', 'Spectrum extraction model',                  1, 'Test entry');

INSERT INTO catalog.model_versions (model_version_id, model_id, version_label, trained_on_dataset_version_id,
                                    artifact_sha256, model_status_id, calibration_passed) VALUES
    ('00000000-0000-4000-8000-000000000211', '00000000-0000-4000-8000-000000000201', '0.1.0',
     '00000000-0000-4000-8000-000000000111', encode(sha256('surrogate 0.1.0'), 'hex'), 2, true),
    ('00000000-0000-4000-8000-000000000212', '00000000-0000-4000-8000-000000000201', '0.2.0',
     '00000000-0000-4000-8000-000000000111', encode(sha256('surrogate 0.2.0'), 'hex'), 1, false), -- candidate
    ('00000000-0000-4000-8000-000000000213', '00000000-0000-4000-8000-000000000202', '0.1.0',
     '00000000-0000-4000-8000-000000000112', encode(sha256('extractor 0.1.0'), 'hex'), 1, false); -- restricted data

INSERT INTO catalog.model_version_parameters (model_version_id, parameter_id)
SELECT v.id, p.parameter_id
FROM (VALUES ('00000000-0000-4000-8000-000000000211'::uuid),
             ('00000000-0000-4000-8000-000000000212'::uuid)) AS v(id)
CROSS JOIN catalog.parameters AS p;

-- ---------------------------------------------------------------- retrieval
INSERT INTO retrieval.wavelength_grids (grid_id, code, description, bin_count) VALUES
    (1, 'demo-8', 'Illustrative 8-bin grid for tests (not the ABC grid)', 8);
INSERT INTO retrieval.grid_bins (grid_id, bin_index, wavelength_um)
SELECT 1, i, round((1.0 + i * 0.9)::numeric, 6) FROM generate_series(0, 7) AS i;

-- Three single uploads of Tom + 200 spectra of one batch.
INSERT INTO retrieval.spectra (spectrum_id, owner_user_id, grid_id, original_filename, checksum_sha256, uploaded_at,
                              source, reduction_pipeline, target_name) VALUES
    ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000001', 1, 'planet_a.csv',
     encode(sha256('planet_a'), 'hex'), now() - interval '110 minutes', 'Illustrative test data', 'none', 'Test planet a'),
    ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000001', 1, 'planet_b_noisy.csv',
     encode(sha256('planet_b'), 'hex'), now() - interval '100 minutes', 'Illustrative test data', 'none', 'Test planet b'),
    ('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000001', 1, 'planet_c.csv',
     encode(sha256('planet_c'), 'hex'), now() - interval '90 minutes', 'Illustrative test data', 'none', NULL);
INSERT INTO retrieval.spectra (spectrum_id, owner_user_id, grid_id, original_filename, checksum_sha256, uploaded_at,
                              source, reduction_pipeline)
SELECT ('00000000-0000-4000-8000-0000000010' || lpad(i::text, 2, '0'))::uuid,
       '00000000-0000-4000-8000-000000000004', 1,
       'survey_' || lpad(i::text, 3, '0') || '.csv',
       encode(sha256(('survey ' || i)::bytea), 'hex'),
       now() - interval '60 minutes',
       'Illustrative test data', 'none'
FROM generate_series(0, 99) AS i;
INSERT INTO retrieval.spectra (spectrum_id, owner_user_id, grid_id, original_filename, checksum_sha256, uploaded_at,
                              source, reduction_pipeline)
SELECT ('00000000-0000-4000-8000-0000000011' || lpad(i::text, 2, '0'))::uuid,
       '00000000-0000-4000-8000-000000000004', 1,
       'survey_' || lpad((100 + i)::text, 3, '0') || '.csv',
       encode(sha256(('survey ' || (100 + i))::bytea), 'hex'),
       now() - interval '60 minutes',
       'Illustrative test data', 'none'
FROM generate_series(0, 99) AS i;

INSERT INTO retrieval.spectrum_points (spectrum_id, grid_id, bin_index, transit_depth, depth_uncertainty)
SELECT s.spectrum_id, s.grid_id, b.bin_index,
       0.0100 + 0.0004 * sin(b.bin_index + ('x' || left(s.checksum_sha256, 4))::bit(16)::int / 1000.0),
       CASE WHEN s.original_filename LIKE '%noisy%' THEN 0.00015 ELSE 0.00005 END
FROM retrieval.spectra AS s
JOIN retrieval.grid_bins AS b ON b.grid_id = s.grid_id;

INSERT INTO retrieval.batches (batch_id, owner_user_id, label, submitted_at) VALUES
    ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000004',
     'Survey test batch (200 spectra)', now() - interval '55 minutes'),
    ('00000000-0000-4000-8000-000000000402', '00000000-0000-4000-8000-000000000004',
     'Empty batch (edge case)', now() - interval '5 minutes');

-- Single jobs: succeeded (in distribution), succeeded (flagged), failed.
INSERT INTO retrieval.jobs (job_id, spectrum_id, batch_id, model_version_id, job_status_id,
                            submitted_at, started_at, finished_at, error_message) VALUES
    ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000301', NULL,
     '00000000-0000-4000-8000-000000000211', 3, now() - interval '109 minutes',
     now() - interval '109 minutes' + interval '1 second', now() - interval '109 minutes' + interval '2 seconds', NULL),
    ('00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000302', NULL,
     '00000000-0000-4000-8000-000000000211', 3, now() - interval '99 minutes',
     now() - interval '99 minutes' + interval '1 second', now() - interval '99 minutes' + interval '2 seconds', NULL),
    ('00000000-0000-4000-8000-000000000503', '00000000-0000-4000-8000-000000000303', NULL,
     '00000000-0000-4000-8000-000000000211', 4, now() - interval '89 minutes',
     now() - interval '89 minutes' + interval '1 second', now() - interval '89 minutes' + interval '31 seconds',
     'Inference service did not answer within 30 s');

-- Batch jobs: 180 succeeded, 5 failed, 5 running, 10 queued.
INSERT INTO retrieval.jobs (job_id, spectrum_id, batch_id, model_version_id, job_status_id,
                            submitted_at, started_at, finished_at, error_message)
SELECT ('00000000-0000-4000-8000-000000002' || lpad(n::text, 3, '0'))::uuid,
       s.spectrum_id,
       '00000000-0000-4000-8000-000000000401',
       '00000000-0000-4000-8000-000000000211',
       CASE WHEN n <= 180 THEN 3 WHEN n <= 185 THEN 4 WHEN n <= 190 THEN 2 ELSE 1 END,
       now() - interval '55 minutes',
       CASE WHEN n <= 190 THEN now() - interval '55 minutes' + n * interval '1 second' END,
       CASE WHEN n <= 185 THEN now() - interval '55 minutes' + (n + 1) * interval '1 second' END,
       CASE WHEN n BETWEEN 181 AND 185 THEN 'Spectrum could not be processed (test failure)' END
FROM (SELECT spectrum_id, row_number() OVER (ORDER BY original_filename) AS n
      FROM retrieval.spectra WHERE owner_user_id = '00000000-0000-4000-8000-000000000004') AS s;

-- ---------------------------------------------------------------- registry
-- Results of the two single jobs + the 180 succeeded batch jobs (every 9th is flagged).
INSERT INTO registry.results (result_id, job_id, owner_user_id, model_version_id,
                              is_in_distribution, ood_score, ood_threshold, ood_reason, created_at)
SELECT gen_random_uuid(), j.job_id, s.owner_user_id, j.model_version_id,
       NOT flagged, CASE WHEN flagged THEN 9.4 ELSE 1.1 END, 3.0,
       CASE WHEN flagged THEN 'Noise level outside the training range' END,
       j.finished_at
FROM retrieval.jobs AS j
JOIN retrieval.spectra AS s ON s.spectrum_id = j.spectrum_id
CROSS JOIN LATERAL (SELECT (s.original_filename LIKE '%noisy%'
                            OR (j.batch_id IS NOT NULL
                                AND right(s.original_filename, 7) IN ('009.csv','018.csv','027.csv','036.csv','045.csv',
                                                                     '054.csv','063.csv','072.csv','081.csv','090.csv',
                                                                     '099.csv','108.csv','117.csv','126.csv','135.csv',
                                                                     '144.csv','153.csv','162.csv','171.csv','180.csv'))
                           ) AS flagged) AS f
WHERE j.job_status_id = 3;

INSERT INTO registry.result_parameters (result_id, parameter_id, median, ci68_low, ci68_high, ci95_low, ci95_high)
SELECT r.result_id, p.parameter_id, v.median,
       v.median - v.sigma, v.median + v.sigma, v.median - 2 * v.sigma, v.median + 2 * v.sigma
FROM registry.results AS r
CROSS JOIN catalog.parameters AS p
CROSS JOIN LATERAL (
    SELECT CASE p.parameter_id WHEN 1 THEN 900 + (('x' || right(r.job_id::text, 3))::bit(12)::int % 900)
                               WHEN 2 THEN -3.0 - (('x' || right(r.job_id::text, 2))::bit(8)::int % 30) / 10.0
                               ELSE        -4.0 - (('x' || right(r.job_id::text, 2))::bit(8)::int % 25) / 10.0 END::double precision AS median,
           CASE p.parameter_id WHEN 1 THEN 60 ELSE 0.3 END * CASE WHEN r.is_in_distribution THEN 1 ELSE 3 END::double precision AS sigma
) AS v;

INSERT INTO registry.provenance_records (result_id, spectrum_sha256, model_artifact_sha256, dataset_version_id,
                                         software_version, activity_started_at, activity_ended_at,
                                         agent_user_id, agent_service, spectrum_source, reduction_pipeline, target_name)
SELECT r.result_id, s.checksum_sha256, mv.artifact_sha256, mv.trained_on_dataset_version_id,
       'inference 0.1.0-test', j.started_at, j.finished_at, r.owner_user_id, 'retrieval-service',
       s.source, s.reduction_pipeline, s.target_name
FROM registry.results AS r
JOIN retrieval.jobs AS j ON j.job_id = r.job_id
JOIN retrieval.spectra AS s ON s.spectrum_id = j.spectrum_id
JOIN catalog.model_versions AS mv ON mv.model_version_id = r.model_version_id;

-- Sharing: Tom keeps planet_a private and shares the flagged planet_b;
-- Lea shares the first 50 batch results and makes one of them public.
UPDATE registry.results SET visibility_id = 2
 WHERE job_id = '00000000-0000-4000-8000-000000000502';
UPDATE registry.results SET visibility_id = 2
 WHERE job_id IN (SELECT job_id FROM retrieval.jobs
                  WHERE batch_id = '00000000-0000-4000-8000-000000000401' AND job_status_id = 3
                  ORDER BY job_id LIMIT 50);
UPDATE registry.results SET visibility_id = 3, public_identifier = 'exo.test.result-0001'
 WHERE job_id = '00000000-0000-4000-8000-000000002001';

-- Exports by the curator: one delivered, one refused because of the dataset terms.
INSERT INTO registry.exports (export_id, requested_by_user_id, export_format_id, requested_at, is_refused, refusal_reason) VALUES
    ('00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000002', 1, now() - interval '30 minutes', false, NULL),
    ('00000000-0000-4000-8000-000000000602', '00000000-0000-4000-8000-000000000002', 2, now() - interval '20 minutes', true,
     'Results derive from a dataset whose terms forbid export (Ariel Data Challenge 2025).');
INSERT INTO registry.export_items (export_id, result_id)
SELECT '00000000-0000-4000-8000-000000000601', result_id
FROM registry.results WHERE visibility_id > 1 ORDER BY shared_at, result_id LIMIT 20;

COMMIT;
