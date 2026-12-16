"""End-to-end experiment runner implementing `S3-protocol fixed-2026-12-05.md`.

Stages (cached under `--work-dir` so plotting or packaging can re-read results without re-training):
  1. hpo                Optuna TPE hyperparameter search for M2 (Gaussian MLP) and M3 (Conditional MAF) on val NLL
  2. train_and_select   Train M0, M1, 5 seeds of M2, 5 seeds of M3, M4 ensemble, plus D5a clean & §3 aux ablations;
                        select the deployed model on validation (section 4 fixed rule) and export `.npz` bundle
  3. evaluate_heldout   Evaluate held-out split ONCE (clean vs NS baseline + noisy seed 3 vs nominal 68/95 %),
                        bootstrap CIs, Wilcoxon-Holm test, independent `level1_only` set (D1), and OOD benchmark B1/B2
  4. shap               SHAP 52-bin wavelength attribution on 300 held-out spectra against molecular absorption bands

All runs are tracked in MLflow (`<work-dir>/mlruns/mlflow.db`) and every table number is written to JSON under
`docs/ml/evidence/`.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import time
from typing import Dict, List

import numpy as np
import optuna
import torch

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml import PARAMETERS  # noqa: E402
from exo_ml.abc_data import sha256_file  # noqa: E402
from exo_ml.explain import compute_shap_wavelength_attributions  # noqa: E402
from exo_ml.features import FeatureScaler, add_noise_realisation  # noqa: E402
from exo_ml.metrics import (  # noqa: E402
    bootstrap_ci,
    paired_wilcoxon_holm,
    per_spectrum_k2a,
    pit_histogram,
    pit_values,
    summarize_predictions,
)
from exo_ml.models import (  # noqa: E402
    ConditionalMAFModel,
    FlowEnsembleModel,
    GaussianMLPModel,
    PriorMeanModel,
    QuantileGBRModel,
    choose_deployed_model,
    pick_device,
)
from exo_ml.ood import OODDetector, build_ood_benchmarks  # noqa: E402
from exo_ml.telemetry import make_analytics_epoch_callback  # noqa: E402
from exo_ml.tracking import configure_mlflow, log_history, log_summary_metrics, track_run  # noqa: E402


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def verify_prepared_data(data_dir: str) -> Dict[str, object]:
    manifest_path = os.path.join(data_dir, "manifest.json")
    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)
    for item in manifest["outputs"]:
        p = os.path.join(data_dir, item["path"])
        actual = sha256_file(p)
        if actual != item["sha256"]:
            raise RuntimeError(f"SHA-256 mismatch for {p}: expected {item['sha256']}, got {actual}")
    return manifest


def load_splits(data_dir: str, cfg: Dict[str, object]) -> Dict[str, object]:
    ds = np.load(os.path.join(data_dir, "dataset.npz"), allow_pickle=False)
    ns = np.load(os.path.join(data_dir, "ns_summary.npz"), allow_pickle=False)
    sm = np.load(os.path.join(data_dir, "ns_samples.npz"), allow_pickle=False)
    gr = np.load(os.path.join(data_dir, "grid.npz"), allow_pickle=False)

    src, keep, split, has_ns = ds["source"], ds["keep"], ds["split"], ns["has_trace"]
    sel_tr = (src == 0) & keep & (split == 0)
    sel_va = (src == 0) & keep & (split == 1)
    sel_va_ns = sel_va & has_ns
    sel_ho = (src == 0) & keep & (split == 2)
    sel_ho_ns = sel_ho & has_ns
    sel_l1_indep = (src == 1) & keep & has_ns & (~ds["level1_config_in_train"])

    seeds = cfg["seeds"]  # type: ignore[index]
    val_noisy = add_noise_realisation(ds["spectrum"][sel_va], ds["noise"][sel_va],
                                      np.random.default_rng(int(seeds["val_noisy_realisation"])))
    ho_noisy_all = add_noise_realisation(ds["spectrum"][sel_ho], ds["noise"][sel_ho],
                                         np.random.default_rng(int(seeds["heldout_noisy_realisation"])))
    ho_ns_mask_within_ho = has_ns[sel_ho]
    ho_noisy_ns = ho_noisy_all[ho_ns_mask_within_ho]

    l1_noisy_indep = add_noise_realisation(ds["spectrum"][sel_l1_indep], ds["noise"][sel_l1_indep],
                                           np.random.default_rng(int(seeds["heldout_noisy_realisation"]) + 100))

    # Align NS posterior draws for held-out spectra with NS (for NS PIT calculation).
    ho_ids = ds["ids"][sel_ho_ns]
    sm_l2_mask = sm["source"] == 0
    sm_l2_ids = sm["ids"][sm_l2_mask]
    sm_l2_draws = sm["samples"][sm_l2_mask]
    id_to_row = {int(pid): idx for idx, pid in enumerate(sm_l2_ids)}
    ho_ns_draws = np.stack([sm_l2_draws[id_to_row[int(pid)]] for pid in ho_ids], axis=0)

    train_noisy_for_scaler = add_noise_realisation(
        ds["spectrum"][sel_tr], ds["noise"][sel_tr], np.random.default_rng(int(seeds["scaler_noisy_train"]))
    )
    scaler = FeatureScaler.fit(train_noisy_for_scaler, ds["noise"][sel_tr], ds["params"][sel_tr])
    scaler_clean = FeatureScaler.fit(ds["spectrum"][sel_tr], ds["noise"][sel_tr], ds["params"][sel_tr])
    scaler_aux = FeatureScaler.fit(train_noisy_for_scaler, ds["noise"][sel_tr], ds["params"][sel_tr],
                                   aux=ds["aux"][sel_tr])

    return {
        "grid_wl": gr["wavelength"],
        "grid_width": gr["width"],
        "scaler": scaler,
        "scaler_clean": scaler_clean,
        "scaler_aux": scaler_aux,
        "train": {
            "spectrum": ds["spectrum"][sel_tr],
            "spectrum_noisy_fixed": train_noisy_for_scaler,
            "noise": ds["noise"][sel_tr],
            "params": ds["params"][sel_tr],
            "aux": ds["aux"][sel_tr],
        },
        "val": {
            "spectrum_clean": ds["spectrum"][sel_va],
            "spectrum_noisy": val_noisy,
            "noise": ds["noise"][sel_va],
            "params": ds["params"][sel_va],
            "aux": ds["aux"][sel_va],
            "has_ns_mask": has_ns[sel_va],
            "ns_quantiles": ns["quantiles"][sel_va_ns],
        },
        "heldout": {
            "all_clean_spectrum": ds["spectrum"][sel_ho],
            "all_noisy_spectrum": ho_noisy_all,
            "all_noise": ds["noise"][sel_ho],
            "ns_clean_spectrum": ds["spectrum"][sel_ho_ns],
            "ns_noisy_spectrum": ho_noisy_ns,
            "ns_noise": ds["noise"][sel_ho_ns],
            "ns_true_params": ds["params"][sel_ho_ns],
            "ns_aux": ds["aux"][sel_ho_ns],
            "ns_quantiles": ns["quantiles"][sel_ho_ns],
            "ns_draws": ho_ns_draws,
            "ns_planet_ids": ho_ids,
        },
        "level1_indep": {
            "clean_spectrum": ds["spectrum"][sel_l1_indep],
            "noisy_spectrum": l1_noisy_indep,
            "noise": ds["noise"][sel_l1_indep],
            "true_params": ds["params"][sel_l1_indep],
            "ns_quantiles": ns["quantiles"][sel_l1_indep],
        },
    }


def run_hpo(data: Dict[str, object], cfg: Dict[str, object], work_dir: str, evidence_dir: str) -> Dict[str, object]:
    out_json = os.path.join(evidence_dir, "hpo_results.json")
    if os.path.isfile(out_json):
        log(f"HPO cached: {out_json}")
        return json.load(open(out_json, encoding="utf-8"))

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    hpo_cfg = cfg["hpo_optuna"]  # type: ignore[index]
    tr = data["train"]           # type: ignore[assignment]
    va = data["val"]             # type: ignore[assignment]
    scaler: FeatureScaler = data["scaler"]  # type: ignore[assignment]
    dev = pick_device()
    configure_mlflow(os.path.join(work_dir, "mlruns"), "exo-abc-hpo")

    log(f"Running Optuna HPO for M2 ({hpo_cfg['m2_budget_trials']} trials) on {dev}...")
    m2_trials_log: List[Dict[str, object]] = []

    def obj_m2(trial: optuna.Trial) -> float:
        sp = hpo_cfg["m2_search_space"]
        params = {
            "hidden_dim": trial.suggest_categorical("hidden_dim", sp["hidden_dim"]),
            "n_layers": trial.suggest_categorical("n_layers", sp["n_layers"]),
            "dropout": trial.suggest_categorical("dropout", sp["dropout"]),
            "lr": trial.suggest_float("lr", sp["lr"][0], sp["lr"][1], log=True),
            "weight_decay": trial.suggest_float("weight_decay", sp["weight_decay"][0], sp["weight_decay"][1], log=True),
        }
        model = GaussianMLPModel(
            **params,
            batch_size=512,
            epochs=int(hpo_cfg["m2_epochs_per_trial"]),
            patience=8,
            seed=1000 + trial.number,
        )
        with track_run(f"HPO-M2-trial-{trial.number}", params={"model": "M2", **params}, tags={"stage": "hpo"}):
            model.fit(scaler, tr["spectrum"], tr["noise"], tr["params"],
                      va["spectrum_noisy"], va["noise"], va["params"], noise_augment=True, device=dev,
                      epoch_callback=make_analytics_epoch_callback(f"HPO-M2-trial-{trial.number}", "M2-GaussianMLP"))
            assert model.history is not None
            log_history(model.history)
            val_nll = float(model.history.best_val_nll)
        m2_trials_log.append({"trial": trial.number, "params": params, "best_val_nll": val_nll,
                              "best_epoch": model.history.best_epoch, "seconds": round(model.history.train_seconds, 2)})
        log(f"  M2 trial {trial.number:02d}: val_nll={val_nll:.4f} ({params})")
        return val_nll

    study_m2 = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=20261205))
    study_m2.optimize(obj_m2, n_trials=int(hpo_cfg["m2_budget_trials"]))

    log(f"Running Optuna HPO for M3 ({hpo_cfg['m3_budget_trials']} trials) on {dev}...")
    m3_trials_log: List[Dict[str, object]] = []

    def obj_m3(trial: optuna.Trial) -> float:
        sp = hpo_cfg["m3_search_space"]
        params = {
            "context_dim": trial.suggest_categorical("context_dim", sp["context_dim"]),
            "hidden_dim": trial.suggest_categorical("hidden_dim", sp["hidden_dim"]),
            "n_blocks": trial.suggest_categorical("n_blocks", sp["n_blocks"]),
            "dropout": trial.suggest_categorical("dropout", sp["dropout"]),
            "lr": trial.suggest_float("lr", sp["lr"][0], sp["lr"][1], log=True),
            "weight_decay": trial.suggest_float("weight_decay", sp["weight_decay"][0], sp["weight_decay"][1], log=True),
        }
        model = ConditionalMAFModel(
            **params,
            batch_size=512,
            epochs=int(hpo_cfg["m3_epochs_per_trial"]),
            patience=9,
            seed=2000 + trial.number,
        )
        with track_run(f"HPO-M3-trial-{trial.number}", params={"model": "M3", **params}, tags={"stage": "hpo"}):
            model.fit(scaler, tr["spectrum"], tr["noise"], tr["params"],
                      va["spectrum_noisy"], va["noise"], va["params"], noise_augment=True, device=dev,
                      epoch_callback=make_analytics_epoch_callback(f"HPO-M3-trial-{trial.number}", "M3-ConditionalMAF"))
            assert model.history is not None
            log_history(model.history)
            val_nll = float(model.history.best_val_nll)
        m3_trials_log.append({"trial": trial.number, "params": params, "best_val_nll": val_nll,
                              "best_epoch": model.history.best_epoch, "seconds": round(model.history.train_seconds, 2)})
        log(f"  M3 trial {trial.number:02d}: val_nll={val_nll:.4f} ({params})")
        return val_nll

    study_m3 = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=20261205))
    study_m3.optimize(obj_m3, n_trials=int(hpo_cfg["m3_budget_trials"]))

    result = {
        "device": str(dev),
        "gpu_name": torch.cuda.get_device_name(0) if dev.type == "cuda" else None,
        "M2_best_params": study_m2.best_params,
        "M2_best_val_nll": float(study_m2.best_value),
        "M2_trials": m2_trials_log,
        "M3_best_params": study_m3.best_params,
        "M3_best_val_nll": float(study_m3.best_value),
        "M3_trials": m3_trials_log,
    }
    os.makedirs(evidence_dir, exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    return result


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=os.path.join(os.path.dirname(__file__), "..", "configs", "protocol.json"))
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--work-dir", default=os.path.join(os.path.dirname(__file__), "..", "runs"))
    ap.add_argument("--docs-dir", default=os.path.join(os.path.dirname(__file__), "..", "..", "docs", "ml"))
    ap.add_argument("--bundle-out", default=os.path.join(os.path.dirname(__file__), "..", "..", "services", "inference", "models", "surrogate-abc-v1.npz"))
    args = ap.parse_args(argv)

    with open(args.config, encoding="utf-8") as f:
        cfg = json.load(f)

    os.makedirs(args.work_dir, exist_ok=True)
    ckpt_dir = os.path.join(args.work_dir, "checkpoints")
    os.makedirs(ckpt_dir, exist_ok=True)
    evidence_dir = os.path.join(args.docs_dir, "evidence")
    os.makedirs(evidence_dir, exist_ok=True)

    log("Verifying prepared ABC dataset SHA-256 manifest...")
    manifest = verify_prepared_data(args.data_dir)
    shutil.copyfile(os.path.join(args.data_dir, "manifest.json"), os.path.join(args.docs_dir, "data-manifest.json"))

    data = load_splits(args.data_dir, cfg)
    tr = data["train"]
    va = data["val"]
    ho = data["heldout"]
    l1 = data["level1_indep"]
    scaler: FeatureScaler = data["scaler"]
    scaler_clean: FeatureScaler = data["scaler_clean"]
    scaler_aux: FeatureScaler = data["scaler_aux"]
    dev = pick_device()

    # --- 1. HPO ----------------------------------------------------------------------------------------------
    hpo = run_hpo(data, cfg, args.work_dir, evidence_dir)
    m2_best = hpo["M2_best_params"]
    m3_best = hpo["M3_best_params"]

    # --- 2. Train M0, M1, M2 (5 seeds), M3 (5 seeds), M4, and ablations + Validation Selection --------------
    mlflow_uri = configure_mlflow(os.path.join(args.work_dir, "mlruns"), "exo-abc-surrogate")
    log(f"MLflow tracking URI: {mlflow_uri}")

    ood = OODDetector.fit(scaler, tr["spectrum_noisy_fixed"], tr["noise"], va["spectrum_noisy"], va["noise"])
    log(f"OOD detector fitted on train/val: Mahalanobis 95% threshold = {ood.mahalanobis_threshold:.4f}")

    # Validation NS mask & baseline
    va_ns_mask = va["has_ns_mask"]
    va_ns_q = va["ns_quantiles"]
    va_y_ns = va["params"][va_ns_mask]
    va_ns_cov = summarize_predictions(va_ns_q, va_y_ns, n_bootstrap=400, seed=11)

    log("Fitting M0 (Prior-mean baseline)...")
    m0 = PriorMeanModel().fit(tr["params"])
    m0_val_q = m0.predict_quantiles(len(va["params"]))
    m0_val_summary = summarize_predictions(m0_val_q[va_ns_mask], va_y_ns, ns_quantiles=va_ns_q, n_bootstrap=400, seed=12)

    log("Fitting M1 (HistGradientBoosting quantile regressor, 5x6 trees)...")
    m1_cfg = cfg["m1_hist_gbr"]
    m1 = QuantileGBRModel(
        max_iter=int(m1_cfg["max_iter"]),
        learning_rate=float(m1_cfg["learning_rate"]),
        max_leaf_nodes=int(m1_cfg["max_leaf_nodes"]),
        min_samples_leaf=int(m1_cfg["min_samples_leaf"]),
        l2_regularization=float(m1_cfg["l2_regularization"]),
        seed=int(cfg["seeds"]["training_seeds_5"][0]),
    )
    with track_run("M1-HistGBR-Quantile", params={"model": "M1", **m1_cfg}, tags={"family": "M1"}):
        m1.fit(scaler, tr["spectrum"], tr["noise"], tr["params"], noise_augment=True)
        m1_val_q_noisy = m1.predict_quantiles(va["spectrum_noisy"], va["noise"])
        m1_val_summary = summarize_predictions(m1_val_q_noisy[va_ns_mask], va_y_ns, ns_quantiles=va_ns_q, n_bootstrap=400, seed=13)
        log_summary_metrics("val_noisy", m1_val_summary)
    log(f"  M1 trained in {m1.train_seconds:.1f} s | val max_K2a={m1_val_summary['max_k2a']:.4f}, min_cov95={m1_val_summary['min_cov95']:.4f}")

    seeds_5: List[int] = [int(s) for s in cfg["seeds"]["training_seeds_5"]]
    ft_cfg = cfg["full_training"]

    m2_models: List[GaussianMLPModel] = []
    m2_val_nlls: List[float] = []
    m2_val_qs_all: List[np.ndarray] = []
    m2_histories: List[Dict[str, object]] = []
    log(f"Training M2 (Gaussian MLP) across 5 seeds {seeds_5} on {dev}...")
    for s in seeds_5:
        m2 = GaussianMLPModel(
            **m2_best,
            batch_size=int(ft_cfg["batch_size"]),
            epochs=int(ft_cfg["m2_epochs"]),
            patience=int(ft_cfg["m2_patience"]),
            seed=s,
        )
        with track_run(f"M2-GaussianMLP-seed-{s}", params={"model": "M2", "seed": s, **m2_best}, tags={"family": "M2"}):
            m2.fit(scaler, tr["spectrum"], tr["noise"], tr["params"],
                   va["spectrum_noisy"], va["noise"], va["params"], noise_augment=True, device=dev,
                   epoch_callback=make_analytics_epoch_callback(f"M2-GaussianMLP-seed-{s}", "M2-GaussianMLP"))
            assert m2.history is not None
            log_history(m2.history)
            vnll = m2.evaluate_nll(va["spectrum_noisy"], va["noise"], va["params"])
            vq, _ = m2.predict_quantiles_and_samples(va["spectrum_noisy"], va["noise"], n_samples=500, seed=s)
            vsum = summarize_predictions(vq, va["params"], nll=vnll, n_bootstrap=200, seed=s)
            log_summary_metrics("val_noisy", vsum)
        m2_models.append(m2)
        m2_val_nlls.append(vnll)
        m2_val_qs_all.append(vq)
        m2_histories.append({
            "seed": s,
            "best_epoch": m2.history.best_epoch,
            "best_val_nll": m2.history.best_val_nll,
            "train_seconds": round(m2.history.train_seconds, 2),
            "train_nll": [round(x, 5) for x in m2.history.train_nll],
            "val_nll": [round(x, 5) for x in m2.history.val_nll],
        })
        log(f"  M2 seed {s}: best_ep={m2.history.best_epoch}, val_nll={vnll:.4f}, time={m2.history.train_seconds:.1f}s")

    m3_models: List[ConditionalMAFModel] = []
    m3_val_nlls: List[float] = []
    m3_val_qs_all: List[np.ndarray] = []
    m3_histories: List[Dict[str, object]] = []
    log(f"Training M3 (Conditional MAF) across 5 seeds {seeds_5} on {dev}...")
    for s in seeds_5:
        m3 = ConditionalMAFModel(
            **m3_best,
            batch_size=int(ft_cfg["batch_size"]),
            epochs=int(ft_cfg["m3_epochs"]),
            patience=int(ft_cfg["m3_patience"]),
            seed=s,
        )
        with track_run(f"M3-ConditionalMAF-seed-{s}", params={"model": "M3", "seed": s, **m3_best}, tags={"family": "M3"}):
            m3.fit(scaler, tr["spectrum"], tr["noise"], tr["params"],
                   va["spectrum_noisy"], va["noise"], va["params"], noise_augment=True, device=dev,
                   epoch_callback=make_analytics_epoch_callback(f"M3-ConditionalMAF-seed-{s}", "M3-ConditionalMAF"))
            assert m3.history is not None
            log_history(m3.history)
            vnll = m3.evaluate_nll(va["spectrum_noisy"], va["noise"], va["params"])
            vq, _ = m3.predict_quantiles_and_samples(va["spectrum_noisy"], va["noise"], n_samples=1000, seed=s)
            vsum = summarize_predictions(vq, va["params"], nll=vnll, n_bootstrap=200, seed=s)
            log_summary_metrics("val_noisy", vsum)
        m3_models.append(m3)
        m3_val_nlls.append(vnll)
        m3_val_qs_all.append(vq)
        m3_histories.append({
            "seed": s,
            "best_epoch": m3.history.best_epoch,
            "best_val_nll": m3.history.best_val_nll,
            "train_seconds": round(m3.history.train_seconds, 2),
            "train_nll": [round(x, 5) for x in m3.history.train_nll],
            "val_nll": [round(x, 5) for x in m3.history.val_nll],
        })
        log(f"  M3 seed {s}: best_ep={m3.history.best_epoch}, val_nll={vnll:.4f}, time={m3.history.train_seconds:.1f}s")

    # Ablation 1 (D5a): M3 trained on clean spectra (seed 101)
    log("Training Ablation M3-clean (no noise augmentation, D5a)...")
    m3_clean = ConditionalMAFModel(
        **m3_best,
        batch_size=int(ft_cfg["batch_size"]),
        epochs=int(ft_cfg["m3_epochs"]),
        patience=int(ft_cfg["m3_patience"]),
        seed=seeds_5[0],
    )
    with track_run("Ablation-M3-clean", params={"model": "M3_clean", "noise_augment": False, **m3_best}, tags={"family": "ablation"}):
        m3_clean.fit(scaler_clean, tr["spectrum"], tr["noise"], tr["params"],
                     va["spectrum_clean"], va["noise"], va["params"], noise_augment=False, device=dev,
                     epoch_callback=make_analytics_epoch_callback("Ablation-M3-clean", "M3-clean"))
        assert m3_clean.history is not None
        log_history(m3_clean.history)

    # Ablation 2 (Section 3): M3 trained with +9 auxiliary stellar & planetary features (seed 101)
    log("Training Ablation M3-aux (+9 auxiliary stellar/planetary features, section 3)...")
    m3_aux = ConditionalMAFModel(
        **m3_best,
        batch_size=int(ft_cfg["batch_size"]),
        epochs=int(ft_cfg["m3_epochs"]),
        patience=int(ft_cfg["m3_patience"]),
        seed=seeds_5[0],
    )
    with track_run("Ablation-M3-aux", params={"model": "M3_aux", "include_aux": True, **m3_best}, tags={"family": "ablation"}):
        m3_aux.fit(scaler_aux, tr["spectrum"], tr["noise"], tr["params"],
                   va["spectrum_noisy"], va["noise"], va["params"],
                   train_aux=tr["aux"], val_aux=va["aux"], noise_augment=True, device=dev,
                   epoch_callback=make_analytics_epoch_callback("Ablation-M3-aux", "M3-aux"))
        assert m3_aux.history is not None
        log_history(m3_aux.history)

    # M4: Equal-mixture ensemble of the 5 M3 flows
    log("Evaluating M4 (5-flow equal mixture) on validation...")
    m4 = FlowEnsembleModel(m3_models)
    m4_val_nll = m4.evaluate_nll(va["spectrum_noisy"], va["noise"], va["params"])
    m4_val_q, _ = m4.predict_quantiles_and_samples(va["spectrum_noisy"], va["noise"], n_samples=2000, seed=400)
    m4_val_all_summary = summarize_predictions(m4_val_q, va["params"], nll=m4_val_nll, n_bootstrap=400, seed=14)
    m4_val_ns_summary = summarize_predictions(m4_val_q[va_ns_mask], va_y_ns, ns_quantiles=va_ns_q, nll=m4_val_nll, n_bootstrap=400, seed=15)
    with track_run("M4-FlowEnsemble-5seeds", params={"model": "M4", "n_members": 5, **m3_best}, tags={"family": "M4"}):
        log_summary_metrics("val_noisy", m4_val_ns_summary)

    m2_val_stack = np.stack(m2_val_qs_all, axis=0)  # (5, N_val, 5, 6)
    m3_val_stack = np.stack(m3_val_qs_all, axis=0)
    m2_val_all_summary = summarize_predictions(m2_val_stack, va["params"], nll=float(np.mean(m2_val_nlls)), n_bootstrap=400, seed=16)
    m3_val_all_summary = summarize_predictions(m3_val_stack, va["params"], nll=float(np.mean(m3_val_nlls)), n_bootstrap=400, seed=17)
    m2_val_ns_summary = summarize_predictions(m2_val_stack[:, va_ns_mask], va_y_ns, ns_quantiles=va_ns_q, nll=float(np.mean(m2_val_nlls)), n_bootstrap=400, seed=18)
    m3_val_ns_summary = summarize_predictions(m3_val_stack[:, va_ns_mask], va_y_ns, ns_quantiles=va_ns_q, nll=float(np.mean(m3_val_nlls)), n_bootstrap=400, seed=19)

    # Best individual M3 seed on validation (used if M3 is selected over M4)
    best_m3_idx = int(np.argmin(m3_val_nlls))
    best_m3_single_cov = summarize_predictions(m3_val_qs_all[best_m3_idx], va["params"], nll=m3_val_nlls[best_m3_idx], n_bootstrap=200, seed=20)

    candidates = [
        {
            "model_id": "M2",
            "description": "Gaussian MLP (5-seed mean)",
            "val_nll": float(np.mean(m2_val_nlls)),
            "min_cov95": float(m2_val_all_summary["min_cov95"]),
            "cost_rank": 1,
        },
        {
            "model_id": "M3",
            "description": "Single Conditional MAF (5-seed mean / best validation seed)",
            "val_nll": float(np.mean(m3_val_nlls)),
            "best_seed_val_nll": float(m3_val_nlls[best_m3_idx]),
            "best_seed": seeds_5[best_m3_idx],
            "min_cov95": float(m3_val_all_summary["min_cov95"]),
            "best_seed_min_cov95": float(best_m3_single_cov["min_cov95"]),
            "cost_rank": 2,
        },
        {
            "model_id": "M4",
            "description": "Ensemble of 5 Conditional MAF flows (equal mixture)",
            "val_nll": float(m4_val_nll),
            "min_cov95": float(m4_val_all_summary["min_cov95"]),
            "cost_rank": 3,
        },
    ]
    selection = choose_deployed_model(candidates, min_cov95=0.85, tie_rel_tol=0.01)
    chosen_id = str(selection["model_id"])
    log(f"DEPLOYED MODEL SELECTED ON VALIDATION (before held-out evaluation): {chosen_id} -> {selection}")

    if chosen_id == "M4":
        deployed_ensemble = m4
        software_version = "surrogate-maf5-0.1.0"
    else:
        deployed_ensemble = FlowEnsembleModel([m3_models[best_m3_idx]])
        software_version = "surrogate-maf1-0.1.0"

    # Save PyTorch checkpoint of deployed model for the Section 7 PyTorch-eager vs NumPy vs int8 benchmark
    deployed_pt_path = os.path.join(ckpt_dir, "deployed_torch.pt")
    torch.save({
        "model_id": chosen_id,
        "software_version": software_version,
        "arch": {
            "x_dim": scaler.n_features,
            "y_dim": scaler.n_targets,
            "context_dim": m3_best["context_dim"],
            "hidden_dim": m3_best["hidden_dim"],
            "n_blocks": m3_best["n_blocks"],
        },
        "member_states": [m.net.cpu().state_dict() for m in deployed_ensemble.members if m.net is not None],
    }, deployed_pt_path)
    for m in deployed_ensemble.members:
        if m.net is not None:
            m.net.to(dev)

    bundle_meta = {
        "model_id": chosen_id,
        "software_version": software_version,
        "dataset": manifest["dataset"],
        "dataset_doi": manifest["doi"],
        "dataset_licence": manifest["licence"],
        "trained_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "n_flows": len(deployed_ensemble.members),
        "architecture": m3_best,
        "protocol": "S3-protocol fixed-2026-12-05.md (D1 & D5 approved 2026-12-08)",
        "selection": selection,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.bundle_out)), exist_ok=True)
    bundle = deployed_ensemble.export_bundle(ood, data["grid_wl"], data["grid_width"], bundle_meta)
    bundle_sha256 = bundle.save(args.bundle_out)
    bundle_bytes = os.path.getsize(args.bundle_out)
    log(f"Exported pure-NumPy runtime bundle: {args.bundle_out} ({bundle_bytes} bytes, sha256={bundle_sha256})")

    val_report = {
        "selection_rule_result": selection,
        "candidates": candidates,
        "exported_bundle": {
            "path": os.path.relpath(args.bundle_out, os.path.join(args.docs_dir, "..", "..")).replace("\\", "/"),
            "bytes": bundle_bytes,
            "sha256": bundle_sha256,
            "software_version": software_version,
        },
        "validation_summaries_on_traced_1962": {
            "NS_clean_baseline": va_ns_cov,
            "M0_prior_mean": m0_val_summary,
            "M1_hist_gbr_noisy": m1_val_summary,
            "M2_gaussian_mlp_5seeds_noisy": m2_val_ns_summary,
            "M3_conditional_maf_5seeds_noisy": m3_val_ns_summary,
            "M4_flow_ensemble_noisy": m4_val_ns_summary,
        },
        "validation_all_8086": {
            "M2_5seeds_noisy": m2_val_all_summary,
            "M3_5seeds_noisy": m3_val_all_summary,
            "M4_ensemble_noisy": m4_val_all_summary,
        },
        "training_histories": {
            "M2_5seeds": m2_histories,
            "M3_5seeds": m3_histories,
        },
    }
    with open(os.path.join(evidence_dir, "validation_and_selection.json"), "w", encoding="utf-8") as f:
        json.dump(val_report, f, indent=2)

    # --- 3. Held-out split & Independent level1_only & OOD evaluation (USED ONCE!) ---------------------------
    log("Running single locked evaluation on held-out split (2,202 traced / 9,187 total) and level1_only (3,529)...")
    n_samp = int(ft_cfg["posterior_samples_eval"])
    n_boot = int(ft_cfg["bootstrap_resamples"])

    ho_y = ho["ns_true_params"]
    ho_ns_q = ho["ns_quantiles"]

    # NS baseline on held-out (US-4.4)
    ns_ho_summary = summarize_predictions(ho_ns_q, ho_y, n_bootstrap=n_boot, seed=100)
    ns_ho_pit = pit_histogram(pit_values(ho["ns_draws"], ho_y))

    # M0 on held-out
    m0_ho_q = m0.predict_quantiles(len(ho_y))
    m0_ho_summary = summarize_predictions(m0_ho_q, ho_y, ns_quantiles=ho_ns_q, n_bootstrap=n_boot, seed=110)

    # M1 on held-out (clean and noisy seed 3)
    m1_ho_clean_q = m1.predict_quantiles(ho["ns_clean_spectrum"], ho["ns_noise"])
    m1_ho_noisy_q = m1.predict_quantiles(ho["ns_noisy_spectrum"], ho["ns_noise"])
    m1_ho_clean_sum = summarize_predictions(m1_ho_clean_q, ho_y, ns_quantiles=ho_ns_q, n_bootstrap=n_boot, seed=120)
    m1_ho_noisy_sum = summarize_predictions(m1_ho_noisy_q, ho_y, ns_quantiles=ho_ns_q, n_bootstrap=n_boot, seed=125)

    # M2 across 5 seeds on held-out (clean and noisy seed 3)
    m2_ho_clean_qs, m2_ho_noisy_qs = [], []
    m2_ho_clean_nlls, m2_ho_noisy_nlls = [], []
    for idx, m2 in enumerate(m2_models):
        m2_ho_clean_nlls.append(m2.evaluate_nll(ho["ns_clean_spectrum"], ho["ns_noise"], ho_y))
        m2_ho_noisy_nlls.append(m2.evaluate_nll(ho["ns_noisy_spectrum"], ho["ns_noise"], ho_y))
        qc, _ = m2.predict_quantiles_and_samples(ho["ns_clean_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=300 + idx)
        qn, _ = m2.predict_quantiles_and_samples(ho["ns_noisy_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=350 + idx)
        m2_ho_clean_qs.append(qc)
        m2_ho_noisy_qs.append(qn)
    m2_ho_clean_stack = np.stack(m2_ho_clean_qs, axis=0)
    m2_ho_noisy_stack = np.stack(m2_ho_noisy_qs, axis=0)
    m2_ho_clean_sum = summarize_predictions(m2_ho_clean_stack, ho_y, ns_quantiles=ho_ns_q,
                                            nll=float(np.mean(m2_ho_clean_nlls)), n_bootstrap=n_boot, seed=130)
    m2_ho_noisy_sum = summarize_predictions(m2_ho_noisy_stack, ho_y, ns_quantiles=ho_ns_q,
                                            nll=float(np.mean(m2_ho_noisy_nlls)), n_bootstrap=n_boot, seed=135)

    # M3 across 5 seeds on held-out (clean and noisy seed 3)
    m3_ho_clean_qs, m3_ho_noisy_qs = [], []
    m3_ho_clean_nlls, m3_ho_noisy_nlls = [], []
    for idx, m3 in enumerate(m3_models):
        m3_ho_clean_nlls.append(m3.evaluate_nll(ho["ns_clean_spectrum"], ho["ns_noise"], ho_y))
        m3_ho_noisy_nlls.append(m3.evaluate_nll(ho["ns_noisy_spectrum"], ho["ns_noise"], ho_y))
        qc, _ = m3.predict_quantiles_and_samples(ho["ns_clean_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=500 + idx)
        qn, _ = m3.predict_quantiles_and_samples(ho["ns_noisy_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=550 + idx)
        m3_ho_clean_qs.append(qc)
        m3_ho_noisy_qs.append(qn)
    m3_ho_clean_stack = np.stack(m3_ho_clean_qs, axis=0)
    m3_ho_noisy_stack = np.stack(m3_ho_noisy_qs, axis=0)
    m3_ho_clean_sum = summarize_predictions(m3_ho_clean_stack, ho_y, ns_quantiles=ho_ns_q,
                                            nll=float(np.mean(m3_ho_clean_nlls)), n_bootstrap=n_boot, seed=140)
    m3_ho_noisy_sum = summarize_predictions(m3_ho_noisy_stack, ho_y, ns_quantiles=ho_ns_q,
                                            nll=float(np.mean(m3_ho_noisy_nlls)), n_bootstrap=n_boot, seed=145)

    # M4 ensemble on held-out (clean and noisy seed 3)
    m4_ho_clean_nll = m4.evaluate_nll(ho["ns_clean_spectrum"], ho["ns_noise"], ho_y)
    m4_ho_noisy_nll = m4.evaluate_nll(ho["ns_noisy_spectrum"], ho["ns_noise"], ho_y)
    m4_ho_clean_q, m4_ho_clean_samp = m4.predict_quantiles_and_samples(ho["ns_clean_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=700)
    m4_ho_noisy_q, m4_ho_noisy_samp = m4.predict_quantiles_and_samples(ho["ns_noisy_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=750)
    m4_ho_clean_sum = summarize_predictions(m4_ho_clean_q, ho_y, ns_quantiles=ho_ns_q, nll=m4_ho_clean_nll, n_bootstrap=n_boot, seed=150)
    m4_ho_noisy_sum = summarize_predictions(m4_ho_noisy_q, ho_y, ns_quantiles=ho_ns_q, nll=m4_ho_noisy_nll, n_bootstrap=n_boot, seed=155)
    m4_ho_clean_pit = pit_histogram(pit_values(m4_ho_clean_samp, ho_y))
    m4_ho_noisy_pit = pit_histogram(pit_values(m4_ho_noisy_samp, ho_y))

    # Ablation 1 (M3-clean) on held-out clean and noisy
    ab_clean_on_clean_q, _ = m3_clean.predict_quantiles_and_samples(ho["ns_clean_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=801)
    ab_clean_on_noisy_q, _ = m3_clean.predict_quantiles_and_samples(ho["ns_noisy_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=802)
    ab_clean_clean_sum = summarize_predictions(
        ab_clean_on_clean_q, ho_y, ns_quantiles=ho_ns_q,
        nll=m3_clean.evaluate_nll(ho["ns_clean_spectrum"], ho["ns_noise"], ho_y), n_bootstrap=n_boot, seed=160
    )
    ab_clean_noisy_sum = summarize_predictions(
        ab_clean_on_noisy_q, ho_y, ns_quantiles=ho_ns_q,
        nll=m3_clean.evaluate_nll(ho["ns_noisy_spectrum"], ho["ns_noise"], ho_y), n_bootstrap=n_boot, seed=165
    )

    # Ablation 2 (M3-aux) on held-out clean and noisy
    ab_aux_clean_q, _ = m3_aux.predict_quantiles_and_samples(ho["ns_clean_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=811, aux=ho["ns_aux"])
    ab_aux_noisy_q, _ = m3_aux.predict_quantiles_and_samples(ho["ns_noisy_spectrum"], ho["ns_noise"], n_samples=n_samp, seed=812, aux=ho["ns_aux"])
    ab_aux_clean_sum = summarize_predictions(
        ab_aux_clean_q, ho_y, ns_quantiles=ho_ns_q,
        nll=m3_aux.evaluate_nll(ho["ns_clean_spectrum"], ho["ns_noise"], ho_y, aux=ho["ns_aux"]), n_bootstrap=n_boot, seed=170
    )
    ab_aux_noisy_sum = summarize_predictions(
        ab_aux_noisy_q, ho_y, ns_quantiles=ho_ns_q,
        nll=m3_aux.evaluate_nll(ho["ns_noisy_spectrum"], ho["ns_noise"], ho_y, aux=ho["ns_aux"]), n_bootstrap=n_boot, seed=175
    )

    # Paired Wilcoxon signed-rank test with Holm correction (chosen model vs next best model on per-spectrum K2a)
    if chosen_id == "M4":
        chosen_k2a_clean = per_spectrum_k2a(m4_ho_clean_q, ho_ns_q)
        next_best_id = "M3 (5-seed mean per spectrum)"
        next_k2a_clean = np.mean([per_spectrum_k2a(q, ho_ns_q) for q in m3_ho_clean_qs], axis=0)
        chosen_k2a_noisy = per_spectrum_k2a(m4_ho_noisy_q, ho_ns_q)
        next_k2a_noisy = np.mean([per_spectrum_k2a(q, ho_ns_q) for q in m3_ho_noisy_qs], axis=0)
    else:
        chosen_k2a_clean = per_spectrum_k2a(m3_ho_clean_qs[best_m3_idx], ho_ns_q)
        next_best_id = "M2 (5-seed mean per spectrum)"
        next_k2a_clean = np.mean([per_spectrum_k2a(q, ho_ns_q) for q in m2_ho_clean_qs], axis=0)
        chosen_k2a_noisy = per_spectrum_k2a(m3_ho_noisy_qs[best_m3_idx], ho_ns_q)
        next_k2a_noisy = np.mean([per_spectrum_k2a(q, ho_ns_q) for q in m2_ho_noisy_qs], axis=0)

    wilcoxon_clean = paired_wilcoxon_holm(chosen_k2a_clean, next_k2a_clean)
    wilcoxon_noisy = paired_wilcoxon_holm(chosen_k2a_noisy, next_k2a_noisy)
    wilcoxon_vs_m2_clean = paired_wilcoxon_holm(
        chosen_k2a_clean, np.mean([per_spectrum_k2a(q, ho_ns_q) for q in m2_ho_clean_qs], axis=0)
    )

    # Independent set `level1_only` (3,529 unseen planet configurations with NS, Deviation D1)
    l1_ns_sum = summarize_predictions(l1["ns_quantiles"], l1["true_params"], n_bootstrap=n_boot, seed=180)
    dep_l1_clean_q, _ = deployed_ensemble.predict_quantiles_and_samples(l1["clean_spectrum"], l1["noise"], n_samples=n_samp, seed=901)
    dep_l1_noisy_q, _ = deployed_ensemble.predict_quantiles_and_samples(l1["noisy_spectrum"], l1["noise"], n_samples=n_samp, seed=902)
    dep_l1_clean_sum = summarize_predictions(
        dep_l1_clean_q, l1["true_params"], ns_quantiles=l1["ns_quantiles"],
        nll=deployed_ensemble.evaluate_nll(l1["clean_spectrum"], l1["noise"], l1["true_params"]), n_bootstrap=n_boot, seed=185
    )
    dep_l1_noisy_sum = summarize_predictions(
        dep_l1_noisy_q, l1["true_params"], ns_quantiles=l1["ns_quantiles"],
        nll=deployed_ensemble.evaluate_nll(l1["noisy_spectrum"], l1["noise"], l1["true_params"]), n_bootstrap=n_boot, seed=190
    )

    # OOD reliability flag & benchmark evaluation (protocol section 6, H3 / K3a)
    ood_id_clean = ood.evaluate(scaler, ho["all_clean_spectrum"], ho["all_noise"])
    ood_id_noisy = ood.evaluate(scaler, ho["all_noisy_spectrum"], ho["all_noise"])
    benchmarks = build_ood_benchmarks(
        ho["ns_clean_spectrum"], ho["ns_noise"], tr["spectrum"], seed_b1=int(cfg["seeds"]["ood_b1_noise"])
    )
    ood_b1 = ood.evaluate(scaler, *benchmarks["B1_noise_x3"])
    ood_b2 = ood.evaluate(scaler, *benchmarks["B2_depth_out_of_range"])
    combined_ood_flags = np.concatenate([ood_b1.flagged, ood_b2.flagged]).astype(np.float64)

    def flag_rate_ci(flag_arr: np.ndarray, seed_b: int) -> Dict[str, object]:
        m, lo, hi = bootstrap_ci(flag_arr.astype(np.float64), n_resamples=n_boot, seed=seed_b)
        return {
            "n": int(len(flag_arr)),
            "flagged_count": int(flag_arr.sum()),
            "rate": float(m),
            "rate_ci95": [float(lo), float(hi)],
        }

    id_clean_stats = flag_rate_ci(ood_id_clean.flagged, 201)
    id_noisy_stats = flag_rate_ci(ood_id_noisy.flagged, 202)
    b1_stats = flag_rate_ci(ood_b1.flagged, 203)
    b2_stats = flag_rate_ci(ood_b2.flagged, 204)
    comb_stats = flag_rate_ci(combined_ood_flags, 205)

    # Save representative example spectrum + posteriors for figure 4 & sample CSV
    ex_idx = 0
    dep_clean_samp = m4_ho_clean_samp if chosen_id == "M4" else m3_models[best_m3_idx].sample_posterior_batch(
        ho["ns_clean_spectrum"][:1], ho["ns_noise"][:1], n_samples=n_samp, seed=777
    )
    example_case = {
        "planet_id": int(ho["ns_planet_ids"][ex_idx]),
        "wavelength_um": [float(x) for x in data["grid_wl"]],
        "depth_clean": [float(x) for x in ho["ns_clean_spectrum"][ex_idx]],
        "depth_noisy_seed3": [float(x) for x in ho["ns_noisy_spectrum"][ex_idx]],
        "depth_err": [float(x) for x in ho["ns_noise"][ex_idx]],
        "true_params": {code: float(ho_y[ex_idx, j]) for j, code in enumerate(PARAMETERS)},
        "ns_quantiles": {code: [float(x) for x in ho_ns_q[ex_idx, :, j]] for j, code in enumerate(PARAMETERS)},
        "surrogate_clean_samples_500": dep_clean_samp[ex_idx, :500].tolist(),
        "ns_draws_500": ho["ns_draws"][ex_idx].tolist(),
    }

    # Export a clean ascending-wavelength 52-bin CSV example for CLI / platform demonstration
    examples_dir = os.path.join(args.docs_dir, "examples")
    os.makedirs(examples_dir, exist_ok=True)
    asc_idx = np.argsort(data["grid_wl"])
    sample_csv_path = os.path.join(examples_dir, f"abc_heldout_planet_{int(ho['ns_planet_ids'][ex_idx])}.csv")
    with open(sample_csv_path, "w", encoding="utf-8", newline="\n") as fcsv:
        fcsv.write("wavelength_um,depth,depth_err\n")
        for bi in asc_idx:
            fcsv.write(f"{data['grid_wl'][bi]:.6f},{ho['ns_noisy_spectrum'][ex_idx, bi]:.8f},{ho['ns_noise'][ex_idx, bi]:.8f}\n")

    dep_clean_sum = m4_ho_clean_sum if chosen_id == "M4" else summarize_predictions(
        m3_ho_clean_qs[best_m3_idx], ho_y, ns_quantiles=ho_ns_q, nll=m3_ho_clean_nlls[best_m3_idx], n_bootstrap=n_boot, seed=191
    )
    dep_noisy_sum = m4_ho_noisy_sum if chosen_id == "M4" else summarize_predictions(
        m3_ho_noisy_qs[best_m3_idx], ho_y, ns_quantiles=ho_ns_q, nll=m3_ho_noisy_nlls[best_m3_idx], n_bootstrap=n_boot, seed=192
    )

    heldout_report = {
        "deployed_model_id": chosen_id,
        "software_version": software_version,
        "hypotheses_verdict": {
            "H1_k2a_clean_le_1_0": bool(dep_clean_sum["h1_k2a_le_1_0"]),
            "H1_k2a_clean_stretch_le_0_5": bool(dep_clean_sum["h1_stretch_le_0_5"]),
            "H1_k2a_noisy_le_1_0": bool(dep_noisy_sum["h1_k2a_le_1_0"]),
            "H1_k2a_noisy_stretch_le_0_5": bool(dep_noisy_sum["h1_stretch_le_0_5"]),
            "H2_cov68_noisy_within_5pp": bool(dep_noisy_sum["h2_68_within_5pp"]),
            "H2_cov95_noisy_within_5pp": bool(dep_noisy_sum["h2_95_within_5pp"]),
            "H2_both_noisy_within_5pp": bool(dep_noisy_sum["h2_68_within_5pp"] and dep_noisy_sum["h2_95_within_5pp"]),
            "H3_ood_benchmark_ge_90pct": bool(comb_stats["rate"] >= 0.90 and b1_stats["rate"] >= 0.90 and b2_stats["rate"] >= 0.90),
            "H3_id_unchanged_false_flag_le_5pct": bool(id_clean_stats["rate"] <= 0.05),
            "H3_passed": bool(comb_stats["rate"] >= 0.90 and id_clean_stats["rate"] <= 0.05),
        },
        "heldout_clean_2202": {
            "NS_baseline_US_4_4": ns_ho_summary,
            "M0_prior_mean": m0_ho_summary,
            "M1_hist_gbr": m1_ho_clean_sum,
            "M2_gaussian_mlp_5seeds": m2_ho_clean_sum,
            "M3_conditional_maf_5seeds": m3_ho_clean_sum,
            "M4_flow_ensemble": m4_ho_clean_sum,
            "ablation_M3_clean_trained": ab_clean_clean_sum,
            "ablation_M3_with_aux": ab_aux_clean_sum,
        },
        "heldout_noisy_seed3_2202": {
            "M0_prior_mean": m0_ho_summary,
            "M1_hist_gbr": m1_ho_noisy_sum,
            "M2_gaussian_mlp_5seeds": m2_ho_noisy_sum,
            "M3_conditional_maf_5seeds": m3_ho_noisy_sum,
            "M4_flow_ensemble": m4_ho_noisy_sum,
            "ablation_M3_clean_trained": ab_clean_noisy_sum,
            "ablation_M3_with_aux": ab_aux_noisy_sum,
        },
        "pit_histograms": {
            "NS_clean_heldout": ns_ho_pit,
            "M4_clean_heldout": m4_ho_clean_pit,
            "M4_noisy_seed3_heldout": m4_ho_noisy_pit,
        },
        "wilcoxon_holm_tests": {
            "chosen_model": chosen_id,
            "next_best_model": next_best_id,
            "clean_heldout_vs_next_best": wilcoxon_clean,
            "noisy_heldout_vs_next_best": wilcoxon_noisy,
            "clean_heldout_vs_M2": wilcoxon_vs_m2_clean,
        },
        "independent_level1_only_3529_D1": {
            "NS_baseline": l1_ns_sum,
            "deployed_clean": dep_l1_clean_sum,
            "deployed_noisy": dep_l1_noisy_sum,
        },
        "ood_reliability_K3a": {
            "mahalanobis_val_p95_threshold": float(ood.mahalanobis_threshold),
            "depth_log10_bounds": list(ood.depth_bounds),
            "noise_ratio_log10_bounds": list(ood.noise_ratio_bounds),
            "heldout_unchanged_9187": {
                **id_clean_stats,
                "range_flagged": int(ood_id_clean.range_flagged.sum()),
                "shape_flagged": int(ood_id_clean.shape_flagged.sum()),
            },
            "heldout_noisy_seed3_9187": {
                **id_noisy_stats,
                "range_flagged": int(ood_id_noisy.range_flagged.sum()),
                "shape_flagged": int(ood_id_noisy.shape_flagged.sum()),
            },
            "B1_noise_x3_2202": {
                **b1_stats,
                "range_flagged": int(ood_b1.range_flagged.sum()),
                "shape_flagged": int(ood_b1.shape_flagged.sum()),
            },
            "B2_depth_out_of_range_2202": {
                **b2_stats,
                "range_flagged": int(ood_b2.range_flagged.sum()),
                "shape_flagged": int(ood_b2.shape_flagged.sum()),
            },
            "B1_plus_B2_combined_4404": comb_stats,
            "score_quantiles": {
                "heldout_unchanged": [float(x) for x in np.quantile(ood_id_clean.combined_score, [0.1, 0.5, 0.9, 0.95, 0.99])],
                "heldout_noisy": [float(x) for x in np.quantile(ood_id_noisy.combined_score, [0.1, 0.5, 0.9, 0.95, 0.99])],
                "B1_noise_x3": [float(x) for x in np.quantile(ood_b1.combined_score, [0.01, 0.05, 0.1, 0.5, 0.9])],
                "B2_depth_out_of_range": [float(x) for x in np.quantile(ood_b2.combined_score, [0.01, 0.05, 0.1, 0.5, 0.9])],
            },
        },
        "example_case": example_case,
    }
    with open(os.path.join(evidence_dir, "heldout_evaluation.json"), "w", encoding="utf-8") as f:
        json.dump(heldout_report, f, indent=2)

    with track_run(f"FINAL-Evaluation-{chosen_id}", params={"deployed_model": chosen_id, "bundle_sha256": bundle_sha256},
                   tags={"stage": "final_evaluation"}):
        log_summary_metrics("heldout_clean", dep_clean_sum)
        log_summary_metrics("heldout_noisy", dep_noisy_sum)
        log_summary_metrics("level1_indep_clean", dep_l1_clean_sum)

    # --- 4. Single-core latency & optimisation subprocess (protocol section 7) -------------------------------
    log("Running single-core CPU latency & quantisation benchmark in isolated 1-thread subprocess...")
    env_single = dict(os.environ)
    env_single.update({
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "NUMEXPR_NUM_THREADS": "1",
    })
    lat_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "benchmark_latency.py")
    lat_out = os.path.join(evidence_dir, "latency_optimization.json")
    subprocess.run(
        [
            sys.executable,
            lat_script,
            "--data-dir", args.data_dir,
            "--checkpoints", deployed_pt_path,
            "--bundle", args.bundle_out,
            "--out", lat_out,
            "--n-latency", str(cfg["latency_benchmark"]["n_heldout_spectra"]),
            "--warmup", str(cfg["latency_benchmark"]["warmup_calls"]),
            "--samples", str(cfg["latency_benchmark"]["posterior_samples"]),
        ],
        env=env_single,
        check=True,
    )

    # --- 5. SHAP wavelength attribution on 300 held-out spectra (protocol section 8) -------------------------
    shap_cfg = cfg["shap_explainability"]
    n_shap = int(shap_cfg["n_heldout_spectra"])
    n_bg = int(shap_cfg["n_background_spectra"])
    log(f"Running SHAP PermutationExplainer on {n_shap} held-out spectra (background={n_bg}) on {dev}...")
    t_shap = time.perf_counter()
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
    shap_elapsed = round(time.perf_counter() - t_shap, 2)
    shap_json = {k: v for k, v in shap_res.items() if k != "raw_shap_values"}
    shap_json["runtime_seconds"] = shap_elapsed
    with open(os.path.join(evidence_dir, "shap_attribution.json"), "w", encoding="utf-8") as f:
        json.dump(shap_json, f, indent=2)
    log(f"SHAP attribution complete in {shap_elapsed:.1f} s.")

    log("All S3 protocol experiments completed successfully!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
