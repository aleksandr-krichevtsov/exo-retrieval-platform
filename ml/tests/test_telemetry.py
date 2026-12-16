"""Tests for opt-in real-time ML training epoch telemetry (Criterion 9)."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

import numpy as np
import torch

from exo_ml.features import FeatureScaler
from exo_ml.models import GaussianMLPModel
from exo_ml.telemetry import build_epoch_payload, make_analytics_epoch_callback


class TelemetryTests(unittest.TestCase):
    def test_disabled_when_unconfigured(self) -> None:
        self.assertIsNone(make_analytics_epoch_callback("run-1", "M2", endpoint_url="", internal_token=""))
        self.assertIsNone(make_analytics_epoch_callback("run-1", "M2", endpoint_url="http://127.0.0.1:9999", internal_token=""))

    def test_build_epoch_payload_matches_contract(self) -> None:
        payload = build_epoch_payload(
            "run-abc",
            "M3-flow0",
            {
                "epoch": 3,
                "totalEpochs": 10,
                "trainNll": -1.25,
                "valNll": -1.10,
                "bestValNll": -1.12,
                "epochDurationMs": 84.5,
            },
        )
        self.assertEqual(payload["runId"], "run-abc")
        self.assertEqual(payload["modelId"], "M3-flow0")
        self.assertEqual(payload["epoch"], 3)
        self.assertEqual(payload["totalEpochs"], 10)
        self.assertAlmostEqual(float(payload["valNll"]), -1.10)
        self.assertTrue(str(payload["reportedAt"]).endswith("Z"))

    def test_real_training_loop_streams_epochs_and_fails_open(self) -> None:
        received = []
        tokens = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                tokens.append(self.headers.get("x-internal-token"))
                received.append(json.loads(self.rfile.read(length).decode("utf-8")))
                self.send_response(202)
                self.end_headers()

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

        server = HTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            rng = np.random.default_rng(7)
            x_tr = rng.uniform(0.01, 0.02, size=(32, 52)).astype(np.float32)
            n_tr = np.full_like(x_tr, 1e-4)
            y_tr = rng.normal(size=(32, 6)).astype(np.float32)
            x_va = rng.uniform(0.01, 0.02, size=(12, 52)).astype(np.float32)
            n_va = np.full_like(x_va, 1e-4)
            y_va = rng.normal(size=(12, 6)).astype(np.float32)
            scaler = FeatureScaler.fit(x_tr, n_tr, y_tr)

            cb = make_analytics_epoch_callback(
                "run-live-1",
                "M2-mlp",
                endpoint_url=f"http://127.0.0.1:{port}/internal/events/training-epoch",
                internal_token="secret-tok",
            )
            self.assertIsNotNone(cb)
            model = GaussianMLPModel(hidden_dim=16, n_layers=1, epochs=3, batch_size=16, patience=5, seed=1)
            model.fit(
                scaler,
                x_tr,
                n_tr,
                y_tr,
                x_va,
                n_va,
                y_va,
                noise_augment=False,
                device=torch.device("cpu"),
                epoch_callback=cb,
            )
        finally:
            server.shutdown()
            server.server_close()

        self.assertEqual(len(received), 3)
        self.assertEqual([e["epoch"] for e in received], [1, 2, 3])
        self.assertEqual(tokens, ["secret-tok", "secret-tok", "secret-tok"])

        # Closed port must fail open without raising.
        closed_cb = make_analytics_epoch_callback(
            "run-offline",
            "M2-mlp",
            endpoint_url="http://127.0.0.1:1/internal/events/training-epoch",
            internal_token="secret-tok",
            timeout_seconds=0.1,
        )
        assert closed_cb is not None
        closed_cb({"epoch": 1, "totalEpochs": 2, "trainNll": 0.5, "valNll": 0.6, "bestValNll": 0.6, "epochDurationMs": 1.0})
        # Non-finite NaN/Inf loss must be skipped safely without raising or sending invalid JSON.
        closed_cb({"epoch": 2, "totalEpochs": 2, "trainNll": float("nan"), "valNll": 0.6, "bestValNll": 0.6, "epochDurationMs": 1.0})


if __name__ == "__main__":
    unittest.main()
