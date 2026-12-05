"""Unit tests of the model stub and the worker's messages (standard library only): python -m unittest"""
import unittest
import uuid

from messages import answers_for, attempt_of, failed_answer, validate_request
from messages import stub_run as infer
from model_backend import StubBackend

OOD_THRESHOLD = StubBackend.OOD_THRESHOLD

SPECTRUM = [{"wavelength_um": w, "depth": 0.0145, "depth_err": 4e-5} for w in (1.0, 1.9, 2.8)]
REQUEST = {"jobId": str(uuid.uuid4()), "modelVersionId": str(uuid.uuid4()), "parameters": ["temperature", "log_h2o"], "spectrum": SPECTRUM}


class ModelStub(unittest.TestCase):
    def test_same_spectrum_gives_the_same_answer(self):
        self.assertEqual(infer({"parameters": ["temperature"], "spectrum": SPECTRUM}),
                         infer({"parameters": ["temperature"], "spectrum": SPECTRUM}))

    def test_intervals_are_nested_around_the_median(self):
        for p in infer({"parameters": ["temperature", "log_h2o"], "spectrum": SPECTRUM})["parameters"]:
            self.assertLessEqual(p["ci95"][0], p["ci68"][0])
            self.assertLessEqual(p["ci68"][0], p["median"])
            self.assertLessEqual(p["median"], p["ci68"][1])
            self.assertLessEqual(p["ci68"][1], p["ci95"][1])

    def test_noisy_spectrum_is_flagged_and_gets_wider_intervals(self):
        normal = infer({"parameters": ["temperature"], "spectrum": SPECTRUM})
        noisy = infer({"parameters": ["temperature"], "spectrum": [dict(p, depth_err=1e-3) for p in SPECTRUM]})
        self.assertLessEqual(normal["oodScore"], OOD_THRESHOLD)
        self.assertGreater(noisy["oodScore"], OOD_THRESHOLD)
        width = lambda r: r["parameters"][0]["ci68"][1] - r["parameters"][0]["ci68"][0]  # noqa: E731
        self.assertGreater(width(noisy), width(normal))

    def test_answers_are_marked_as_stub(self):
        self.assertTrue(infer({"parameters": ["temperature"], "spectrum": SPECTRUM})["softwareVersion"].startswith("stub-"))


class Contract(unittest.TestCase):
    def test_valid_request_passes(self):
        self.assertIsNone(validate_request(REQUEST))

    def test_invalid_requests_are_named(self):
        cases = {
            "jobId is not a UUID": dict(REQUEST, jobId="x"),
            "modelVersionId is not a UUID": dict(REQUEST, modelVersionId=123),
            "parameters must be a list of 1 to 50 codes": dict(REQUEST, parameters=[]),
            "spectrum must be a list of 1 to 10000 points": dict(REQUEST, spectrum=[]),
            "a spectrum value is not a finite number": dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth="0.01")]),
            "a spectrum point is out of range": dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth=2)]),
            "unknown fields ['extra']": dict(REQUEST, extra=1),
        }
        for reason, body in cases.items():
            self.assertEqual(validate_request(body), reason)

    def test_values_json_schema_rejects_are_rejected(self):
        bad = {
            "boolean": dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth=True)]),
            "NaN": dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth_err=float("nan"))]),
            "Infinity": dict(REQUEST, spectrum=[dict(SPECTRUM[0], wavelength_um=float("inf"))]),
            "UUID without hyphens": dict(REQUEST, jobId=uuid.uuid4().hex),
            "parameter code with capitals": dict(REQUEST, parameters=["Temperature"]),
            "51 parameters": dict(REQUEST, parameters=[f"p{i}" for i in range(51)]),
            "missing field": {k: v for k, v in REQUEST.items() if k != "spectrum"},
            "code with a trailing newline": dict(REQUEST, parameters=["temperature\n"]),
            "UUID with a trailing newline": dict(REQUEST, jobId=str(uuid.uuid4()) + "\n"),
            "integer too large for a float": dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth_err=10 ** 400)]),
        }
        for name, body in bad.items():
            self.assertIsNotNone(validate_request(body), name)

    def test_answers_started_then_completed_with_the_job_id(self):
        answers = answers_for(REQUEST, "m-1", "2026-11-30T00:00:00.000Z")
        self.assertEqual([a[0] for a in answers], ["InferenceStarted", "InferenceCompleted"])
        self.assertTrue(all(a[1]["jobId"] == REQUEST["jobId"] for a in answers))

    def test_answer_ids_are_the_same_for_a_repeated_command(self):
        first = [a[2] for a in answers_for(REQUEST, "m-1", "2026-11-30T00:00:00.000Z")]
        again = [a[2] for a in answers_for(REQUEST, "m-1", "2026-11-30T00:00:01.000Z")]
        other = [a[2] for a in answers_for(REQUEST, "m-2", "2026-11-30T00:00:00.000Z")]
        self.assertEqual(first, again)
        self.assertNotEqual(first, other)
        self.assertEqual(failed_answer(REQUEST["jobId"], "x", "m-1")[2], failed_answer(REQUEST["jobId"], "y", "m-1")[2])

    def test_attempt_counts_returns_from_the_retry_queue_only(self):
        self.assertEqual(attempt_of({}), 1)
        self.assertEqual(attempt_of({"x-death": [{"queue": "inference.requests", "reason": "rejected", "count": 2}]}), 3)
        self.assertEqual(attempt_of({"x-death": [{"queue": "inference.requests.retry", "reason": "expired", "count": 2}]}), 1)


if __name__ == "__main__":
    unittest.main()
