"""Tests of the HTTP API (FastAPI TestClient, no network): python -m unittest (needs requirements-dev.txt)."""
import json
import unittest

try:
    from fastapi.testclient import TestClient

    from api import MAX_BODY_BYTES, create_app
    from model_backend import ModelBackend, ParameterEstimate, Prediction, StubBackend
    from service import InferenceService
except ImportError as e:  # fastapi or httpx not installed
    TestClient = None
    MISSING = str(e)

SPECTRUM = [{"wavelength_um": w, "depth": 0.0145, "depth_err": 4e-5} for w in (1.0, 1.9, 2.8)]
REQUEST = {"parameters": ["temperature", "log_h2o"], "spectrum": SPECTRUM}


if TestClient is not None:
    class BrokenBackend(ModelBackend):
        name, software_version = "broken", "test-0"

        def supported_parameters(self):
            return ["temperature"]

        def predict(self, spectrum, parameters):  # a median outside its own interval breaks the output rules
            return Prediction([ParameterEstimate(c, 5.0, (0.0, 1.0), (-1.0, 2.0)) for c in parameters], 0.1, 3.0)

    class SlowLoadingBackend(StubBackend):
        def load(self):
            pass  # never marks itself loaded


@unittest.skipIf(TestClient is None, "fastapi/httpx not installed")
class Api(unittest.TestCase):
    def client(self, backend=None, connected=True, events=None):
        events = events if events is not None else []
        app = create_app(InferenceService(backend or StubBackend()), broker_connected=lambda: connected,
                         on_startup=lambda: events.append("start"), on_shutdown=lambda: events.append("stop"))
        return TestClient(app)

    def test_lifespan_loads_the_model_then_starts_and_stops_the_worker(self):
        events = []
        with self.client(events=events) as c:
            self.assertEqual(c.get("/health/live").json(), {"status": "ok", "model": None, "messageBroker": None})
            self.assertEqual(events, ["start"])
        self.assertEqual(events, ["start", "stop"])

    def test_ready_needs_the_model_and_the_broker(self):
        with self.client() as c:
            r = c.get("/health/ready")
            self.assertEqual((r.status_code, r.json()["status"]), (200, "ok"))
        with self.client(connected=False) as c:
            r = c.get("/health/ready")
            self.assertEqual((r.status_code, r.json()["messageBroker"]), (503, "down"))
        with self.client(backend=SlowLoadingBackend()) as c:
            r = c.get("/health/ready")
            self.assertEqual((r.status_code, r.json()["model"]), (503, "loading"))

    def test_infer_returns_the_contract_shape_and_echoes_the_correlation_id(self):
        with self.client() as c:
            r = c.post("/infer", json=REQUEST, headers={"x-correlation-id": "cid-123"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["x-correlation-id"], "cid-123")
        body = r.json()
        self.assertEqual([p["code"] for p in body["parameters"]], ["temperature", "log_h2o"])
        self.assertTrue(body["softwareVersion"].startswith("stub-"))
        self.assertEqual(set(body), {"parameters", "oodScore", "oodThreshold", "softwareVersion"})

    def test_http_and_worker_paths_give_the_same_answer(self):
        from messages import stub_run
        with self.client() as c:
            self.assertEqual(c.post("/infer", json=REQUEST).json(), stub_run(json.loads(json.dumps(REQUEST))))

    def test_a_correlation_id_is_created_when_missing(self):
        with self.client() as c:
            self.assertRegex(c.get("/health/live").headers["x-correlation-id"], r"^[0-9a-f-]{36}$")

    def test_invalid_requests_get_400_with_the_common_error_body(self):
        cases = [
            dict(REQUEST, spectrum=[]),
            dict(REQUEST, parameters=["Temperature!"]),
            dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth=2)]),
            dict(REQUEST, spectrum=[dict(SPECTRUM[0], extra=1)]),
            dict(REQUEST, unknown=True),
        ]
        with self.client() as c:
            for case in cases:
                r = c.post("/infer", json=case, headers={"x-correlation-id": "cid-400"})
                self.assertEqual(r.status_code, 400, case)
                self.assertEqual(set(r.json()), {"statusCode", "error", "message", "correlationId"})
                self.assertEqual((r.json()["error"], r.json()["correlationId"]), ("BAD_REQUEST", "cid-400"))
            r = c.post("/infer", content=b"{not json", headers={"content-type": "application/json"})
            self.assertEqual(r.status_code, 400)

    def test_nan_in_the_body_is_rejected(self):
        with self.client() as c:
            raw = json.dumps(dict(REQUEST, spectrum=[dict(SPECTRUM[0], depth=float("nan"))]))
            r = c.post("/infer", content=raw, headers={"content-type": "application/json"})
        self.assertEqual(r.status_code, 400)

    def test_body_over_1_mb_gets_413(self):
        with self.client() as c:
            r = c.post("/infer", content=b"x" * (MAX_BODY_BYTES + 1), headers={"content-type": "application/json"})
        self.assertEqual((r.status_code, r.json()["error"]), (413, "PAYLOAD_TOO_LARGE"))

    def test_a_bad_model_answer_is_a_500_without_details(self):
        with self.client(backend=BrokenBackend()) as c:
            r = c.post("/infer", json=dict(REQUEST, parameters=["temperature"]))
        self.assertEqual((r.status_code, r.json()["message"]), (500, "The model could not process this spectrum."))

    def test_input_the_model_rejects_is_a_400_with_the_reason(self):
        class GridBackend(BrokenBackend):
            def predict(self, spectrum, parameters):
                raise ValueError("the model needs 52 wavelength bins, the spectrum has 3")
        with self.client(backend=GridBackend()) as c:
            r = c.post("/infer", json=dict(REQUEST, parameters=["temperature"]))
        self.assertEqual((r.status_code, r.json()["message"]), (400, "the model needs 52 wavelength bins, the spectrum has 3"))

    def test_model_loading_gives_503(self):
        with self.client(backend=SlowLoadingBackend()) as c:
            self.assertEqual(c.post("/infer", json=REQUEST).status_code, 503)

    def test_unknown_path_is_404_in_the_common_format(self):
        with self.client() as c:
            r = c.get("/nope")
        self.assertEqual((r.status_code, r.json()["message"]), (404, "Not found"))

    def test_model_endpoint_says_it_is_the_stub(self):
        with self.client() as c:
            self.assertEqual(c.get("/model").json()["stub"], True)

    def test_surrogate_backend_serves_real_predictions_over_http(self):
        import os
        from model_backend import create_backend
        from surrogate_backend import DEFAULT_BUNDLE_PATH, PARAMETERS

        if not os.path.isfile(DEFAULT_BUNDLE_PATH):
            self.skipTest("trained surrogate bundle not present")
        backend = create_backend("surrogate")
        with self.client(backend=backend) as c:
            m = c.get("/model").json()
            self.assertEqual((m["name"], m["stub"], m["parameters"]), ("surrogate", False, list(PARAMETERS)))
            self.assertTrue(m["softwareVersion"].startswith("surrogate-"))
            pts = [{"wavelength_um": float(w), "depth": 0.0145, "depth_err": 4e-5} for w in backend._grid_wl]
            r = c.post("/infer", json={"parameters": list(PARAMETERS), "spectrum": pts})
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertEqual([p["code"] for p in body["parameters"]], list(PARAMETERS))
            self.assertEqual(body["softwareVersion"], m["softwareVersion"])

    def test_metrics_and_openapi(self):
        with self.client() as c:
            c.post("/infer", json=REQUEST)
            text = c.get("/metrics").text
            spec = c.get("/openapi.json").json()
        self.assertIn('exo_http_request_duration_seconds_count{method="POST",route="/infer",status="200"}', text)
        self.assertIn('exo_model_runs_total{entry="http",outcome="ok"}', text)
        self.assertEqual(sorted(spec["paths"]), ["/health/live", "/health/ready", "/infer", "/model"])
        self.assertIsNone(c.app.docs_url)

    def test_an_unexpected_error_is_a_500_in_the_common_format(self):
        svc = InferenceService(StubBackend())
        with TestClient(create_app(svc), raise_server_exceptions=False) as c:
            svc.info = lambda: (_ for _ in ()).throw(RuntimeError("boom"))  # type: ignore[method-assign]
            r = c.get("/model", headers={"x-correlation-id": "cid-500"})
        self.assertEqual((r.status_code, r.json()["message"]), (500, "Internal server error"))
        self.assertEqual(r.headers["x-correlation-id"], "cid-500", "a 500 keeps the correlation ID")

    def test_a_body_without_content_length_is_refused_before_it_is_read(self):
        def chunks():
            yield b'{"parameters": ["temperature"], '
            yield b'"spectrum": []}'
        with self.client() as c:
            r = c.post("/infer", content=chunks(), headers={"content-type": "application/json"})
        self.assertEqual((r.status_code, r.json()["error"]), (411, "LENGTH_REQUIRED"))


if __name__ == "__main__":
    unittest.main()
