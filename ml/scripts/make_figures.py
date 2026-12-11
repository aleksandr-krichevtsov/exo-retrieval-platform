"""Generates all publication-ready figures in `docs/ml/figures/` directly from `docs/ml/evidence/*.json`."""
from __future__ import annotations

import argparse
import json
import os
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml import PARAMETERS  # noqa: E402
from exo_ml.explain import KNOWN_ABSORPTION_BANDS_UM  # noqa: E402

LABELS = {
    "temperature": "T [K]",
    "log_h2o": "log10(H2O)",
    "log_co2": "log10(CO2)",
    "log_ch4": "log10(CH4)",
    "log_co": "log10(CO)",
    "log_nh3": "log10(NH3)",
}


def load_json(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def make_all_figures(evidence_dir: str, figures_dir: str) -> None:
    os.makedirs(figures_dir, exist_ok=True)
    hpo = load_json(os.path.join(evidence_dir, "hpo_results.json"))
    val = load_json(os.path.join(evidence_dir, "validation_and_selection.json"))
    ho = load_json(os.path.join(evidence_dir, "heldout_evaluation.json"))
    lat = load_json(os.path.join(evidence_dir, "latency_optimization.json"))
    shap_d = load_json(os.path.join(evidence_dir, "shap_attribution.json"))

    plt.rcParams.update({"font.size": 9.5, "axes.grid": True, "grid.alpha": 0.25})

    # --- Figure 1: HPO & 5-seed learning curves --------------------------------------------------------------
    fig, axes = plt.subplots(1, 3, figsize=(14.5, 4.0))
    for label, key, color in [("M2 Gaussian MLP", "M2_trials", "#4e79a7"), ("M3 Conditional MAF", "M3_trials", "#e15759")]:
        trials = hpo[key]
        xs = [t["trial"] + 1 for t in trials]
        ys = [t["best_val_nll"] for t in trials]
        best_so_far = np.minimum.accumulate(ys)
        axes[0].scatter(xs, ys, color=color, alpha=0.65, s=28, label=f"{label} trials")
        axes[0].plot(xs, best_so_far, color=color, lw=2.0)
    axes[0].set_xlabel("Optuna TPE trial")
    axes[0].set_ylabel("Validation NLL (standardised targets)")
    axes[0].set_title("(a) Optuna Bayesian HPO")
    axes[0].legend(fontsize=8)

    for h in val["training_histories"]["M2_5seeds"]:
        eps = np.arange(1, len(h["val_nll"]) + 1)
        axes[1].plot(eps, h["train_nll"], color="#4e79a7", alpha=0.35, lw=1.0)
        axes[1].plot(eps, h["val_nll"], color="#1f4e78", alpha=0.8, lw=1.4)
    axes[1].plot([], [], color="#4e79a7", lw=1.2, label="Train NLL (5 seeds)")
    axes[1].plot([], [], color="#1f4e78", lw=1.6, label="Val NLL (5 seeds)")
    axes[1].set_xlabel("Epoch")
    axes[1].set_ylabel("Gaussian NLL")
    axes[1].set_title("(b) M2 Gaussian MLP learning curves")
    axes[1].legend(fontsize=8)

    for h in val["training_histories"]["M3_5seeds"]:
        eps = np.arange(1, len(h["val_nll"]) + 1)
        axes[2].plot(eps, h["train_nll"], color="#f28e2b", alpha=0.35, lw=1.0)
        axes[2].plot(eps, h["val_nll"], color="#c0392b", alpha=0.8, lw=1.4)
    axes[2].plot([], [], color="#f28e2b", lw=1.2, label="Train NLL (5 seeds)")
    axes[2].plot([], [], color="#c0392b", lw=1.6, label="Val NLL (5 seeds)")
    axes[2].set_xlabel("Epoch")
    axes[2].set_ylabel("Flow NLL")
    axes[2].set_title("(c) M3 Conditional MAF learning curves")
    axes[2].legend(fontsize=8)

    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig1_hpo_and_learning_curves.png"), dpi=160)
    plt.close(fig)

    # --- Figure 2: Model comparison on K2(a) (clean & noisy held-out) ----------------------------------------
    fig, axes = plt.subplots(1, 2, figsize=(14.0, 4.5), sharey=True)
    models_order = [
        ("M0 Prior-mean", "M0_prior_mean", "#9c9c9c"),
        ("M1 HistGBR", "M1_hist_gbr", "#76b7b2"),
        ("M2 Gaussian MLP", "M2_gaussian_mlp_5seeds", "#4e79a7"),
        ("M3 Cond. MAF", "M3_conditional_maf_5seeds", "#f28e2b"),
        ("M4 Flow Ensemble", "M4_flow_ensemble", "#e15759"),
        ("M3 + Aux (ablation)", "ablation_M3_with_aux", "#9467bd"),
    ]
    x = np.arange(len(PARAMETERS))
    width = 0.135
    for ax, split_key, title in [
        (axes[0], "heldout_clean_2202", "(a) Clean held-out spectra (2,202 with NS)"),
        (axes[1], "heldout_noisy_seed3_2202", "(b) Noisy held-out spectra (seed 3, D5c)"),
    ]:
        for idx, (m_label, m_key, col) in enumerate(models_order):
            pdata = ho[split_key][m_key]["parameters"]
            vals = [pdata[c]["k2a"] for c in PARAMETERS]
            err_lo = [pdata[c]["k2a"] - pdata[c]["k2a_ci95"][0] for c in PARAMETERS]
            err_hi = [pdata[c]["k2a_ci95"][1] - pdata[c]["k2a"] for c in PARAMETERS]
            ax.bar(x + (idx - 2.5) * width, vals, width=width, label=m_label, color=col,
                   yerr=[err_lo, err_hi], capsize=2, error_kw={"lw": 0.9})
        ax.axhline(1.0, color="#222222", ls="--", lw=1.2, label="H1 target (<= 1.0)")
        ax.axhline(0.5, color="#2ca02c", ls=":", lw=1.2, label="H1 stretch (<= 0.5)")
        ax.set_xticks(x)
        ax.set_xticklabels([LABELS[c] for c in PARAMETERS], rotation=18)
        ax.set_yscale("log")
        ax.set_title(title)
    axes[0].set_ylabel("K2(a) = |med(surr) - med(NS)| / sigma(NS) [log scale]")
    axes[1].legend(fontsize=8, loc="upper right", ncol=2)
    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig2_model_comparison_k2a.png"), dpi=160)
    plt.close(fig)

    # --- Figure 3: Calibration coverage & PIT histograms -----------------------------------------------------
    fig = plt.figure(figsize=(14.5, 6.8))
    gs = fig.add_gridspec(2, 6, height_ratios=[1.15, 1.0])
    ax_cov_clean = fig.add_subplot(gs[0, :3])
    ax_cov_noisy = fig.add_subplot(gs[0, 3:])

    dep_key = "M4_flow_ensemble" if ho["deployed_model_id"] == "M4" else "M3_conditional_maf_5seeds"
    ns_p = ho["heldout_clean_2202"]["NS_baseline_US_4_4"]["parameters"]
    dc_p = ho["heldout_clean_2202"][dep_key]["parameters"]
    dn_p = ho["heldout_noisy_seed3_2202"][dep_key]["parameters"]
    ab_p = ho["heldout_noisy_seed3_2202"]["ablation_M3_clean_trained"]["parameters"]

    ax_cov_clean.plot(x - 0.12, [ns_p[c]["cov68"] * 100 for c in PARAMETERS], "o-", color="#2c3e50", label="NS 68% (US-4.4)")
    ax_cov_clean.plot(x + 0.12, [dc_p[c]["cov68"] * 100 for c in PARAMETERS], "s--", color="#e15759", label=f"{ho['deployed_model_id']} 68%")
    ax_cov_clean.plot(x - 0.12, [ns_p[c]["cov95"] * 100 for c in PARAMETERS], "^-", color="#7f8c8d", label="NS 95% (US-4.4)")
    ax_cov_clean.plot(x + 0.12, [dc_p[c]["cov95"] * 100 for c in PARAMETERS], "d--", color="#f28e2b", label=f"{ho['deployed_model_id']} 95%")
    ax_cov_clean.set_xticks(x)
    ax_cov_clean.set_xticklabels([LABELS[c] for c in PARAMETERS])
    ax_cov_clean.set_ylim(45, 103)
    ax_cov_clean.set_ylabel("Empirical coverage [%]")
    ax_cov_clean.set_title("(a) Clean held-out coverage: Surrogate vs NS (D5c)")
    ax_cov_clean.legend(fontsize=8, ncol=2, loc="lower right")

    ax_cov_noisy.axhspan(63, 73, color="#2ca02c", alpha=0.14, label="Nominal 68% +/- 5 pp (H2)")
    ax_cov_noisy.axhspan(90, 100, color="#1f77b4", alpha=0.14, label="Nominal 95% +/- 5 pp (H2)")
    ax_cov_noisy.plot(x, [dn_p[c]["cov68"] * 100 for c in PARAMETERS], "s-", color="#e15759", lw=1.8, label=f"{ho['deployed_model_id']} 68% (noisy)")
    ax_cov_noisy.plot(x, [dn_p[c]["cov95"] * 100 for c in PARAMETERS], "d-", color="#1f77b4", lw=1.8, label=f"{ho['deployed_model_id']} 95% (noisy)")
    ax_cov_noisy.plot(x, [ab_p[c]["cov68"] * 100 for c in PARAMETERS], "x:", color="#8c564b", lw=1.3, label="Clean-trained ablation 68%")
    ax_cov_noisy.plot(x, [ab_p[c]["cov95"] * 100 for c in PARAMETERS], "+:", color="#9467bd", lw=1.3, label="Clean-trained ablation 95%")
    ax_cov_noisy.set_xticks(x)
    ax_cov_noisy.set_xticklabels([LABELS[c] for c in PARAMETERS])
    ax_cov_noisy.set_ylim(0, 105)
    ax_cov_noisy.set_title("(b) Noisy held-out coverage (seed 3): H2 check & D5 ablation")
    ax_cov_noisy.legend(fontsize=7.8, ncol=2, loc="center right")

    pit_noisy = ho["pit_histograms"]["M4_noisy_seed3_heldout"]
    edges = np.array(pit_noisy["bin_edges"])
    centres = 0.5 * (edges[:-1] + edges[1:])
    bw = edges[1] - edges[0]
    for j, code in enumerate(PARAMETERS):
        ax_p = fig.add_subplot(gs[1, j])
        dens = pit_noisy["parameters"][code]["density"]
        ax_p.bar(centres, dens, width=bw * 0.88, color="#4e79a7", alpha=0.8)
        ax_p.axhline(1.0, color="#c0392b", ls="--", lw=1.1)
        ax_p.set_xlim(0, 1)
        ax_p.set_ylim(0, 1.65)
        ax_p.set_title(f"PIT: {LABELS[code]}", fontsize=8.8)
        if j == 0:
            ax_p.set_ylabel("Density")
        ax_p.set_xlabel("u")

    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig3_calibration_and_pit.png"), dpi=160)
    plt.close(fig)

    # --- Figure 4: Example spectrum & 6-parameter posterior comparison vs NS ---------------------------------
    ex = ho["example_case"]
    wl = np.array(ex["wavelength_um"])
    ord_asc = np.argsort(wl)
    fig = plt.figure(figsize=(14.5, 6.2))
    gs4 = fig.add_gridspec(2, 4, width_ratios=[1.35, 1.0, 1.0, 1.0])
    ax_sp = fig.add_subplot(gs4[:, 0])
    ax_sp.errorbar(wl[ord_asc], np.array(ex["depth_noisy_seed3"])[ord_asc] * 100.0,
                   yerr=np.array(ex["depth_err"])[ord_asc] * 100.0, fmt=".", ms=4, color="#333333",
                   ecolor="#888888", elinewidth=0.9, label="Noisy observation (1-sigma)")
    ax_sp.plot(wl[ord_asc], np.array(ex["depth_clean"])[ord_asc] * 100.0, color="#e15759", lw=1.5, label="Forward-model spectrum")
    ax_sp.set_xlabel("Wavelength [um]")
    ax_sp.set_ylabel("Transit depth (Rp/Rs)^2 [%]")
    ax_sp.set_title(f"Held-out Planet_{ex['planet_id']} (52 Ariel bins)")
    ax_sp.legend(fontsize=8)

    surr_s = np.array(ex["surrogate_clean_samples_500"])
    ns_s = np.array(ex["ns_draws_500"])
    for j, code in enumerate(PARAMETERS):
        r, c = divmod(j, 3)
        ax_h = fig.add_subplot(gs4[r, c + 1])
        ax_h.hist(ns_s[:, j], bins=28, density=True, alpha=0.55, color="#4e79a7", label="Nested sampling")
        ax_h.hist(surr_s[:, j], bins=28, density=True, alpha=0.55, color="#e15759", label=f"Surrogate ({ho['deployed_model_id']})")
        ax_h.axvline(ex["true_params"][code], color="#111111", ls="--", lw=1.3, label="True value")
        ax_h.set_title(LABELS[code])
        if j == 0:
            ax_h.legend(fontsize=7.5)
    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig4_posterior_vs_ns_example.png"), dpi=160)
    plt.close(fig)

    # --- Figure 5: OOD detection rates & score quantiles -----------------------------------------------------
    ood_r = ho["ood_reliability_K3a"]
    fig, axes = plt.subplots(1, 2, figsize=(12.5, 4.2))
    cats = ["Held-out ID\n(unchanged, 9187)", "Held-out ID\n(noisy, 9187)", "B1: Noise x3\n(OOD, 2202)",
            "B2: Depth range\n(OOD, 2202)", "B1 + B2 combined\n(OOD, 4404)"]
    keys_o = ["heldout_unchanged_9187", "heldout_noisy_seed3_9187", "B1_noise_x3_2202",
              "B2_depth_out_of_range_2202", "B1_plus_B2_combined_4404"]
    rates = [ood_r[k]["rate"] * 100.0 for k in keys_o]
    cols = ["#4e79a7", "#76b7b2", "#f28e2b", "#e15759", "#c0392b"]
    bars = axes[0].bar(np.arange(len(cats)), rates, color=cols, width=0.58)
    axes[0].axhline(5.0, color="#2c3e50", ls="--", lw=1.1, label="Max ID false-flag target (5%)")
    axes[0].axhline(90.0, color="#2ca02c", ls=":", lw=1.3, label="Min OOD detection target (90%)")
    for b, v in zip(bars, rates):
        axes[0].text(b.get_x() + b.get_width() / 2, min(v + 2.2, 104), f"{v:.1f}%", ha="center", fontsize=8.5, fontweight="bold")
    axes[0].set_xticks(np.arange(len(cats)))
    axes[0].set_xticklabels(cats, fontsize=8.2)
    axes[0].set_ylim(0, 112)
    axes[0].set_ylabel("Share flagged out-of-distribution [%]")
    axes[0].set_title("(a) Reliability flag rates (H3 / K3a)")
    axes[0].legend(fontsize=8, loc="center right")

    sq = ood_r["score_quantiles"]
    q_labels = ["ID unchanged\n(p10/p50/p90)", "ID noisy\n(p10/p50/p90)", "B1 Noise x3\n(p10/p50/p90)", "B2 Depth OOD\n(p10/p50/p90)"]
    p10s = [sq["heldout_unchanged"][0], sq["heldout_noisy"][0], sq["B1_noise_x3"][2], sq["B2_depth_out_of_range"][2]]
    p50s = [sq["heldout_unchanged"][1], sq["heldout_noisy"][1], sq["B1_noise_x3"][3], sq["B2_depth_out_of_range"][3]]
    p90s = [sq["heldout_unchanged"][2], sq["heldout_noisy"][2], sq["B1_noise_x3"][4], sq["B2_depth_out_of_range"][4]]
    xp = np.arange(4)
    axes[1].errorbar(xp, p50s, yerr=[np.array(p50s) - np.array(p10s), np.array(p90s) - np.array(p50s)],
                     fmt="o", ms=7, lw=2.0, capsize=5, color="#c0392b", label="Median & [p10, p90] OOD score")
    axes[1].axhline(ood_r["mahalanobis_val_p95_threshold"], color="#2c3e50", ls="--", lw=1.4,
                    label=f"Val p95 threshold = {ood_r['mahalanobis_val_p95_threshold']:.2f}")
    axes[1].set_yscale("log")
    axes[1].set_xticks(xp)
    axes[1].set_xticklabels(q_labels, fontsize=8.5)
    axes[1].set_ylabel("Combined OOD score [log scale]")
    axes[1].set_title("(b) Separation of OOD score distributions")
    axes[1].legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig5_ood_detection.png"), dpi=160)
    plt.close(fig)

    # --- Figure 6: SHAP wavelength attribution across 52 bins ------------------------------------------------
    wl_asc = np.array(shap_d["wavelength_um_ascending"])
    fig, axes = plt.subplots(3, 2, figsize=(13.8, 7.8), sharex=True)
    band_colors = ["#f39c12", "#27ae60", "#8e44ad", "#2980b9"]
    for j, code in enumerate(PARAMETERS):
        ax = axes[j // 2, j % 2]
        vals = np.array(shap_d["mean_abs_shap_ascending"][code])
        share = vals / max(vals.sum(), 1e-12) * 100.0
        ax.plot(wl_asc, share, "o-", ms=3.2, lw=1.5, color="#1f4e78")
        for b_idx, (b_name, lo, hi) in enumerate(KNOWN_ABSORPTION_BANDS_UM.get(code, [])):
            ax.axvspan(lo, hi, color=band_colors[b_idx % len(band_colors)], alpha=0.16, label=b_name)
        ax.set_ylabel("Share of |SHAP| [%]")
        ax.set_title(f"{LABELS[code]} — wavelength attribution (300 held-out spectra)")
        ax.legend(fontsize=7.5, loc="upper right", ncol=2)
    axes[2, 0].set_xlabel("Wavelength [um]")
    axes[2, 1].set_xlabel("Wavelength [um]")
    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig6_shap_wavelength_attribution.png"), dpi=160)
    plt.close(fig)

    # --- Figure 7: Single-core latency & quantisation trade-off (Section 7 / H4) -----------------------------
    v_map = [
        ("PyTorch eager\n(baseline)", "pytorch_eager_baseline", "#7f8c8d"),
        ("PyTorch folded +\ndynamic int8", "pytorch_dynamic_int8", "#4e79a7"),
        ("Optimised NumPy\n(deployed fp32)", "numpy_folded_batched_runtime", "#2ca02c"),
        ("Optimised NumPy\n(int8 weights)", "numpy_int8_weight_quantised", "#f28e2b"),
    ]
    fig, axes = plt.subplots(1, 2, figsize=(12.2, 4.2))
    xv = np.arange(len(v_map))
    meds = [lat["variants"][k]["latency"]["median_ms"] for _, k, _ in v_map]
    p90s_l = [lat["variants"][k]["latency"]["p90_ms"] for _, k, _ in v_map]
    max_k2s = [lat["variants"][k]["k2a_clean_heldout"]["max_k2a"] for _, k, _ in v_map]
    colors_v = [c for _, _, c in v_map]

    axes[0].bar(xv - 0.16, meds, width=0.32, color=colors_v, label="Median latency [ms]")
    axes[0].bar(xv + 0.16, p90s_l, width=0.32, color=colors_v, alpha=0.55, label="90th percentile [ms]")
    axes[0].axhline(1000.0, color="#c0392b", ls="--", lw=1.3, label="H4 / NFR-1 target (1,000 ms)")
    axes[0].set_yscale("log")
    axes[0].set_ylim(90, 1400)
    axes[0].set_xticks(xv)
    axes[0].set_xticklabels([lbl for lbl, _, _ in v_map], fontsize=8.5)
    axes[0].set_ylabel("Latency per spectrum [ms]\n(2,000 samples + OOD, 1 thread)")
    axes[0].set_title("(a) Single-core CPU inference latency (H4)")
    axes[0].legend(fontsize=8)

    bars_k = axes[1].bar(xv, max_k2s, width=0.48, color=colors_v)
    for b, k_val, (_, key_v, _) in zip(bars_k, max_k2s, v_map):
        dk = lat["variants"][key_v]["delta_max_k2a_vs_eager"]
        axes[1].text(b.get_x() + b.get_width() / 2, k_val + 0.06, f"{k_val:.4f}\n({dk:+.4f})",
                     ha="center", fontsize=8.2)
    axes[1].set_xticks(xv)
    axes[1].set_xticklabels([lbl for lbl, _, _ in v_map], fontsize=8.5)
    axes[1].set_ylim(0, max(max_k2s) * 1.28)
    axes[1].set_ylabel("Worst-parameter held-out K2(a)")
    axes[1].set_title("(b) Accuracy impact of runtime optimisations")
    fig.tight_layout()
    fig.savefig(os.path.join(figures_dir, "fig7_latency_optimization.png"), dpi=160)
    plt.close(fig)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--docs-dir", default=os.path.join(os.path.dirname(__file__), "..", "..", "docs", "ml"))
    args = ap.parse_args(argv)
    make_all_figures(os.path.join(args.docs_dir, "evidence"), os.path.join(args.docs_dir, "figures"))
    print("Generated all 7 figures under", os.path.join(args.docs_dir, "figures"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
