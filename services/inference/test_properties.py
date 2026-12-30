"""Property-based tests (Hypothesis) for ModelBackend implementations (StubBackend & SurrogateBackend).

Uses Hypothesis strategies with deterministic seeding (`derandomize=True`, `database=None`) and
automatic counterexample shrinking to verify physical and statistical invariants:
- Interval ordering: ci95[0] <= ci68[0] <= median <= ci68[1] <= ci95[1]
- Finite numeric values and non-negative OOD score
- Permutation invariance with respect to input bin order (SurrogateBackend)
- Determinism on repeated identical calls
- Monotonicity / OOD flagging under extreme noise or transit-depth shifts
"""
from __future__ import annotations

import math
import os
import random
import unittest

from hypothesis import given, settings, strategies as st

from model_backend import SpectrumPoint, StubBackend, check_prediction
from surrogate_backend import DEFAULT_BUNDLE_PATH, PARAMETERS, SurrogateBackend

DEMO_GRID = (1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3)

_stub_spectrum_st = st.tuples(
    *(
        st.builds(
            SpectrumPoint,
            wavelength_um=st.just(w),
            depth=st.floats(min_value=0.0005, max_value=0.08, allow_nan=False, allow_infinity=False),
            depth_err=st.floats(min_value=1e-6, max_value=5e-4, allow_nan=False, allow_infinity=False),
        )
        for w in DEMO_GRID
    )
)


class StubBackendProperties(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.backend = StubBackend()
        cls.backend.load()

    @settings(max_examples=100, derandomize=True, database=None, deadline=None)
    @given(spectrum=_stub_spectrum_st)
    def test_invariants_hold_across_generated_spectra(self, spectrum: tuple[SpectrumPoint, ...]) -> None:
        pts = list(spectrum)
        params = self.backend.supported_parameters()
        pred = self.backend.predict(pts, params)
        check_prediction(pred, params)
        self.assertGreaterEqual(pred.ood_score, 0.0)
        self.assertTrue(math.isfinite(pred.ood_score) and math.isfinite(pred.ood_threshold))
        for est in pred.parameters:
            self.assertLessEqual(est.ci95[0], est.ci68[0])
            self.assertLessEqual(est.ci68[0], est.median)
            self.assertLessEqual(est.median, est.ci68[1])
            self.assertLessEqual(est.ci68[1], est.ci95[1])

        # Determinism: repeating the same spectrum yields bit-identical output.
        # (StubBackend intentionally hashes points in list order to keep Stage-2 captured examples stable.)
        self.assertEqual(self.backend.predict(pts, params), pred)

    @settings(max_examples=25, derandomize=True, database=None, deadline=None)
    @given(
        base_err=st.floats(min_value=1e-6, max_value=1e-4, allow_nan=False, allow_infinity=False),
        factor=st.floats(min_value=2.0, max_value=20.0, allow_nan=False, allow_infinity=False),
    )
    def test_noise_scaling_monotonically_increases_stub_ood_score(self, base_err: float, factor: float) -> None:
        base = [SpectrumPoint(w, 0.015, base_err) for w in DEMO_GRID]
        noisy = [SpectrumPoint(w, 0.015, base_err * factor) for w in DEMO_GRID]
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

    @settings(max_examples=12, derandomize=True, database=None, deadline=None)
    @given(
        base_depth=st.floats(min_value=0.002, max_value=0.025, allow_nan=False, allow_infinity=False),
        depth_err=st.floats(min_value=1e-5, max_value=1e-4, allow_nan=False, allow_infinity=False),
        shuffle_seed=st.integers(min_value=0, max_value=10_000),
    )
    def test_invariants_and_permutation_invariance(
        self,
        base_depth: float,
        depth_err: float,
        shuffle_seed: int,
    ) -> None:
        rng = random.Random(shuffle_seed)
        params = list(PARAMETERS)
        spectrum = [
            SpectrumPoint(
                wavelength_um=w,
                depth=max(1e-5, base_depth + rng.gauss(0.0, 2e-4)),
                depth_err=depth_err,
            )
            for w in self.grid
        ]
        pred = self.backend.predict(spectrum, params)
        check_prediction(pred, params)
        self.assertGreaterEqual(pred.ood_score, 0.0)
        self.assertEqual(len(pred.parameters), len(params))
        for est in pred.parameters:
            self.assertLessEqual(est.ci95[0], est.ci68[0])
            self.assertLessEqual(est.ci68[0], est.median)
            self.assertLessEqual(est.median, est.ci68[1])
            self.assertLessEqual(est.ci68[1], est.ci95[1])

        # Determinism & input-row permutation invariance.
        self.assertEqual(self.backend.predict(spectrum, params), pred)
        shuffled = list(spectrum)
        rng.shuffle(shuffled)
        self.assertEqual(self.backend.predict(shuffled, params), pred)

    @settings(max_examples=5, derandomize=True, database=None, deadline=None)
    @given(extreme_depth=st.floats(min_value=0.35, max_value=0.95, allow_nan=False, allow_infinity=False))
    def test_extreme_out_of_range_depth_is_flagged_ood(self, extreme_depth: float) -> None:
        extreme = [SpectrumPoint(w, extreme_depth, 5e-5) for w in self.grid]
        pred = self.backend.predict(extreme, list(PARAMETERS))
        check_prediction(pred, list(PARAMETERS))
        self.assertGreater(pred.ood_score, pred.ood_threshold)


if __name__ == "__main__":
    unittest.main()
