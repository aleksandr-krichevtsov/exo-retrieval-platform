"""Unit tests for `exo_ml.features`, `exo_ml.ood` and `exo_ml.metrics`."""
from __future__ import annotations

import unittest

import numpy as np

from exo_ml.features import N_BINS, FeatureScaler, add_noise_realisation, extract_raw_features
from exo_ml.metrics import (
    bootstrap_ci,
    coverage_indicators,
    holm_adjust,
    mae_rmse,
    paired_wilcoxon_holm,
    per_spectrum_k2a,
    pit_histogram,
    pit_values,
    quantiles_from_samples,
    summarize_predictions,
)
from exo_ml.ood import REASON_RANGE, REASON_SHAPE, OODDetector, build_ood_benchmarks


class TestFeaturesOODAndMetrics(unittest.TestCase):
    def setUp(self) -> None:
        self.rng = np.random.default_rng(123)
        slope = np.linspace(-0.0015, 0.0015, N_BINS)[None, :]
        self.spec = 0.012 + slope + 0.00015 * self.rng.normal(size=(120, N_BINS))
        self.noise = np.full((120, N_BINS), 5e-5)
        self.aux = np.abs(self.rng.normal(loc=10.0, scale=1.0, size=(120, 9))) + 1.0
        self.targets = self.rng.normal(size=(120, 6))

    def test_feature_extraction_and_scaler_roundtrip(self) -> None:
        raw_2d = extract_raw_features(self.spec, self.noise)
        self.assertEqual(raw_2d.shape, (120, 106))
        # First 52 standardised shape bins sum to zero for every spectrum.
        np.testing.assert_allclose(raw_2d[:, :N_BINS].sum(axis=1), 0.0, atol=1e-10)

        raw_1d = extract_raw_features(self.spec[0], self.noise[0])
        np.testing.assert_allclose(raw_1d, raw_2d[0])

        raw_aux = extract_raw_features(self.spec, self.noise, aux=self.aux)
        self.assertEqual(raw_aux.shape, (120, 115))

        # Flat spectrum edge case (std == 0) stays finite.
        flat = np.full(N_BINS, 0.015)
        self.assertTrue(np.isfinite(extract_raw_features(flat, self.noise[0])).all())

        with self.assertRaises(ValueError):
            extract_raw_features(np.ones(10), np.ones(10))
        with self.assertRaises(ValueError):
            extract_raw_features(self.spec[0], np.zeros(N_BINS))

        scaler = FeatureScaler.fit(self.spec, self.noise, self.targets)
        x_sc = scaler.transform_x(self.spec, self.noise)
        np.testing.assert_allclose(x_sc.mean(0), 0.0, atol=1e-10)
        y_rec = scaler.inverse_transform_y(scaler.transform_y(self.targets))
        np.testing.assert_allclose(y_rec, self.targets, atol=1e-10)

        reloaded = FeatureScaler.from_arrays(scaler.to_arrays())
        np.testing.assert_allclose(reloaded.transform_x(self.spec[0], self.noise[0]), x_sc[0])
        with self.assertRaises(ValueError):
            scaler.transform_x(self.spec, self.noise, aux=self.aux)

        noisy = add_noise_realisation(self.spec, self.noise, np.random.default_rng(1))
        self.assertEqual(noisy.shape, self.spec.shape)
        self.assertFalse(np.allclose(noisy, self.spec))

    def test_ood_detector_equivalence_and_benchmarks(self) -> None:
        scaler = FeatureScaler.fit(self.spec[:80], self.noise[:80], self.targets[:80])
        det = OODDetector.fit(scaler, self.spec[:80], self.noise[:80], self.spec[80:100], self.noise[80:100])
        det2 = OODDetector.from_arrays(det.to_arrays())

        bms = build_ood_benchmarks(self.spec[100:], self.noise[100:], self.spec[:80], seed_b1=1)
        for key, (sb, nb) in bms.items():
            ev = det2.evaluate(scaler, sb, nb)
            # Invariant required by RetrievalService: combined_score > threshold <=> flagged
            np.testing.assert_array_equal(ev.combined_score > ev.threshold, ev.flagged)
            self.assertGreaterEqual(ev.flagged.mean(), 0.90, f"{key} should be flagged >= 90%")

        ev_b2 = det2.evaluate(scaler, *bms["B2_depth_out_of_range"])
        self.assertTrue(all(r == REASON_RANGE for r in ev_b2.reasons))

        # Construct a shape anomaly with identical mean depth and identical noise/depth distribution -> REASON_SHAPE
        weird_shape = self.spec[0, ::-1].copy()
        ev_shape = det2.evaluate(scaler, weird_shape, self.noise[0])
        self.assertFalse(ev_shape.range_flagged[0])
        self.assertTrue(ev_shape.flagged[0])
        self.assertEqual(ev_shape.reasons[0], REASON_SHAPE)

    def test_metrics_bootstrap_and_wilcoxon_holm(self) -> None:
        n = 60
        true_y = self.rng.normal(size=(n, 6))
        samples_a = true_y[:, None, :] + self.rng.normal(scale=1.0, size=(n, 400, 6))
        samples_b = true_y[:, None, :] + 0.8 + self.rng.normal(scale=1.0, size=(n, 400, 6))
        ns_q = quantiles_from_samples(samples_a)
        pred_a = quantiles_from_samples(samples_a)
        pred_b = quantiles_from_samples(samples_b)

        k2a_a = per_spectrum_k2a(pred_a, ns_q)
        k2a_b = per_spectrum_k2a(pred_b, ns_q)
        np.testing.assert_allclose(k2a_a, 0.0, atol=1e-12)
        self.assertTrue((k2a_b.mean(0) > 0.5).all())

        c68, c95 = coverage_indicators(pred_a, true_y)
        self.assertTrue((c68.mean(0) > 0.50).all())
        self.assertTrue((c95.mean(0) > 0.80).all())
        mae, rmse = mae_rmse(pred_b, true_y)
        self.assertTrue((rmse >= mae).all())

        pit = pit_values(samples_a, true_y)
        hist = pit_histogram(pit, bins=10)
        self.assertEqual(len(hist["parameters"]), 6)

        # 1D, 2D, and 3D (multi-seed) bootstrap
        m1, lo1, hi1 = bootstrap_ci(k2a_b[:, 0], n_resamples=100)
        self.assertTrue(lo1 <= m1 <= hi1)
        multi_seed_q = np.stack([pred_a, pred_b], axis=0)
        summary_multi = summarize_predictions(multi_seed_q, true_y, ns_quantiles=ns_q, nll=1.23, n_bootstrap=80)
        self.assertEqual(summary_multi["n_seeds"], 2)
        self.assertIn("k2a_ci95", summary_multi["parameters"]["temperature"])

        adj = holm_adjust([0.001, 0.02, 0.04, 0.20])
        self.assertAlmostEqual(adj[0], 0.004)
        self.assertTrue(adj[0] <= adj[1] <= adj[2] <= adj[3] <= 1.0)

        w_rows = paired_wilcoxon_holm(k2a_a, k2a_b)
        self.assertEqual(len(w_rows), 6)
        self.assertTrue(all(r["significant_alpha_0_05"] for r in w_rows))


if __name__ == "__main__":
    unittest.main()
