"""Deterministic property-based tests for ModelBackend implementations (StubBackend & SurrogateBackend).

Verifies physical and statistical invariants across randomly generated spectra:
- Interval ordering: ci95[0] <= ci68[0] <= median <= ci68[1] <= ci95[1]
- Finite numeric values and non-negative OOD score
- Permutation invariance with respect to input bin order
- Determinism on repeated identical calls
- Monotonicity / OOD flagging under extreme noise or transit-depth shifts
"""
from __future__ import annotations

import math
import os
import random
import unittest

from model_backend import SpectrumPoint, StubBackend, check_prediction
from surrogate_backend import DEFAULT_BUNDLE_PATH, PARAMETERS, SurrogateBackend

DEMO_GRID = (1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3)


class StubBackendProperties(unittest.TestCase):
    def setUp(self) -> None:
        self.backend = StubBackend()
        self.backend.load()

    def test_invariants_hold_across_100_random_spectra(self) -> None:
        rng = random.Random(20261215)
        params = self.backend.supported_parameters()
        for trial in range(100):
            spectrum = [
                SpectrumPoint(
                    wavelength_um=w,
                    depth=rng.uniform(0.0005, 0.08),
                    depth_err=rng.uniform(1e-6, 5e-4),
                )
                for w in DEMO_GRID
            ]
            pred = self.backend.predict(spectrum, params)
            check_prediction(pred, params)
            self.assertGreaterEqual(pred.ood_score, 0.0, f"trial {trial}: negative ood_score")
            self.assertTrue(math.isfinite(pred.ood_score) and math.isfinite(pred.ood_threshold))
            for est in pred.parameters:
                self.assertLessEqual(est.ci95[0], est.ci68[0])
                self.assertLessEqual(est.ci68[0], est.median)
                self.assertLessEqual(est.median, est.ci68[1])
                self.assertLessEqual(est.ci68[1], est.ci95[1])

            # Determinism: repeating the same spectrum yields bit-identical output.
            # (StubBackend intentionally hashes points in list order to keep Stage-2 captured examples stable.)
            pred_repeat = self.backend.predict(spectrum, params)
            self.assertEqual(pred_repeat, pred)

    def test_noise_scaling_monotonically_increases_stub_ood_score(self) -> None:
        base = [SpectrumPoint(w, 0.015, 2e-5) for w in DEMO_GRID]
        noisy = [SpectrumPoint(w, 0.015, 2e-4) for w in DEMO_GRID]
        params = self.backend.supported_parameters()
        p_base = self.backend.predict(base, params)
        p_noisy = self.backend.predict(noisy, params)
        self.assertGreater(p_noisy.ood_score, p_base.ood_score)


class SurrogateBackendProperties(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not os.path.exists(DEFAULT_BUNDLE_PATH):
            raise unittest.SkipTest(f"model bundle missing: {DEFAULT_BUNDLE_PATH}")
        cls.backend = SurrogateBackend(DEFAULT_BUNDLE_PATH)
        cls.backend.load()
        cls.grid = [float(w) for w in cls.backend._grid_wl]

    def test_invariants_and_permutation_invariance_across_20_random_spectra(self) -> None:
        rng = random.Random(20261216)
        params = list(PARAMETERS)
        for trial in range(20):
            base_depth = rng.uniform(0.002, 0.025)
            spectrum = [
                SpectrumPoint(
                    wavelength_um=w,
                    depth=max(1e-5, base_depth + rng.gauss(0.0, 2e-4)),
                    depth_err=rng.uniform(1e-5, 1e-4),
                )
                for w in self.grid
            ]
            pred = self.backend.predict(spectrum, params)
            check_prediction(pred, params)
            self.assertGreaterEqual(pred.ood_score, 0.0, f"trial {trial}")
            self.assertEqual(len(pred.parameters), len(params))
            for est in pred.parameters:
                self.assertLessEqual(est.ci95[0], est.ci68[0])
                self.assertLessEqual(est.ci68[0], est.median)
                self.assertLessEqual(est.median, est.ci68[1])
                self.assertLessEqual(est.ci68[1], est.ci95[1])

            # Check determinism & input-row permutation invariance on subset of trials.
            if trial < 5:
                self.assertEqual(self.backend.predict(spectrum, params), pred)
                shuffled = list(spectrum)
                rng.shuffle(shuffled)
                self.assertEqual(self.backend.predict(shuffled, params), pred)

    def test_extreme_out_of_range_depth_is_flagged_ood(self) -> None:
        # Transit depth 0.50 (50% stellar occultation) is far above training range.
        extreme = [SpectrumPoint(w, 0.50, 5e-5) for w in self.grid]
        pred = self.backend.predict(extreme, list(PARAMETERS))
        check_prediction(pred, list(PARAMETERS))
        self.assertGreater(pred.ood_score, pred.ood_threshold)


if __name__ == "__main__":
    unittest.main()
