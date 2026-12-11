"""Unit tests for `exo_ml.abc_data` and `exo_ml.splits`."""
from __future__ import annotations

import os
import tempfile
import unittest

import h5py
import numpy as np

from exo_ml import abc_data as A
from exo_ml import splits as S


class TestAbcDataAndSplits(unittest.TestCase):
    def test_group_split_is_deterministic_and_disjoint(self) -> None:
        rng = np.random.default_rng(7)
        groups = np.repeat(np.arange(50), 4)
        has_trace = rng.random(200) < 0.4
        s1 = S.group_split(groups, has_trace, seed=42, heldout_traced=15, val_fraction=0.2)
        s2 = S.group_split(groups, has_trace, seed=42, heldout_traced=15, val_fraction=0.2)
        np.testing.assert_array_equal(s1, s2)
        S.check_disjoint(groups, s1)
        self.assertTrue((s1 == S.SPLIT_CODES["train"]).any())
        self.assertTrue((s1 == S.SPLIT_CODES["val"]).any())
        self.assertTrue((s1 == S.SPLIT_CODES["heldout"]).any())

        with self.assertRaises(ValueError):
            S.group_split(groups, has_trace[:-1])

        bad_split = s1.copy()
        bad_split[0] = (bad_split[1] + 1) % 3
        with self.assertRaises(AssertionError):
            S.check_disjoint(groups, bad_split)

    def test_weighted_quantiles_and_posterior_summary(self) -> None:
        rng = np.random.default_rng(12)
        samples = rng.normal(loc=10.0, scale=2.0, size=(4000, 6))
        weights = np.ones(4000)
        summary = A.summarize_posterior(samples, weights)
        self.assertEqual(summary["quantiles"].shape, (5, 6))
        np.testing.assert_allclose(summary["mean"], samples.mean(0), atol=1e-2)
        np.testing.assert_allclose(summary["quantiles"][2], np.median(samples, 0), atol=5e-2)
        draws = A.resample_posterior(samples, weights, 200, rng)
        self.assertEqual(draws.shape, (200, 6))
        with self.assertRaises(ValueError):
            A.weighted_quantiles(samples, np.zeros(4000), [0.5])

    def test_cleaning_mask_and_configuration_keys(self) -> None:
        aux = np.tile(np.array([100.0, 2e30, 7e8, 5800.0, 1.9e27, 3.5, 0.05, 7e7, 25.0]), (4, 1))
        aux[3, 0] = 250.0
        keys = A.configuration_keys(aux)
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[0], keys[3])

        geom = float(A.geometric_depth(aux[:1])[0])  # (7e7 / 7e8)^2 = 0.01
        spec = np.full((4, A.N_BINS), geom * 1.1)
        noise = np.full((4, A.N_BINS), 5e-5)
        spec[1, 0] = 1.05          # depth >= 1 -> rejected
        spec[2, :] = geom * 5.0    # extended atmosphere -> rejected
        noise[3, 0] = -1e-5        # non-positive noise -> not_finite/invalid
        keep, counts = A.cleaning_mask(spec, noise, aux)
        np.testing.assert_array_equal(keep, [True, False, False, False])
        self.assertEqual(counts, {"not_finite": 1, "depth_ge_1": 1, "extended_atmosphere": 1, "kept": 1})

    def test_hdf5_and_csv_readers_and_level1_conversions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            spec_h5 = os.path.join(tmp, "spectra.hdf5")
            trace_h5 = os.path.join(tmp, "traces.hdf5")
            wl = np.linspace(7.2, 0.55, A.N_BINS)
            wd = np.full(A.N_BINS, 0.05)
            with h5py.File(spec_h5, "w") as h:
                for pid in (10, 2):
                    g = h.create_group(f"Planet_{pid}")
                    g.create_dataset("instrument_wlgrid", data=wl)
                    g.create_dataset("instrument_spectrum", data=np.full(A.N_BINS, 0.01 + pid * 1e-4))
                    g.create_dataset("instrument_noise", data=np.full(A.N_BINS, 4e-5))
                    g.create_dataset("instrument_width", data=wd)
            s = A.read_spectra(spec_h5)
            np.testing.assert_array_equal(s.ids, [2, 10])
            self.assertEqual(len(A.sha256_file(spec_h5)), 64)

            with h5py.File(trace_h5, "w") as h:
                g2 = h.create_group("Planet_2")
                g2.create_dataset("tracedata", data=np.ones((50, 6)) * 3.0)
                g2.create_dataset("weights", data=np.ones(50))
                g10 = h.create_group("Planet_10")
                g10.create_dataset("tracedata", data=np.nan)
            has, q, m, sd, draws = A.read_traces(trace_h5, [2, 10], n_samples=25, sample_ids={2}, seed=1)
            np.testing.assert_array_equal(has, [True, False])
            self.assertEqual(draws[2].shape, (25, 6))
            self.assertTrue(np.isnan(q[1]).all())

            csv_path = os.path.join(tmp, "fm.csv")
            with open(csv_path, "w", encoding="utf-8", newline="\n") as f:
                f.write("planet_ID," + ",".join(A.FM_COLUMNS) + "\n")
                f.write("2,1200,-4,-5,-6,-5,-7\n")
                f.write("10,,,,,,\n")
            hdr, tbl = A.read_table(csv_path, A.FM_COLUMNS)
            mat = A.table_matrix(tbl, [2, 10])
            self.assertEqual(mat[0, 0], 1200.0)
            self.assertTrue(np.isnan(mat[1, 0]))

            l1_csv = os.path.join(tmp, "l1.csv")
            l1_cols = A.AUX_COLUMNS + ["planet_mass", "planet_radius", "planet_temp_model"] + [f"{m}_model" for m in A.LEVEL1_MOLECULES]
            with open(l1_csv, "w", encoding="utf-8", newline="\n") as f:
                f.write("planet_ID," + ",".join(l1_cols) + "\n")
                vals = [100, 2e30, 7e8, 5800, 1.0, 3.0, 0.05, 1.0, 25.0, 1.0, 1.0, 1500.0, 1e-4, 1e-5, 1e-6, 1e-4, 1e-7]
                f.write("2," + ",".join(str(v) for v in vals) + "\n")
            h1, t1 = A.read_table(l1_csv)
            aux1 = A.level1_aux(t1, h1, [2])
            p1 = A.level1_parameters(t1, h1, [2])
            self.assertAlmostEqual(aux1[0, A.AUX_COLUMNS.index("planet_mass_kg")], A.JUPITER_MASS_KG)
            self.assertAlmostEqual(aux1[0, A.AUX_COLUMNS.index("planet_radius_m")], A.JUPITER_RADIUS_M)
            np.testing.assert_allclose(p1[0], [1500.0, -4.0, -5.0, -6.0, -4.0, -7.0])


if __name__ == "__main__":
    unittest.main()
