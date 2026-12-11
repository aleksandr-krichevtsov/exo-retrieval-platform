"""Unit tests for the standalone FastAPI interactive demo app (`ml/scripts/demo_app.py`)."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest

import numpy as np
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml.export import SurrogateBundle
from exo_ml.features import N_BINS, FeatureScaler
from exo_ml.flows import ConditionalMAF
from exo_ml.models import ConditionalMAFModel, FlowEnsembleModel
from exo_ml.ood import OODDetector
from scripts.demo_app import CsvPredictRequest, create_demo_app


class TestDemoApp(unittest.TestCase):
    def test_demo_routes_predict_and_serve_evaluation(self) -> None:
        rng = np.random.default_rng(5)
        wl = np.linspace(7.25, 0.55, N_BINS)
        wd = np.full(N_BINS, 0.05)
        sp = np.full((32, N_BINS), 0.012) + 1e-4 * rng.normal(size=(32, N_BINS))
        no = np.full((32, N_BINS), 5e-5)
        y = np.column_stack([rng.uniform(800, 1500, 32), rng.uniform(-7, -4, (32, 5))])
        scaler = FeatureScaler.fit(sp, no, y)
        ood = OODDetector.fit(scaler, sp[:20], no[:20], sp[20:], no[20:])

        m = ConditionalMAFModel(context_dim=16, hidden_dim=16, n_blocks=1)
        m.scaler = scaler
        m.net = ConditionalMAF(x_dim=106, y_dim=6, context_dim=16, hidden_dim=16, n_blocks=1)
        ens = FlowEnsembleModel([m])

        with tempfile.TemporaryDirectory() as tmp:
            bundle_path = os.path.join(tmp, "bundle.npz")
            bundle: SurrogateBundle = ens.export_bundle(ood, wl, wd, {"software_version": "surrogate-demo-0.1.0"})
            bundle.save(bundle_path)
            ev_dir = os.path.join(tmp, "evidence")
            fig_dir = os.path.join(tmp, "figures")
            os.makedirs(ev_dir)
            os.makedirs(fig_dir)
            with open(os.path.join(ev_dir, "heldout_evaluation.json"), "w", encoding="utf-8") as f:
                json.dump({"deployed_model_id": "M4"}, f)
            with open(os.path.join(fig_dir, "fig1.png"), "wb") as f:
                f.write(b"\x89PNG\r\n\x1a\n")

            app = create_demo_app(bundle_path, tmp)
            routes = {getattr(r, "path", ""): getattr(r, "endpoint", None) for r in app.routes}
            html_resp = routes["/"]()
            self.assertIn("Neural Surrogate Interactive Demo", html_resp.body.decode("utf-8"))

            sample = routes["/api/sample"]()
            self.assertIn("wavelength_um,depth,depth_err", sample["csv_text"])

            ev = routes["/api/evaluation"]()
            self.assertEqual(ev["software_version"], "surrogate-demo-0.1.0")
            self.assertEqual(ev["figures"], ["fig1.png"])

            pred = routes["/api/predict-csv"](CsvPredictRequest(csv_text=sample["csv_text"], n_samples=100))
            self.assertEqual(len(pred["parameters"]), 6)

            with self.assertRaises(HTTPException):
                routes["/api/predict-csv"](CsvPredictRequest(csv_text="bad,header\n1,2\n", n_samples=100))
            with self.assertRaises(HTTPException):
                routes["/figures/{name}"]("missing.png")


if __name__ == "__main__":
    unittest.main()
