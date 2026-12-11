"""Tests of the model layer and the business layer: python -m unittest."""
import hashlib
import json
import os
import tempfile
import threading
import time
import unittest
from unittest import mock

from model_backend import (ModelBackend, ModelOutputError, ParameterEstimate, Prediction, SpectrumPoint, StubBackend,
                           available_backends, check_prediction, create_backend, register_backend, run_backend)
from surrogate_backend import PARAMETERS as SURROGATE_PARAMETERS, ModelIntegrityError, SurrogateBackend

# SHA-256 of services/inference/models/surrogate-abc-v1.npz (also in docs/ml/evidence and the SQL seed; ml/scripts/check_model_sync.py)
REPO_BUNDLE_SHA256 = "abf5d7d31195eb137c40ce127b4cca723c79aa51a29f4bfa6477623efeec1618"

SPECTRUM = [{"wavelength_um": w, "depth": 0.0145, "depth_err": 4e-5} for w in (1.0, 1.9, 2.8)]


def _make_mini_bundle(path: str) -> list:
    """Writes a minimal valid 52-bin ABC surrogate `.npz` bundle for unit tests when no trained file is given."""
    import numpy as np

    rng = np.random.default_rng(7)
    n_bins, x_dim, y_dim, ctx_dim, hid_dim = 52, 106, 6, 8, 12
    wl = np.linspace(7.25, 0.55, n_bins)
    arrays = {
        "metadata_json": np.array(json.dumps({"software_version": "surrogate-test-0.1.0", "model_id": "M4"})),
        "grid_wavelength": wl,
        "grid_width": np.full(n_bins, 0.05),
        "scaler_x_mean": np.zeros(x_dim),
        "scaler_x_std": np.ones(x_dim),
        "scaler_y_mean": np.array([1200.0, -5.0, -6.0, -6.0, -5.0, -7.0]),
        "scaler_y_std": np.array([300.0, 1.0, 1.0, 1.0, 1.0, 1.0]),
        "scaler_include_aux": np.array(0, dtype=np.int8),
        "ood_depth_bounds": np.array([-3.0, -1.0]),
        "ood_noise_ratio_bounds": np.array([-3.5, -1.8]),
        "ood_feat_mean": np.zeros(x_dim),
        "ood_precision": np.eye(x_dim),
        "ood_mahalanobis_threshold": np.array(12.0),
        "ood_ridge": np.array(1e-3),
        "n_flows": np.array(1, dtype=np.int64),
        "flow0_n_blocks": np.array(1, dtype=np.int64),
        "flow0_y_dim": np.array(y_dim, dtype=np.int64),
        "flow0_max_log_scale": np.array(2.0, dtype=np.float32),
        "flow0_perms": np.array([list(range(y_dim))], dtype=np.int64),
        "flow0_inv_perms": np.array([list(range(y_dim))], dtype=np.int64),
        "flow0_enc_fc1_w": rng.normal(0, 0.05, (ctx_dim, x_dim)).astype(np.float32),
        "flow0_enc_fc1_b": np.zeros(ctx_dim, dtype=np.float32),
        "flow0_enc_ln1_w": np.ones(ctx_dim, dtype=np.float32),
        "flow0_enc_ln1_b": np.zeros(ctx_dim, dtype=np.float32),
        "flow0_enc_fc2_w": rng.normal(0, 0.05, (ctx_dim, ctx_dim)).astype(np.float32),
        "flow0_enc_fc2_b": np.zeros(ctx_dim, dtype=np.float32),
        "flow0_enc_ln2_w": np.ones(ctx_dim, dtype=np.float32),
        "flow0_enc_ln2_b": np.zeros(ctx_dim, dtype=np.float32),
        "flow0_b0_w1": np.zeros((hid_dim, y_dim), dtype=np.float32),
        "flow0_b0_b1": np.zeros(hid_dim, dtype=np.float32),
        "flow0_b0_ctx1_w": rng.normal(0, 0.05, (hid_dim, ctx_dim)).astype(np.float32),
        "flow0_b0_w2": rng.normal(0, 0.05, (hid_dim, hid_dim)).astype(np.float32),
        "flow0_b0_b2": np.zeros(hid_dim, dtype=np.float32),
        "flow0_b0_w3": np.zeros((2 * y_dim, hid_dim), dtype=np.float32),
        "flow0_b0_b3": np.zeros(2 * y_dim, dtype=np.float32),
        "flow0_b0_ctx_out_w": rng.normal(0, 0.05, (2 * y_dim, ctx_dim)).astype(np.float32),
    }
    np.savez_compressed(path, **arrays)
    return [float(w) for w in wl]


def estimate(code="temperature", median=1.0, ci68=(0.5, 1.5), ci95=(0.0, 2.0)):
    return ParameterEstimate(code, median, ci68, ci95)


class Registry(unittest.TestCase):
    def test_stub_is_the_default_and_surrogate_is_registered(self):
        self.assertIn("stub", available_backends())
        self.assertIn("surrogate", available_backends())
        self.assertIsInstance(create_backend(), StubBackend)
        self.assertIsInstance(create_backend("surrogate"), SurrogateBackend)
        with self.assertRaisesRegex(ValueError, "unknown model backend 'nonexistent'"):
            create_backend("nonexistent")

    def test_a_registered_backend_gets_the_model_path(self):
        @register_backend("test-with-path")
        class WithPath(StubBackend):
            def __init__(self, model_path=None):
                super().__init__()
                self.model_path = model_path
        self.assertEqual(create_backend("test-with-path", "/models/x.onnx").model_path, "/models/x.onnx")
        self.assertIsNone(create_backend("test-with-path").model_path)
        with self.assertRaisesRegex(ValueError, "does not take MODEL_PATH"):
            create_backend("stub", "/models/x.onnx")

    def test_info_and_loading(self):
        b = StubBackend()
        self.assertFalse(b.loaded)
        b.load()
        self.assertTrue(b.loaded)
        info = b.info()
        self.assertEqual((info.name, info.software_version, info.stub), ("stub", "stub-0.1.0", True))
        self.assertIn("log_h2o", info.parameters)


class Stub(unittest.TestCase):
    def test_unknown_code_gets_the_generic_placeholder_and_empty_spectrum_is_an_error(self):
        p = StubBackend().predict([SpectrumPoint(1.0, 0.01, 4e-5)], ["unknown_code"]).parameters[0]
        self.assertTrue(-0.5 <= p.median <= 0.5)
        with self.assertRaises(ValueError):
            StubBackend().predict([], ["temperature"])

    def test_noisy_spectrum_is_flagged_with_wider_intervals(self):
        quiet = StubBackend().predict([SpectrumPoint(1.0, 0.01, 4e-5)], ["temperature"])
        noisy = StubBackend().predict([SpectrumPoint(1.0, 0.01, 1e-3)], ["temperature"])
        self.assertLessEqual(quiet.ood_score, quiet.ood_threshold)
        self.assertGreater(noisy.ood_score, noisy.ood_threshold)
        width = lambda p: p.parameters[0].ci68[1] - p.parameters[0].ci68[0]  # noqa: E731
        self.assertAlmostEqual(width(noisy) / width(quiet), StubBackend.WIDEN_OOD, places=2)


class OutputRules(unittest.TestCase):
    def test_valid_prediction_passes(self):
        check_prediction(Prediction([estimate()], 0.5, 3.0), ["temperature"])

    def test_each_broken_rule_is_a_model_output_error(self):
        broken = [
            (Prediction([estimate(code="log_h2o")], 0.5, 3.0), "answered for"),
            (Prediction([], 0.5, 3.0), "answered for"),
            (Prediction([estimate()], float("nan"), 3.0), "OOD"),
            (Prediction([estimate()], -1.0, 3.0), "OOD"),
            (Prediction([estimate(median=float("inf"))], 0.5, 3.0), "finite"),
            (Prediction([estimate(median=5.0)], 0.5, 3.0), "ordered"),
            (Prediction([estimate(ci95=(0.6, 2.0))], 0.5, 3.0), "ordered"),
            (Prediction([estimate(median=True)], 0.5, 3.0), "finite"),
        ]
        for prediction, message in broken:
            with self.assertRaisesRegex(ModelOutputError, message):
                check_prediction(prediction, ["temperature"])

    def test_run_backend_returns_the_contract_shape(self):
        answer = run_backend(StubBackend(), {"parameters": ["temperature"], "spectrum": SPECTRUM})
        self.assertEqual(set(answer), {"parameters", "oodScore", "oodThreshold", "softwareVersion"})
        self.assertEqual(set(answer["parameters"][0]), {"code", "median", "ci68", "ci95"})


class Service(unittest.TestCase):
    def setUp(self):
        from service import InferenceService, ModelNotReady
        self.InferenceService, self.ModelNotReady = InferenceService, ModelNotReady

    def test_refuses_before_the_model_is_loaded(self):
        svc = self.InferenceService(StubBackend())
        self.assertFalse(svc.ready)
        with self.assertRaises(self.ModelNotReady):
            svc.infer({"parameters": ["temperature"], "spectrum": SPECTRUM})
        svc.load()
        self.assertTrue(svc.ready)
        self.assertEqual(svc.info().name, "stub")

    def test_counts_errors_and_reraises(self):
        from service import MODEL_RUNS
        svc = self.InferenceService(StubBackend())
        svc.load()
        before = MODEL_RUNS.labels("worker", "error")._value.get()
        with self.assertRaises(ValueError):
            svc.infer({"parameters": ["temperature"], "spectrum": []})
        self.assertEqual(MODEL_RUNS.labels("worker", "error")._value.get(), before + 1)

    def test_logs_every_model_run_with_input_fingerprint_and_output(self):
        svc = self.InferenceService(StubBackend())
        svc.load()
        body = {"parameters": ["temperature"], "spectrum": SPECTRUM}
        with self.assertLogs("exo", level="INFO") as logs:
            answer = svc.infer(body, entry="http")
        record = [r for r in logs.records if r.getMessage() == "model run"][-1]
        f = record.exo_fields
        self.assertEqual(f["inputSha256"], svc.input_sha256(body))
        self.assertEqual(len(f["inputSha256"]), 64)
        self.assertEqual((f["entry"], f["points"], f["parameters"]), ("http", len(SPECTRUM), ["temperature"]))
        self.assertEqual(f["softwareVersion"], svc.info().software_version)
        self.assertEqual(f["medians"], {p["code"]: p["median"] for p in answer["parameters"]})
        self.assertEqual(f["oodScore"], answer["oodScore"])
        self.assertIsInstance(f["inDistribution"], bool)
        self.assertGreaterEqual(f["durationMs"], 0)
        with self.assertLogs("exo", level="WARNING") as logs:
            with self.assertRaises(ValueError):
                svc.infer({"parameters": ["temperature"], "spectrum": []})
        self.assertIn("reason", [r for r in logs.records if r.getMessage() == "model run failed"][-1].exo_fields)

    def test_one_model_run_at_a_time(self):
        class Slow(StubBackend):
            active = 0
            peak = 0

            def predict(self, spectrum, parameters):
                Slow.active += 1
                Slow.peak = max(Slow.peak, Slow.active)
                time.sleep(0.02)
                Slow.active -= 1
                return super().predict(spectrum, parameters)
        svc = self.InferenceService(Slow())
        svc.load()
        threads = [threading.Thread(target=svc.infer, args=({"parameters": ["temperature"], "spectrum": SPECTRUM},)) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(Slow.peak, 1)


class Abstract(unittest.TestCase):
    def test_backend_without_predict_cannot_be_created(self):
        class Incomplete(ModelBackend):
            def supported_parameters(self):
                return []
        with self.assertRaises(TypeError):
            Incomplete()


class Surrogate(unittest.TestCase):
    def test_loads_bundle_aligns_wavelength_order_and_flags_ood(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle_path = os.path.join(tmp, "test_surrogate.npz")
            wl_desc = _make_mini_bundle(bundle_path)
            b = create_backend("surrogate", bundle_path)
            self.assertFalse(b.loaded)
            b.load()
            self.assertTrue(b.loaded)
            self.assertEqual((b.info().name, b.info().stub, b.info().software_version),
                             ("surrogate", False, "surrogate-test-0.1.0"))
            self.assertEqual(b.supported_parameters(), list(SURROGATE_PARAMETERS))

            pts_desc = [SpectrumPoint(w, 0.012 + 1e-4 * (i % 3), 5e-5) for i, w in enumerate(wl_desc)]
            pts_asc = list(reversed(pts_desc))
            ans_desc = run_backend(b, {"parameters": list(SURROGATE_PARAMETERS),
                                       "spectrum": [p.__dict__ for p in pts_desc]})
            ans_asc = run_backend(b, {"parameters": list(SURROGATE_PARAMETERS),
                                      "spectrum": [p.__dict__ for p in pts_asc]})
            self.assertEqual(ans_desc, ans_asc, "ascending and descending bin orders must produce identical results")
            self.assertLessEqual(ans_desc["oodScore"], ans_desc["oodThreshold"])

            # Huge depth outside training range triggers OOD flag (oodScore > oodThreshold)
            pts_ood = [SpectrumPoint(w, 0.5, 5e-5) for w in wl_desc]
            pred_ood = b.predict(pts_ood, ["temperature", "log_h2o"])
            self.assertGreater(pred_ood.ood_score, pred_ood.ood_threshold)

            # Invalid inputs raise ValueError / FileNotFoundError
            with self.assertRaises(FileNotFoundError):
                SurrogateBackend(os.path.join(tmp, "missing.npz")).load()
            with self.assertRaisesRegex(ValueError, "52 wavelength bins"):
                b.predict(pts_desc[:10], ["temperature"])
            with self.assertRaisesRegex(ValueError, "do not match"):
                b.predict([SpectrumPoint(w + 0.2, 0.012, 5e-5) for w in wl_desc], ["temperature"])
            with self.assertRaisesRegex(ValueError, "unsupported parameter"):
                b.predict(pts_desc, ["unknown_gas"])
            with self.assertRaisesRegex(ValueError, "at least one parameter"):
                b.predict(pts_desc, [])

class SurrogateIntegrityPin(unittest.TestCase):
    """MODEL_SHA256: the service refuses to load a bundle that is not the pinned one (substitution of the model file)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.path = os.path.join(self._tmp.name, "bundle.npz")
        _make_mini_bundle(self.path)
        with open(self.path, "rb") as fh:
            self.raw = fh.read()
        self.sha = hashlib.sha256(self.raw).hexdigest()

    def test_matching_pin_loads_and_reports_the_hash(self):
        b = SurrogateBackend(self.path, expected_sha256=self.sha)
        b.load()
        self.assertTrue(b.loaded)
        self.assertEqual(b.artifact_sha256, self.sha)

    def test_without_a_pin_the_hash_is_still_reported(self):
        b = SurrogateBackend(self.path)
        b.load()
        self.assertIsNone(b.expected_sha256)
        self.assertEqual(b.artifact_sha256, self.sha)

    def test_wrong_pin_refuses_to_load(self):
        b = SurrogateBackend(self.path, expected_sha256="0" * 64)
        with self.assertRaises(ModelIntegrityError):
            b.load()
        self.assertFalse(b.loaded)

    def test_a_bit_flip_at_sampled_positions_is_refused(self):
        # a sample of positions over the whole file, including the first and the last byte
        step = max(1, len(self.raw) // 40)
        for pos in list(range(0, len(self.raw), step)) + [len(self.raw) - 1]:
            data = bytearray(self.raw)
            data[pos] ^= 0x01
            with open(self.path, "wb") as fh:
                fh.write(bytes(data))
            with self.assertRaises(ModelIntegrityError, msg=f"byte {pos}"):
                SurrogateBackend(self.path, expected_sha256=self.sha).load()

    def test_truncated_and_appended_files_are_refused(self):
        for data in (self.raw[:-1], self.raw + b"\x00"):
            with open(self.path, "wb") as fh:
                fh.write(data)
            with self.assertRaises(ModelIntegrityError):
                SurrogateBackend(self.path, expected_sha256=self.sha).load()

    def test_pin_from_the_environment(self):
        with mock.patch.dict(os.environ, {"MODEL_SHA256": self.sha}):
            b = create_backend("surrogate", self.path)
            b.load()
            self.assertEqual(b.expected_sha256, self.sha)
        with mock.patch.dict(os.environ, {"MODEL_SHA256": "f" * 64}):
            with self.assertRaises(ModelIntegrityError):
                create_backend("surrogate", self.path).load()

    def test_malformed_pin_is_a_configuration_error(self):
        for bad in ("abc", "G" * 64, self.sha.upper(), self.sha + "0"):
            with self.assertRaisesRegex(ValueError, "MODEL_SHA256"):
                SurrogateBackend(self.path, expected_sha256=bad)
        with mock.patch.dict(os.environ, {"MODEL_SHA256": "not a hash"}):
            with self.assertRaisesRegex(ValueError, "MODEL_SHA256"):
                SurrogateBackend(self.path)

    def test_the_bundle_in_the_repository_matches_the_release_pin(self):
        repo_bundle = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "surrogate-abc-v1.npz")
        if not os.path.isfile(repo_bundle):
            self.skipTest("trained bundle not present")
        b = SurrogateBackend(repo_bundle, expected_sha256=REPO_BUNDLE_SHA256)
        b.load()
        self.assertEqual(b.artifact_sha256, REPO_BUNDLE_SHA256)


if __name__ == "__main__":
    unittest.main()
