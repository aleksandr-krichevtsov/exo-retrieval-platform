"""Unit and integration tests for `flows`, `models`, `export`, `explain`, `tracking` and `cli`."""
from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

import numpy as np
import torch

from exo_ml import PARAMETERS
from exo_ml.cli import main as cli_main
from exo_ml.explain import compute_shap_wavelength_attributions
from exo_ml.export import NumpyMAF, SurrogateBundle
from exo_ml.features import N_BINS, FeatureScaler
from exo_ml.flows import ConditionalMAF
from exo_ml.models import (
    ConditionalMAFModel,
    FlowEnsembleModel,
    GaussianMLPModel,
    PriorMeanModel,
    QuantileGBRModel,
    choose_deployed_model,
)
from exo_ml.ood import OODDetector
from exo_ml.tracking import configure_mlflow, log_history, log_summary_metrics, track_run


class TestFlowsModelsAndEndToEnd(unittest.TestCase):
    def test_flow_invertibility_exact_jacobian_and_numpy_parity(self) -> None:
        torch.manual_seed(42)
        flow = ConditionalMAF(x_dim=16, y_dim=6, context_dim=24, hidden_dim=32, n_blocks=4, dropout=0.0)
        # Perturb output heads away from zero-init so every nonlinear affine transformation is active!
        with torch.no_grad():
            for blk in flow.blocks:
                blk.net3.linear.weight.normal_(0.0, 0.15)
                blk.net3.linear.bias.normal_(0.0, 0.1)
                blk.ctx_out.weight.normal_(0.0, 0.15)
        flow.eval()

        x = torch.randn(5, 16)
        y = torch.randn(5, 6)
        z, log_det = flow.forward_flow(y, x)
        y_rec = flow.inverse_flow(z, x)
        self.assertLess(float((y - y_rec).abs().max()), 1e-5, "inverse_flow must invert forward_flow exactly")

        # Verify analytical log_det against exact autograd Jacobian determinant!
        x0 = x[0:1]
        y0 = y[0].detach().requires_grad_(True)
        jac = torch.autograd.functional.jacobian(lambda yv: flow.forward_flow(yv[None, :], x0)[0][0], y0)
        sign, logabsdet = torch.linalg.slogdet(jac)
        self.assertGreater(float(sign), 0.0)
        self.assertAlmostEqual(float(logabsdet), float(log_det[0]), places=4)

        # Verify PyTorch eager == FoldedConditionalMAF == pure-NumPy NumpyMAF to < 1e-5!
        z_samples = torch.randn(30, 6)
        y_eager = flow.sample_eager(x[0], z_samples).numpy()
        folded = flow.fold_masks()
        y_folded = folded.sample_one(x[0], z_samples).numpy()
        np_flow = NumpyMAF(flow.to_numpy_weights("flow0"), prefix="flow0", int8_weights=False)
        y_numpy = np_flow.sample_one(x[0].numpy(), z_samples.numpy())

        np.testing.assert_allclose(y_eager, y_folded, atol=1e-5)
        np.testing.assert_allclose(y_eager, y_numpy, atol=1e-5)

        # Int8 weight-quantised NumpyMAF stays close to fp32
        np_flow_q = NumpyMAF(flow.to_numpy_weights("flow0"), prefix="flow0", int8_weights=True)
        y_numpy_q = np_flow_q.sample_one(x[0].numpy(), z_samples.numpy())
        self.assertLess(float(np.abs(y_numpy - y_numpy_q).mean()), 0.05)

    def test_selection_rule_tie_breaker_and_coverage_gate(self) -> None:
        cands = [
            {"model_id": "M2", "val_nll": 3.00, "min_cov95": 0.92, "cost_rank": 1},
            {"model_id": "M3", "val_nll": -1.500, "min_cov95": 0.91, "cost_rank": 2},
            {"model_id": "M4", "val_nll": -1.510, "min_cov95": 0.93, "cost_rank": 3},
        ]
        # Difference is 0.01 / 1.51 = 0.66% <= 1% -> cheaper M3 wins!
        sel_tie = choose_deployed_model(cands)
        self.assertEqual(sel_tie["model_id"], "M3")

        cands[2]["val_nll"] = -1.650  # 9.1% better -> M4 wins!
        sel_m4 = choose_deployed_model(cands)
        self.assertEqual(sel_m4["model_id"], "M4")

    def test_mini_pipeline_models_export_mlflow_shap_and_cli(self) -> None:
        rng = np.random.default_rng(99)
        wl = np.linspace(7.25, 0.55, N_BINS)
        wd = np.full(N_BINS, 0.08)
        n_tr, n_va = 96, 32
        y_tr = np.column_stack([
            rng.uniform(600, 1800, n_tr),
            rng.uniform(-8, -3, (n_tr, 5)),
        ])
        y_va = np.column_stack([
            rng.uniform(600, 1800, n_va),
            rng.uniform(-8, -3, (n_va, 5)),
        ])

        def synth_spec(y: np.ndarray) -> np.ndarray:
            base = 0.012 + 1e-6 * (y[:, 0:1] - 1000.0)
            bump = 3e-4 * np.exp(-0.5 * ((wl[None, :] - 2.7) / 0.4) ** 2) * (y[:, 1:2] + 9.0) / 6.0
            return base + bump

        sp_tr, no_tr = synth_spec(y_tr), np.full((n_tr, N_BINS), 4e-5)
        sp_va, no_va = synth_spec(y_va), np.full((n_va, N_BINS), 4e-5)
        scaler = FeatureScaler.fit(sp_tr, no_tr, y_tr)
        ood = OODDetector.fit(scaler, sp_tr, no_tr, sp_va, no_va)
        cpu = torch.device("cpu")

        m0 = PriorMeanModel().fit(y_tr)
        self.assertEqual(m0.predict_quantiles(5).shape, (5, 5, 6))

        m1 = QuantileGBRModel(max_iter=20, min_samples_leaf=5, seed=1).fit(scaler, sp_tr, no_tr, y_tr)
        q1 = m1.predict_quantiles(sp_va[:4], no_va[:4])
        self.assertEqual(q1.shape, (4, 5, 6))
        self.assertTrue(np.all(np.diff(q1, axis=1) >= 0))

        m2 = GaussianMLPModel(hidden_dim=32, n_layers=1, epochs=4, batch_size=32, seed=1).fit(
            scaler, sp_tr, no_tr, y_tr, sp_va, no_va, y_va, device=cpu
        )
        self.assertTrue(np.isfinite(m2.evaluate_nll(sp_va, no_va, y_va)))
        q2, s2 = m2.predict_quantiles_and_samples(sp_va[:3], no_va[:3], n_samples=50)
        self.assertEqual((q2.shape, s2.shape), ((3, 5, 6), (3, 50, 6)))

        m3a = ConditionalMAFModel(context_dim=24, hidden_dim=32, n_blocks=2, epochs=4, batch_size=32, seed=1).fit(
            scaler, sp_tr, no_tr, y_tr, sp_va, no_va, y_va, noise_augment=True, device=cpu
        )
        m3b = ConditionalMAFModel(context_dim=24, hidden_dim=32, n_blocks=2, epochs=3, batch_size=32, seed=2).fit(
            scaler, sp_tr, no_tr, y_tr, sp_va, no_va, y_va, noise_augment=False, device=cpu
        )
        ens = FlowEnsembleModel([m3a, m3b])
        self.assertTrue(np.isfinite(ens.evaluate_nll(sp_va, no_va, y_va)))
        qe, se = ens.predict_quantiles_and_samples(sp_va[:3], no_va[:3], n_samples=60)
        self.assertEqual((qe.shape, se.shape), ((3, 5, 6), (3, 60, 6)))

        # SHAP on 2 spectra
        shap_out = compute_shap_wavelength_attributions(
            ens, scaler, sp_tr[:8], no_tr[:8], sp_va[:2], no_va[:2], wl,
            n_posterior_draws=40, max_evals=110, seed=7,
        )
        self.assertEqual(len(shap_out["wavelength_um_ascending"]), N_BINS)
        self.assertEqual(set(shap_out["top_5_bins"]), set(PARAMETERS))

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            # MLflow tracking smoke test
            uri = configure_mlflow(os.path.join(tmp, "mlruns"), "test-exp")
            self.assertTrue(uri.startswith("sqlite:///"))
            with track_run("unit-run", params={"k": 1}, tags={"t": "v"}) as run_id:
                self.assertIsNotNone(run_id)
                assert m3a.history is not None
                log_history(m3a.history)
                log_summary_metrics("val", {"nll": 1.5, "min_cov95": 0.9, "parameters": {"temperature": {"cov95": 0.92}}})

            bundle_path = os.path.join(tmp, "bundle.npz")
            bundle = ens.export_bundle(ood, wl, wd, {"software_version": "surrogate-test-0.1.0", "model_id": "M4"})
            sha = bundle.save(bundle_path)
            self.assertEqual(len(sha), 64)

            loaded = SurrogateBundle.load(bundle_path)
            # Ascending CSV order vs descending native order must yield IDENTICAL output!
            p_desc = loaded.predict_summary(sp_va[0], no_va[0], wavelength=wl, n_samples=100)
            asc = np.argsort(wl)
            p_asc = loaded.predict_summary(sp_va[0][asc], no_va[0][asc], wavelength=wl[asc], n_samples=100)
            self.assertEqual(p_desc, p_asc)

            with self.assertRaises(ValueError):
                loaded.predict_summary(sp_va[0], no_va[0], wavelength=wl + 0.5)
            with self.assertRaises(ValueError):
                loaded.predict_summary(sp_va[0], no_va[0], requested_parameters=["bad_param"])

            # CLI `info` and `predict` (CSV + JSON + missing file error handling)
            csv_file = os.path.join(tmp, "spec.csv")
            with open(csv_file, "w", encoding="utf-8", newline="\n") as f:
                f.write("wavelength_um,depth,depth_err\n")
                for idx in asc:
                    f.write(f"{wl[idx]:.6f},{sp_va[0, idx]:.8f},{no_va[0, idx]:.8f}\n")
            json_file = os.path.join(tmp, "spec.json")
            with open(json_file, "w", encoding="utf-8") as f:
                json.dump({"spectrum": [{"wavelength_um": float(wl[i]), "depth": float(sp_va[0, i]), "depth_err": float(no_va[0, i])} for i in range(N_BINS)]}, f)

            out_buf, err_buf = io.StringIO(), io.StringIO()
            with redirect_stdout(out_buf), redirect_stderr(err_buf):
                rc_info = cli_main(["info", "--bundle", bundle_path])
                rc_csv = cli_main(["predict", "--bundle", bundle_path, "--input", csv_file, "--samples", "80"])
                rc_json = cli_main(["predict", "--bundle", bundle_path, "--input", json_file, "--samples", "80"])
                rc_err = cli_main(["predict", "--bundle", bundle_path, "--input", os.path.join(tmp, "missing.csv")])
            self.assertEqual((rc_info, rc_csv, rc_json, rc_err), (0, 0, 0, 2))
            self.assertIn("prediction completed", err_buf.getvalue())
            self.assertIn("cli execution failed", err_buf.getvalue())


if __name__ == "__main__":
    unittest.main()
