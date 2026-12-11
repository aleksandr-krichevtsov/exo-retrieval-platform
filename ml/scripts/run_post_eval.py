"""Runs the post-evaluation stages (single-core latency/quantisation benchmark, 300-spectrum SHAP attribution,
figure generation, DB seed generation, and model-code sync check) from the saved `deployed_torch.pt` and
`surrogate-abc-v1.npz` artifacts without modifying `hpo_results.json`, `validation_and_selection.json`, or
`heldout_evaluation.json`."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time

import numpy as np
import torch

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "ml"))

from exo_ml.explain import compute_shap_wavelength_attributions  # noqa: E402
from exo_ml.flows import ConditionalMAF  # noqa: E402
from exo_ml.models import ConditionalMAFModel, FlowEnsembleModel, pick_device  # noqa: E402
from scripts.run_experiments import load_splits  # noqa: E402


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def main() -> int:
    cfg_path = os.path.join(ROOT, "ml", "configs", "protocol.json")
    data_dir = os.path.abspath(os.path.join(ROOT, "..", "analogs", "abc", "processed", "abc-v1"))
    docs_dir = os.path.join(ROOT, "docs", "ml")
    evidence_dir = os.path.join(docs_dir, "evidence")
    ckpt_path = os.path.join(ROOT, "ml", "runs", "checkpoints", "deployed_torch.pt")
    bundle_path = os.path.join(ROOT, "services", "inference", "models", "surrogate-abc-v1.npz")

    cfg = json.load(open(cfg_path, encoding="utf-8"))

    # 1. Single-core latency & quantisation benchmark
    lat_out = os.path.join(evidence_dir, "latency_optimization.json")
    if not os.path.isfile(lat_out):
        log("Running single-core CPU latency & quantisation benchmark...")
        env_single = dict(os.environ)
        env_single.update({
            "OMP_NUM_THREADS": "1",
            "MKL_NUM_THREADS": "1",
            "OPENBLAS_NUM_THREADS": "1",
            "NUMEXPR_NUM_THREADS": "1",
        })
        subprocess.run(
            [
                sys.executable,
                os.path.join(ROOT, "ml", "scripts", "benchmark_latency.py"),
                "--data-dir", data_dir,
                "--checkpoints", ckpt_path,
                "--bundle", bundle_path,
                "--out", lat_out,
                "--n-latency", str(cfg["latency_benchmark"]["n_heldout_spectra"]),
                "--warmup", str(cfg["latency_benchmark"]["warmup_calls"]),
                "--samples", str(cfg["latency_benchmark"]["posterior_samples"]),
            ],
            env=env_single,
            check=True,
        )
    else:
        log(f"Latency benchmark already exists: {lat_out}")

    # 2. SHAP attribution on 300 held-out spectra on GPU
    shap_out = os.path.join(evidence_dir, "shap_attribution.json")
    if not os.path.isfile(shap_out):
        data = load_splits(data_dir, cfg)
        scaler = data["scaler"]
        tr = data["train"]
        ho = data["heldout"]
        dev = pick_device()

        ckpt = torch.load(ckpt_path, map_location=dev, weights_only=True)
        arch = ckpt["arch"]
        members = []
        for state in ckpt["member_states"]:
            m = ConditionalMAFModel(
                context_dim=int(arch["context_dim"]),
                hidden_dim=int(arch["hidden_dim"]),
                n_blocks=int(arch["n_blocks"]),
            )
            m.scaler = scaler
            m.device = dev
            m.net = ConditionalMAF(
                x_dim=int(arch["x_dim"]),
                y_dim=int(arch["y_dim"]),
                context_dim=int(arch["context_dim"]),
                hidden_dim=int(arch["hidden_dim"]),
                n_blocks=int(arch["n_blocks"]),
                dropout=0.0,
            ).to(dev)
            m.net.load_state_dict(state)
            m.net.eval()
            members.append(m)
        deployed_ensemble = FlowEnsembleModel(members)

        shap_cfg = cfg["shap_explainability"]
        n_shap = int(shap_cfg["n_heldout_spectra"])
        n_bg = int(shap_cfg["n_background_spectra"])
        log(f"Running SHAP PermutationExplainer on {n_shap} held-out spectra (background={n_bg}) on {dev}...")
        t0 = time.perf_counter()
        rng_bg = np.random.default_rng(int(cfg["seeds"]["shap"]))
        bg_idx = rng_bg.choice(len(tr["spectrum_noisy_fixed"]), size=n_bg, replace=False)
        shap_res = compute_shap_wavelength_attributions(
            deployed_ensemble,
            scaler,
            tr["spectrum_noisy_fixed"][bg_idx],
            tr["noise"][bg_idx],
            ho["ns_noisy_spectrum"][:n_shap],
            ho["ns_noise"][:n_shap],
            data["grid_wl"],
            n_posterior_draws=int(shap_cfg["n_posterior_draws"]),
            max_evals=int(shap_cfg["max_evals"]),
            seed=int(cfg["seeds"]["shap"]),
        )
        elapsed = round(time.perf_counter() - t0, 2)
        shap_json = {k: v for k, v in shap_res.items() if k != "raw_shap_values"}
        shap_json["runtime_seconds"] = elapsed
        with open(shap_out, "w", encoding="utf-8") as f:
            json.dump(shap_json, f, indent=2)
        log(f"SHAP attribution complete in {elapsed:.1f} s.")
    else:
        log(f"SHAP attribution already exists: {shap_out}")

    # 3. Figures, DB seed, and model-code sync verification
    log("Generating figures, DB seed, and verifying model-code sync...")
    subprocess.run([sys.executable, os.path.join(ROOT, "ml", "scripts", "make_figures.py"), "--docs-dir", docs_dir], check=True)
    subprocess.run([sys.executable, os.path.join(ROOT, "ml", "scripts", "write_db_seed.py")], check=True)
    subprocess.run([sys.executable, os.path.join(ROOT, "ml", "scripts", "check_model_sync.py")], check=True)
    log("All post-evaluation artifacts generated and verified!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
