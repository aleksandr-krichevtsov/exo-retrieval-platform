"""Programmatically writes `db/seeds/01_abc_surrogate.sql` from the exported bundle and `docs/ml/` manifest."""
from __future__ import annotations

import argparse
import hashlib
import json
import os

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def sha256_of(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true",
                    help="do not write; exit 1 if db/seeds/01_abc_surrogate.sql differs from the regenerated text")
    args = ap.parse_args(argv)
    bundle_path = os.path.join(ROOT, "services", "inference", "models", "surrogate-abc-v1.npz")
    manifest_path = os.path.join(ROOT, "docs", "ml", "data-manifest.json")
    val_path = os.path.join(ROOT, "docs", "ml", "evidence", "validation_and_selection.json")
    held_path = os.path.join(ROOT, "docs", "ml", "evidence", "heldout_evaluation.json")
    out_sql = os.path.join(ROOT, "db", "seeds", "01_abc_surrogate.sql")

    bundle_sha = sha256_of(bundle_path)
    manifest_sha = sha256_of(manifest_path)
    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)
    with open(val_path, encoding="utf-8") as f:
        val = json.load(f)
    with open(held_path, encoding="utf-8") as f:
        held = json.load(f)

    with np.load(bundle_path, allow_pickle=False) as z:
        wl = np.asarray(z["grid_wavelength"], dtype=np.float64)
    asc = np.argsort(wl)
    wl_asc = wl[asc]

    ver_label = val["exported_bundle"]["software_version"]
    # catalog.model_versions.calibration_passed: calibration (H2, noisy 68 % and 95 % coverage within 5 pp) and the
    # reliability flag (H3) must both have passed on the locked held-out evaluation (docs/ml/README.md, section 2).
    verdict = held["hypotheses_verdict"]
    cal_passed = "true" if (verdict["H2_both_noisy_within_5pp"] and verdict["H3_passed"]) else "false"
    total_instances = (
        int(manifest["splits"]["train"]["instances"])
        + int(manifest["splits"]["val"]["instances"])
        + int(manifest["splits"]["heldout"]["instances"])
    )
    seed_num = int(manifest["seed"])

    bin_rows = ",\n    ".join(f"(1, {idx}, {w:.6f})" for idx, w in enumerate(wl_asc))

    sql = f"""-- Generated programmatically by ml/scripts/write_db_seed.py — DO NOT EDIT BY HAND.
-- Seeds PostgreSQL with the real 52-bin ABC wavelength grid (`abc-52`), all six ABC atmospheric parameters,
-- the `abc-v1` dataset version (CC BY 4.0, Zenodo 6770103) and the trained neural surrogate (`{ver_label}`)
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
     '{manifest_sha}', {total_instances});

INSERT INTO catalog.dataset_splits (dataset_split_id, dataset_version_id, split_type_id, random_seed) VALUES
    ('00000000-0000-4000-8000-000000000121', '00000000-0000-4000-8000-000000000111', 1, {seed_num}),
    ('00000000-0000-4000-8000-000000000122', '00000000-0000-4000-8000-000000000111', 2, {seed_num}),
    ('00000000-0000-4000-8000-000000000123', '00000000-0000-4000-8000-000000000111', 3, {seed_num});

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
    ('00000000-0000-4000-8000-000000000211', '00000000-0000-4000-8000-000000000201', '{ver_label}',
     '00000000-0000-4000-8000-000000000111', '{bundle_sha}', 2, {cal_passed});

INSERT INTO catalog.model_version_parameters (model_version_id, parameter_id)
SELECT '00000000-0000-4000-8000-000000000211'::uuid, p.parameter_id FROM catalog.parameters AS p;

-- 52-bin Ariel Tier-2 wavelength grid of the ABC database (ascending wavelength order, 0.55-7.28 um)
INSERT INTO retrieval.wavelength_grids (grid_id, code, description, bin_count) VALUES
    (1, 'abc-52', 'Ariel 52-bin wavelength grid of the ABC database (0.55-7.28 um)', 52);

INSERT INTO retrieval.grid_bins (grid_id, bin_index, wavelength_um) VALUES
    {bin_rows};

COMMIT;
"""
    if args.check:
        current = ""
        if os.path.isfile(out_sql):
            with open(out_sql, encoding="utf-8", newline="") as f:
                current = f.read()
        if current != sql:
            print(f"FAIL: {out_sql} is out of date; run python ml/scripts/write_db_seed.py")
            return 1
        print(f"PASS  {os.path.relpath(out_sql, ROOT)} matches the bundle and evidence (calibration_passed={cal_passed})")
        return 0
    os.makedirs(os.path.dirname(out_sql), exist_ok=True)
    with open(out_sql, "w", encoding="utf-8", newline="\n") as f:
        f.write(sql)
    print(f"Wrote {out_sql} (bundle sha256={bundle_sha})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
