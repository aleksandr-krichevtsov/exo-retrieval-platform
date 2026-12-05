"""Tests of the model layer and the business layer: python -m unittest."""
import threading
import time
import unittest

from model_backend import (ModelBackend, ModelOutputError, ParameterEstimate, Prediction, SpectrumPoint, StubBackend,
                           available_backends, check_prediction, create_backend, register_backend, run_backend)

SPECTRUM = [{"wavelength_um": w, "depth": 0.0145, "depth_err": 4e-5} for w in (1.0, 1.9, 2.8)]


def estimate(code="temperature", median=1.0, ci68=(0.5, 1.5), ci95=(0.0, 2.0)):
    return ParameterEstimate(code, median, ci68, ci95)


class Registry(unittest.TestCase):
    def test_stub_is_the_default_and_unknown_names_are_refused(self):
        self.assertIn("stub", available_backends())
        self.assertIsInstance(create_backend(), StubBackend)
        with self.assertRaisesRegex(ValueError, "unknown model backend 'surrogate'"):
            create_backend("surrogate")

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


if __name__ == "__main__":
    unittest.main()
