-- Generated programmatically by ml/scripts/write_db_seed.py — DO NOT EDIT BY HAND.
-- Seeds PostgreSQL with the real 52-bin ABC wavelength grid (`abc-52`), all six ABC atmospheric parameters,
-- the `abc-v1` dataset version (CC BY 4.0, Zenodo 6770103) and the trained neural surrogate (`surrogate-maf5-0.1.0`)
-- so the platform runs real 52-bin retrievals when started with `MODEL_BACKEND=surrogate`.
-- Note: this seed replaces the 8-bin `demo-8` test fixture. `db/scripts/verify.sh`, `scripts/e2e.sh` and the contract
-- tests check that fixture: reload it with `db/scripts/load-test-data.sh` (and `MODEL_BACKEND=stub`) before running them.

BEGIN;

ALTER TABLE registry.results DISABLE TRIGGER results_protect_shared;
ALTER TABLE registry.result_parameters DISABLE TRIGGER result_parameters_protect_shared;
ALTER TABLE registry.provenance_records DISABLE TRIGGER provenance_protect_shared;
TRUNCATE registry.export_items, registry.exports, registry.provenance_records,
         registry.result_parameters, registry.results,
         retrieval.jobs, retrieval.batches, retrieval.spectrum_points, retrieval.spectra,
         retrieval.grid_bins, retrieval.wavelength_grids,
         catalog.model_version_parameters, catalog.model_versions, catalog.models,
         catalog.parameters, catalog.split_instances, catalog.dataset_splits,
         catalog.dataset_versions, catalog.datasets;
ALTER TABLE registry.results ENABLE TRIGGER results_protect_shared;
ALTER TABLE registry.result_parameters ENABLE TRIGGER result_parameters_protect_shared;
ALTER TABLE registry.provenance_records ENABLE TRIGGER provenance_protect_shared;

-- Ensure default researcher, curator and admin accounts exist if loaded onto an empty migrated database.
INSERT INTO identity.users (user_id, email, full_name, password_hash) VALUES
    ('00000000-0000-4000-8000-000000000001', 'tom.novak@example.org',  'Tom Novak',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000002', 'anna.weber@example.org', 'Anna Weber',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8'),
    ('00000000-0000-4000-8000-000000000003', 'admin@example.org',      'Platform Admin',
     '$argon2id$v=19$m=65536,t=3,p=4$/8nmiqaEOm8Uc/BLlOPAfQ$VXeIZRP9i/sKahb/it2hJv3eC8MObG2qBoDg9ZfvHT8')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO identity.user_roles (user_id, role_id, granted_by) VALUES
    ('00000000-0000-4000-8000-000000000001', 1, NULL),
    ('00000000-0000-4000-8000-000000000002', 2, '00000000-0000-4000-8000-000000000003'),
    ('00000000-0000-4000-8000-000000000003', 3, NULL)
ON CONFLICT DO NOTHING;

-- Dataset: ABC (Zenodo 6770103 v1, CC BY 4.0)
INSERT INTO catalog.datasets (dataset_id, code, name, source_url, licence_id,
                              redistribution_allowed, derived_export_allowed, terms_note) VALUES
    ('00000000-0000-4000-8000-000000000101', 'abc',
     'Atmospheric Big Challenge (ABC) database (Changeat & Yip 2023)',
     'https://doi.org/10.5281/zenodo.6770103', 1, true, true,
     'CC BY 4.0 attribution required: Changeat, Q. & Yip, K. H. (2023), RAS Techniques and Instruments 2(1), 45-61.');

INSERT INTO catalog.dataset_versions (dataset_version_id, dataset_id, version_label, checksum_sha256, instance_count) VALUES
    ('00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-000000000101', 'abc-v1',
     '0450d7f8386c049fab7e0b39231f5525ce902750877026f66f53a8fefa7e4337', 91081);

INSERT INTO catalog.dataset_splits (dataset_split_id, dataset_version_id, split_type_id, random_seed) VALUES
    ('00000000-0000-4000-8000-000000000121', '00000000-0000-4000-8000-000000000111', 1, 20261205),
    ('00000000-0000-4000-8000-000000000122', '00000000-0000-4000-8000-000000000111', 2, 20261205),
    ('00000000-0000-4000-8000-000000000123', '00000000-0000-4000-8000-000000000111', 3, 20261205);

-- Six ABC atmospheric forward-model parameters
INSERT INTO catalog.parameters (parameter_id, code, name, unit, description) VALUES
    (1, 'temperature', 'Isothermal atmospheric temperature', 'K',                  'Forward-model isothermal temperature T'),
    (2, 'log_h2o',     'Water vapour abundance',             'log10 mixing ratio', 'log10 volume mixing ratio of H2O'),
    (3, 'log_co2',     'Carbon dioxide abundance',           'log10 mixing ratio', 'log10 volume mixing ratio of CO2'),
    (4, 'log_ch4',     'Methane abundance',                  'log10 mixing ratio', 'log10 volume mixing ratio of CH4'),
    (5, 'log_co',      'Carbon monoxide abundance',          'log10 mixing ratio', 'log10 volume mixing ratio of CO'),
    (6, 'log_nh3',     'Ammonia abundance',                  'log10 mixing ratio', 'log10 volume mixing ratio of NH3');

INSERT INTO catalog.models (model_id, code, name, stage, description) VALUES
    ('00000000-0000-4000-8000-000000000201', 'surrogate',
     'Conditional Masked Autoregressive Flow surrogate (ABC 52-bin NPE)', 2,
     'Neural posterior estimation model trained on ABC Level 2 with dynamic observational noise augmentation');

INSERT INTO catalog.model_versions (model_version_id, model_id, version_label, trained_on_dataset_version_id,
                                    artifact_sha256, model_status_id, calibration_passed) VALUES
    ('00000000-0000-4000-8000-000000000211', '00000000-0000-4000-8000-000000000201', 'surrogate-maf5-0.1.0',
     '00000000-0000-4000-8000-000000000111', 'abf5d7d31195eb137c40ce127b4cca723c79aa51a29f4bfa6477623efeec1618', 2, true);

INSERT INTO catalog.model_version_parameters (model_version_id, parameter_id)
SELECT '00000000-0000-4000-8000-000000000211'::uuid, p.parameter_id FROM catalog.parameters AS p;

-- 52-bin Ariel Tier-2 wavelength grid of the ABC database (ascending wavelength order, 0.55-7.28 um)
INSERT INTO retrieval.wavelength_grids (grid_id, code, description, bin_count) VALUES
    (1, 'abc-52', 'Ariel 52-bin wavelength grid of the ABC database (0.55-7.28 um)', 52);

INSERT INTO retrieval.grid_bins (grid_id, bin_index, wavelength_um) VALUES
    (1, 0, 0.550000),
    (1, 1, 0.700000),
    (1, 2, 0.950000),
    (1, 3, 1.156375),
    (1, 4, 1.274903),
    (1, 5, 1.405581),
    (1, 6, 1.549653),
    (1, 7, 1.708493),
    (1, 8, 1.883613),
    (1, 9, 1.969598),
    (1, 10, 2.009186),
    (1, 11, 2.049571),
    (1, 12, 2.090767),
    (1, 13, 2.132792),
    (1, 14, 2.175661),
    (1, 15, 2.219392),
    (1, 16, 2.264002),
    (1, 17, 2.309508),
    (1, 18, 2.355929),
    (1, 19, 2.403283),
    (1, 20, 2.451589),
    (1, 21, 2.500866),
    (1, 22, 2.551134),
    (1, 23, 2.602411),
    (1, 24, 2.654720),
    (1, 25, 2.708080),
    (1, 26, 2.762512),
    (1, 27, 2.818039),
    (1, 28, 2.874681),
    (1, 29, 2.932462),
    (1, 30, 2.991405),
    (1, 31, 3.051532),
    (1, 32, 3.112868),
    (1, 33, 3.175436),
    (1, 34, 3.239263),
    (1, 35, 3.304372),
    (1, 36, 3.370790),
    (1, 37, 3.438543),
    (1, 38, 3.507657),
    (1, 39, 3.578161),
    (1, 40, 3.650082),
    (1, 41, 3.723449),
    (1, 42, 4.032167),
    (1, 43, 4.305458),
    (1, 44, 4.597272),
    (1, 45, 4.908865),
    (1, 46, 5.241577),
    (1, 47, 5.596840),
    (1, 48, 5.976181),
    (1, 49, 6.381233),
    (1, 50, 6.813739),
    (1, 51, 7.275559);

COMMIT;
