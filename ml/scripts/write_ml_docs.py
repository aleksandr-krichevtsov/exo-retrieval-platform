"""Programmatically generates `docs/ml/README.md` and `docs/ml/model-card.md` (and refreshes
`docs/ml/evidence/mlflow-runs.txt` from the local MLflow store when it exists) from the saved experiment outputs.

Every measured value (metrics, counts, timings, hashes) is read from `docs/ml/evidence/*`, `docs/ml/data-manifest.json`,
`ml/configs/protocol.json` or the exported bundle; protocol settings, library versions and literature band positions
are part of the template. `--check` regenerates the text in memory and fails when the committed files differ
(run by `ml/scripts/check_model_sync.py` in the CI job `ml`).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DOCS = os.path.join(ROOT, "docs", "ml")
EV = os.path.join(DOCS, "evidence")
BUNDLE = os.path.join(ROOT, "services", "inference", "models", "surrogate-abc-v1.npz")

PARAMS = ["temperature", "log_h2o", "log_co2", "log_ch4", "log_co", "log_nh3"]
MOLECULES = PARAMS[1:]
UNITS = {
    "temperature": "K",
    "log_h2o": "dex",
    "log_co2": "dex",
    "log_ch4": "dex",
    "log_co": "dex",
    "log_nh3": "dex",
}
# Business Analysis section 1.3: our TauREx 3 nested-sampling trial took 14.3 min per simulated spectrum
# (4 parameters, 1 CPU core). Used only for the order-of-magnitude comparison in H4.
TAUREX_TRIAL_MINUTES = 14.3


def load(name: str) -> dict:
    with open(os.path.join(EV, name), encoding="utf-8") as f:
        return json.load(f)


def read_text(path: str) -> str:
    raw_b = open(path, "rb").read()
    if raw_b.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw_b.decode("utf-16")
    return raw_b.decode("utf-8-sig")


def export_mlflow_summary() -> None:
    """Rewrites `mlflow-runs.txt` from the local (git-ignored) MLflow SQLite store when it exists."""
    db_path = os.path.join(ROOT, "ml", "runs", "mlruns", "mlflow.db")
    if not os.path.isfile(db_path):
        return
    con = sqlite3.connect(db_path)
    rows = con.cursor().execute(
        """
        SELECT e.name, r.name, r.status,
               (SELECT value FROM latest_metrics m WHERE m.run_uuid = r.run_uuid AND m.key = 'best_val_nll'),
               (SELECT value FROM latest_metrics m WHERE m.run_uuid = r.run_uuid AND m.key = 'train_seconds')
        FROM runs r JOIN experiments e ON e.experiment_id = r.experiment_id
        ORDER BY r.start_time ASC
        """
    ).fetchall()
    con.close()
    lines = [
        f"MLflow local tracking store summary ({len(rows)} logged runs)",
        f"{'Experiment':22s} | {'Run name':32s} | {'Status':8s} | {'best_val_nll':12s} | {'train_s':8s}",
        "-" * 94,
    ]
    for exp_name, r_name, status, vnll, tsec in rows:
        vnll_s = f"{vnll:12.4f}" if vnll is not None else f"{'—':>12s}"
        tsec_s = f"{tsec:8.1f}" if tsec is not None else f"{'—':>8s}"
        lines.append(f"{exp_name:22s} | {r_name:32s} | {status:8s} | {vnll_s} | {tsec_s}")
    with open(os.path.join(EV, "mlflow-runs.txt"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")


def mlflow_run_count() -> int:
    first = read_text(os.path.join(EV, "mlflow-runs.txt")).splitlines()[0]
    m = re.search(r"\((\d+) logged runs\)", first)
    if not m:
        raise SystemExit("FAIL: cannot read the run count from docs/ml/evidence/mlflow-runs.txt")
    return int(m.group(1))


def coverage_evidence(name: str) -> tuple[int, str]:
    """Returns (number of tests run, TOTAL coverage) from a saved `unittest` + `coverage report` evidence file."""
    text = read_text(os.path.join(EV, name))
    ran = re.search(r"Ran (\d+) tests?", text)
    total = [ln.split()[-1] for ln in text.splitlines() if ln.strip().startswith("TOTAL")]
    if not ran or not total:
        raise SystemExit(f"FAIL: docs/ml/evidence/{name} must contain the 'Ran N tests' line and the TOTAL row")
    return int(ran.group(1)), total[-1].replace("%", " %")


def fmt_ci(val: float, ci: list, digits: int = 3, scale: float = 1.0) -> str:
    return f"{val * scale:.{digits}f} [{ci[0] * scale:.{digits}f}, {ci[1] * scale:.{digits}f}]"


def k2_range(pdict: dict, params=MOLECULES) -> str:
    vals = [pdict[p]["k2a"] for p in params]
    return f"{min(vals):.3f}–{max(vals):.3f}"


def pct_range(pdict: dict, key: str, sep: str = "–") -> str:
    vals = [pdict[p][key] * 100 for p in PARAMS]
    return f"{min(vals):.1f}{sep}{max(vals):.1f} %"


def max_err_pp(pdict: dict, key: str, nominal: float) -> float:
    return max(abs(pdict[p][key] * 100 - nominal) for p in PARAMS)


def count_le(pdict: dict, limit: float = 1.0, params=PARAMS) -> int:
    return sum(1 for p in params if pdict[p]["k2a"] <= limit)


def count_h2(pdict: dict) -> int:
    return sum(1 for p in PARAMS if 63.0 <= pdict[p]["cov68"] * 100 <= 73.0 and 90.0 <= pdict[p]["cov95"] * 100 <= 100.0)


def pct(x: float, d: int = 2) -> str:
    return f"{x * 100:.{d}f} %"


def build_texts() -> tuple[str, str]:
    hpo = load("hpo_results.json")
    val = load("validation_and_selection.json")
    ho = load("heldout_evaluation.json")
    lat = load("latency_optimization.json")
    shap_d = load("shap_attribution.json")
    with open(os.path.join(DOCS, "data-manifest.json"), encoding="utf-8") as f:
        man = json.load(f)
    with open(os.path.join(ROOT, "ml", "configs", "protocol.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    with np.load(BUNDLE, allow_pickle=False) as z:
        bundle_meta = json.loads(str(z["metadata_json"]))

    n_mlflow_runs = mlflow_run_count()
    n_ml_tests, cov_ml = coverage_evidence("coverage-ml.txt")
    n_inf_tests, cov_inf = coverage_evidence("coverage-inference.txt")
    plat = re.search(r"Passed: (\d+)\s+Failed: (\d+)", read_text(os.path.join(EV, "platform-surrogate-check.txt")))
    if not plat:
        raise SystemExit("FAIL: docs/ml/evidence/platform-surrogate-check.txt has no 'Passed: N  Failed: M' line")
    plat_pass, plat_fail = int(plat.group(1)), int(plat.group(2))

    sel = val["selection_rule_result"]
    eb = val["exported_bundle"]
    ood = ho["ood_reliability_K3a"]
    lv = lat["variants"]
    seeds = cfg["seeds"]
    ft = cfg["full_training"]
    m1c = cfg["m1_hist_gbr"]

    # --- dataset counts (data-manifest.json) ---
    sp = man["splits"]
    cl = man["cleaning"]
    n_l2 = int(cl["level2"]["kept"])
    n_l1o = int(cl["level1_only"]["kept"])
    n_total = n_l2 + n_l1o
    n_ns = sum(int(sp[k]["with_retrieval"]) for k in ("train", "val", "heldout", "level1_only"))
    n_l1_indep = int(sp["level1_only"]["with_retrieval_config_not_in_train"])
    n_rm_l2 = int(sp["excluded_by_cleaning"]["level2"])
    n_rm_l1 = int(sp["excluded_by_cleaning"]["level1_only"])
    tr_n, tr_c = int(sp["train"]["instances"]), int(sp["train"]["configurations"])
    va_n, va_c, va_ns = int(sp["val"]["instances"]), int(sp["val"]["configurations"]), int(sp["val"]["with_retrieval"])
    ho_n, ho_c, ho_ns = int(sp["heldout"]["instances"]), int(sp["heldout"]["configurations"]), int(sp["heldout"]["with_retrieval"])

    # --- held-out evaluation summaries ---
    hc = ho["heldout_clean_2202"]
    hn = ho["heldout_noisy_seed3_2202"]
    m4c = hc["M4_flow_ensemble"]["parameters"]
    m4n = hn["M4_flow_ensemble"]["parameters"]
    auxc = hc["ablation_M3_with_aux"]["parameters"]
    auxn = hn["ablation_M3_with_aux"]["parameters"]
    ablc = hc["ablation_M3_clean_trained"]
    abln = hn["ablation_M3_clean_trained"]
    nsc = hc["NS_baseline_US_4_4"]["parameters"]
    l1 = ho["independent_level1_only_3529_D1"]
    l1c = l1["deployed_clean"]["parameters"]
    l1n = l1["deployed_noisy"]["parameters"]
    l1ns = l1["NS_baseline"]["parameters"]

    T = "temperature"
    m4c_mol, m4n_mol = k2_range(m4c), k2_range(m4n)
    auxc_mol, auxn_mol = k2_range(auxc), k2_range(auxn)
    l1c_mol, l1n_mol = k2_range(l1c), k2_range(l1n)
    l1c_mol_max = max(l1c[p]["k2a"] for p in MOLECULES)
    l1n_mol_max = max(l1n[p]["k2a"] for p in MOLECULES)
    m4c_T, m4n_T = m4c[T]["k2a"], m4n[T]["k2a"]
    m4c_Tmae, m4n_Tmae = m4c[T]["mae"], m4n[T]["mae"]
    auxc_T, auxn_T = auxc[T]["k2a"], auxn[T]["k2a"]
    auxc_Tmae, auxn_Tmae = auxc[T]["mae"], auxn[T]["mae"]
    ns_Tmae = nsc[T]["mae"]
    ablc_T, ablc_Tmae = ablc["parameters"][T]["k2a"], ablc["parameters"][T]["mae"]
    auxc_Tcov68, auxc_Tcov95 = auxc[T]["cov68"] * 100, auxc[T]["cov95"] * 100
    n_pass_m4 = count_le(m4c)
    n_pass_m4_mol = count_le(m4c, params=MOLECULES)
    n_pass_aux_c, n_pass_aux_n = count_le(auxc), count_le(auxn)
    m4c_per_mol = ", ".join(f"`{p}` `{m4c[p]['k2a']:.3f}`" for p in sorted(MOLECULES, key=lambda q: m4c[q]["k2a"]))

    cov68n, cov95n = pct_range(m4n, "cov68"), pct_range(m4n, "cov95")
    cov68n_sp, cov95n_sp = pct_range(m4n, "cov68", " % – "), pct_range(m4n, "cov95", " % – ")
    err68, err95 = max_err_pp(m4n, "cov68", 68.0), max_err_pp(m4n, "cov95", 95.0)
    n_h2 = count_h2(m4n)
    l1_cov68n, l1_cov95n = pct_range(l1n, "cov68"), pct_range(l1n, "cov95")
    l1_cov68n_sp, l1_cov95n_sp = pct_range(l1n, "cov68", " % – "), pct_range(l1n, "cov95", " % – ")
    n_h2_l1 = count_h2(l1n)
    m4c_cov68, nsc_cov68 = pct_range(m4c, "cov68"), pct_range(nsc, "cov68")
    abl_cov95n = pct_range(abln["parameters"], "cov95")
    abl_nll_c, abl_nll_n = ablc["nll"], abln["nll"]
    abl_Tmae_c = ablc["parameters"][T]["mae"]

    # --- OOD ---
    o_id, o_idn = ood["heldout_unchanged_9187"], ood["heldout_noisy_seed3_9187"]
    o_b1, o_b2, o_comb = ood["B1_noise_x3_2202"], ood["B2_depth_out_of_range_2202"], ood["B1_plus_B2_combined_4404"]
    tau = ood["mahalanobis_val_p95_threshold"]

    # --- validation selection ---
    c_m2, c_m3 = val["candidates"][0], val["candidates"][1]
    d_m2_m4 = c_m2["val_nll"] - sel["val_nll"]
    d_m3_m4 = c_m3["val_nll"] - sel["val_nll"]
    rel_m3 = abs(d_m3_m4) / abs(sel["val_nll"]) * 100
    min_cov95_rule = cfg["model_selection_rule"]["min_val_cov95_all_params"] * 100
    tie_tol = cfg["model_selection_rule"]["tie_relative_nll_tolerance"] * 100

    # --- Wilcoxon ---
    wrows = ho["wilcoxon_holm_tests"]["clean_heldout_vs_next_best"]
    max_p_holm = max(r["p_holm"] for r in wrows)
    n_sig_red = sum(1 for r in wrows if r["significant_alpha_0_05"] and r["mean_diff"] < 0)
    p_mant, p_exp = f"{max_p_holm:.2e}".split("e")
    p_tex = f"{float(p_mant):.2f} \\times 10^{{{int(p_exp)}}}"
    wdiff = [abs(r["mean_diff"]) for r in wrows]
    w_lo, w_hi = min(wdiff), max(wdiff)
    wrel = [abs(r["mean_diff"]) / r["mean_k2a_other"] * 100 for r in wrows]
    sig_scope = "**every parameter**" if n_sig_red == len(PARAMS) else f"**{n_sig_red} of {len(PARAMS)} parameters**"

    # --- latency ---
    dep = lv["numpy_folded_batched_runtime"]
    eag = lv["pytorch_eager_baseline"]
    q8 = lv["pytorch_dynamic_int8"]
    w8 = lv["numpy_int8_weight_quantised"]
    med = dep["latency"]["median_ms"]
    budget_x = 1000.0 / med
    taurex_x = TAUREX_TRIAL_MINUTES * 60_000.0 / med
    k1_min = 1000 * med / 1000.0 / 60.0
    dep_delta = max(abs(dep["delta_mean_k2a_vs_eager"]), abs(dep["delta_max_k2a_vs_eager"]))
    delta_bound = "10^{-6}" if dep_delta < 1e-6 else f"{dep_delta:.1e}"
    fp32_b = lat["protocol"]["fp32_linear_weight_bytes"]
    int8_b = lat["protocol"]["int8_linear_weight_bytes_approx"]
    w_ratio = fp32_b / int8_b
    bundle_mib = eb["bytes"] / 2**20
    mc_diff = abs(hc["M4_flow_ensemble"]["max_k2a"] - eag["k2a_clean_heldout"]["max_k2a"])

    # --- protocol / HPO ---
    n_m2_trials, n_m3_trials = len(hpo["M2_trials"]), len(hpo["M3_trials"])
    m2_bp = hpo["M2_best_params"]
    m3_bp = hpo["M3_best_params"]
    n_seeds = len(seeds["training_seeds_5"])
    seed_lo, seed_hi = seeds["training_seeds_5"][0], seeds["training_seeds_5"][-1]
    n_flows = int(bundle_meta.get("n_flows", n_seeds))
    samples = int(ft["posterior_samples_eval"])
    per_flow = samples // n_flows
    n_boot = int(ft["bootstrap_resamples"])
    trained_date = str(bundle_meta.get("trained_at_utc", ""))[:10]
    ex_planet = ho["example_case"]["planet_id"]

    # --- tables ---
    def model_lines(split: dict) -> str:
        rows = [
            ("M0 Prior-mean", "M0_prior_mean"),
            ("M1 HistGBR (quantile trees)", "M1_hist_gbr"),
            (f"M2 Gaussian MLP ({n_seeds} seeds)", "M2_gaussian_mlp_5seeds"),
            (f"M3 Conditional MAF ({n_seeds} seeds)", "M3_conditional_maf_5seeds"),
            (f"**M4 Flow Ensemble ({n_flows} flows, deployed)**", "M4_flow_ensemble"),
            ("Ablation: M3 clean-trained (D5a)", "ablation_M3_clean_trained"),
            ("Ablation: M3 + 9 aux features (§3)", "ablation_M3_with_aux"),
        ]
        out = []
        for label, key in rows:
            sdict = split[key]
            nll_s = f"{sdict['nll']:.3f}" if sdict["nll"] is not None else "—"
            cells = [f"{sdict['parameters'][p]['k2a']:.3f}" for p in PARAMS]
            out.append(f"| {label} | {nll_s} | " + " | ".join(cells) + " |")
        return "\n".join(out)

    k2a_clean_block = model_lines(hc)
    k2a_noisy_block = model_lines(hn)

    detail_lines = []
    for p in PARAMS:
        mc, mn, nc, ac = m4c[p], m4n[p], nsc[p], abln["parameters"][p]
        d_mae = 2 if p == T else 3
        detail_lines.append(
            f"| `{p}` ({UNITS[p]}) "
            f"| {fmt_ci(mc['k2a'], mc['k2a_ci95'], 3)} "
            f"| {fmt_ci(mn['k2a'], mn['k2a_ci95'], 3)} "
            f"| {mc['cov68']*100:.1f}% (NS: {nc['cov68']*100:.1f}%) "
            f"| **{mn['cov68']*100:.1f}%** [{mn['cov68_ci95'][0]*100:.1f}, {mn['cov68_ci95'][1]*100:.1f}] "
            f"| **{mn['cov95']*100:.1f}%** [{mn['cov95_ci95'][0]*100:.1f}, {mn['cov95_ci95'][1]*100:.1f}] "
            f"| {ac['cov95']*100:.1f}% "
            f"| {mn['mae']:.{d_mae}f} / {mn['rmse']:.{d_mae}f} |"
        )
    detail_block = "\n".join(detail_lines)

    wilc_block = "\n".join(
        f"| `{r['parameter']}` | {r['mean_k2a_chosen']:.4f} | {r['mean_k2a_other']:.4f} "
        f"| {r['mean_diff']:+.4f} | {r['statistic']:.0f} | {r['p_raw']:.2e} | **{r['p_holm']:.2e}** | {'Yes' if r['significant_alpha_0_05'] else 'No'} |"
        for r in wrows
    )

    l1_lines = []
    for p in PARAMS:
        d_mae = 2 if p == T else 3
        l1_lines.append(
            f"| `{p}` | {l1c[p]['k2a']:.3f} | {l1n[p]['k2a']:.3f} "
            f"| {l1c[p]['cov68']*100:.1f}% (NS: {l1ns[p]['cov68']*100:.1f}%) "
            f"| {l1n[p]['cov68']*100:.1f}% | {l1n[p]['cov95']*100:.1f}% "
            f"| {l1n[p]['mae']:.{d_mae}f} / {l1n[p]['rmse']:.{d_mae}f} |"
        )
    l1_block = "\n".join(l1_lines)

    lat_rows = [
        ("PyTorch eager (baseline)", "pytorch_eager_baseline", f"Unfolded masks multiplied per step; context repeated across {samples:,} samples"),
        ("**Optimised NumPy (deployed)**", "numpy_folded_batched_runtime", "Folded masks, hoisted context encoder/projections, 2-row active head slicing, no PyTorch"),
        ("PyTorch folded + dynamic int8", "pytorch_dynamic_int8", "`FoldedConditionalMAF` + `torch.ao.quantization.quantize_dynamic` (`qint8` `nn.Linear`)"),
        ("Optimised NumPy (int8 weights)", "numpy_int8_weight_quantised",
         f"Symmetric per-channel int8 weight storage (~{w_ratio:.0f}× smaller linear weights: {fp32_b/1e6:.1f} MB → {int8_b/1e6:.2f} MB)"),
    ]
    lat_lines = []
    for name, key, note in lat_rows:
        v = lv[key]
        lt = v["latency"]
        k2 = v["k2a_clean_heldout"]
        lat_lines.append(
            f"| {name} | {lt['median_ms']:.2f} ms | {lt['p90_ms']:.2f} ms | {v['speedup_vs_eager']:.2f}× "
            f"| {k2['mean_k2a']:.4f} ({v['delta_mean_k2a_vs_eager']:+.4f}) "
            f"| {k2['max_k2a']:.4f} ({v['delta_max_k2a_vs_eager']:+.4f}) | {note} |"
        )
    lat_block = "\n".join(lat_lines)

    shap_lines = []
    for p in PARAMS:
        top1 = shap_d["top_5_bins"][p][0]
        bands = ", ".join(
            f"{b['band']} ({b['attribution_share']*100:.1f}%, peak {b['peak_wavelength_um']} µm)"
            for b in shap_d["known_band_alignment"][p]
        )
        shap_lines.append(f"| `{p}` | {top1['wavelength_um']:.4f} µm ({top1['share_of_total']*100:.1f}%) | {bands} |")
    shap_block = "\n".join(shap_lines)
    band = {p: {b["band"]: b for b in shap_d["known_band_alignment"][p]} for p in PARAMS}
    top = {p: shap_d["top_5_bins"][p][0] for p in PARAMS}

    def bs(p, label):
        return f"{band[p][label]['attribution_share'] * 100:.1f} %"
    n_shap, n_bg = shap_d["n_eval_spectra"], shap_d["n_background_spectra"]

    readme = rf"""# Machine Learning — Neural Surrogate for Exoplanet Atmospheric Retrieval (Criterion 10)

**Status:** implemented, trained on GPU, evaluated once on locked held-out and independent splits, integrated into `services/inference` (`MODEL_BACKEND=surrogate`) and covered by automated CI gates · **Date:** 9 December 2026 · **Deployed artifact:** `services/inference/models/surrogate-abc-v1.npz` (`{eb['software_version']}`, SHA-256 `{eb['sha256']}`).

This document reports the pre-registered comparative study of neural posterior estimation (NPE) against classical nested-sampling Bayesian retrieval on the **Atmospheric Big Challenge (ABC)** database ([Changeat & Yip 2023](https://doi.org/10.1093/rasti/rzad001); Zenodo [6770103](https://doi.org/10.5281/zenodo.6770103), CC BY 4.0) and shows how every requirement of the Machine Learning rubric, the Business Analysis (KPIs K1–K3, US-1.1, US-2.1, US-4.1–US-4.4, NFR-1) and the topic application is met and verified.

---

## 1. Claimed → where → how to check

### Minimum requirements (grade 5)

| Rubric requirement | Claimed & where in the repository | How to check |
|---|---|---|
| Modern ML method (Scikit-learn / PyTorch) | PyTorch 2.6 Conditional Masked Autoregressive Flow (`ml/exo_ml/flows.py`), Residual Gaussian MLP (`ml/exo_ml/models.py`) and Scikit-learn 1.9 `HistGradientBoostingRegressor` quantile trees (`ml/exo_ml/models.py`) | `ml/exo_ml/flows.py`, `ml/exo_ml/models.py` |
| Described dataset ≥ 1,000 records, train/val/test splits, source justified | **{n_total:,}** cleaned ABC transit spectra ({n_l2:,} Level-2 + {n_l1o:,} `level1_only`, 52 Ariel wavelength bins 0.55–7.28 µm, 6 atmospheric parameters, {n_ns:,} with MultiNest nested-sampling posteriors); leakage-free split by star–planet configuration (`train` {tr_n:,} / `val` {va_n:,} / `heldout` {ho_n:,} + independent `level1_only` {n_l1_indep:,}); SHA-256 manifest in [data-manifest.json](data-manifest.json) and audit in [data.md](data.md) | Read [data.md](data.md) and [data-manifest.json](data-manifest.json) |
| Data cleaning, scaling, feature extraction documented & justified by impact | Physical cleaning ({n_rm_l2} Level-2 and {n_rm_l1} Level-1 unphysical spectra removed); 106-D domain-specific representation (52 self-normalised shape bins + 2 log10 scale scalars + 52 log10 relative-noise bins) + training `FeatureScaler` (`ml/exo_ml/features.py`); impact measured via two ablations (dynamic noise augmentation lifts noisy 95 % coverage from `{abl_cov95n}` to `{cov95n}`; adding 9 stellar/planetary values drops temperature K2(a) from `{m4c_T:.3f}` to `{auxc_T:.3f}`). The cleaning removes unphysical simulations by definition, and the 106-D representation was chosen by design (§3.1); neither was ablated separately | [§3 Preprocessing & ablations](#3-preprocessing-feature-extraction-and-ablations); `ml/exo_ml/features.py` |
| Train model, explain hyperparameters, evaluate with suitable metrics & learning curves | Five models M0–M4 compared on identical splits across {n_seeds} training seeds with {n_boot:,}-resample 95 % bootstrap CIs: K2(a) agreement vs nested sampling, 68 % & 95 % credible-interval coverage, PIT histograms, analytical NLL, MAE, RMSE, paired Wilcoxon signed-rank test with Holm correction, and {n_seeds}-seed learning curves ([figures/fig1_hpo_and_learning_curves.png](figures/fig1_hpo_and_learning_curves.png)) | [§4–§5 Models, HPO & evaluation](#4-models-hyperparameter-optimisation-and-model-selection); [evidence/heldout_evaluation.json](evidence/heldout_evaluation.json) |
| Interface to interact with the trained model (CLI, API, web app) | 1) CLI: `python -m exo_ml.cli predict` (`ml/exo_ml/cli.py`); 2) Production FastAPI service: `POST /infer` & `GET /model` (`services/inference/surrogate_backend.py`, `MODEL_BACKEND=surrogate`); 3) Standalone interactive web demo: `python ml/scripts/demo_app.py`; 4) Full microservices platform (`db/scripts/load-abc-model.sh`, `MODEL_BACKEND=surrogate`): end-to-end check `ml/scripts/platform_surrogate_check.sh` — upload through the gateway, job over RabbitMQ, result with 6 parameters and provenance in the registry ({plat_pass} passed, {plat_fail} failed, [evidence/platform-surrogate-check.txt](evidence/platform-surrogate-check.txt)) | Run `cd ml && python -m exo_ml.cli predict --bundle ../services/inference/models/surrogate-abc-v1.npz --input ../docs/ml/examples/abc_heldout_planet_{ex_planet}.csv` |
| Structured logging of model input/output & runtime exception handling | JSON log lines: `ml/exo_ml/cli.py` per prediction; `services/inference/service.py` one line per model run for both entry points (RabbitMQ worker and HTTP API) with input SHA-256, bin count, requested parameters, `softwareVersion`, duration, OOD score and flag and the returned medians (over RabbitMQ the line carries the correlation ID, which the worker's `inference completed` line links to the job ID; [evidence/platform-surrogate-check.txt](evidence/platform-surrogate-check.txt) ends with both lines of one job); explicit `ValueError` / `FileNotFoundError` handling; HTTP 400 for input the model rejects, 411/413/500/503 otherwise | `ml/tests/test_flows_models_cli.py`; `services/inference/test_api.py`, `test_model_backend.py` |
| Git repository with commit history, reproducible installation & launch instructions | Public GitHub repository; bounded training environment specs (`ml/requirements.txt`), exact production pins (`services/inference/requirements.txt`), fixed protocol configuration (`ml/configs/protocol.json`); step-by-step reproduction guide in [§10 Reproducibility & usage](#10-reproducibility-and-usage-guide) | [§10 Reproducibility & usage](#10-reproducibility-and-usage-guide) |
| Report covering dataset, architecture, preprocessing & usage | This report (`docs/ml/README.md`), dataset audit ([data.md](data.md)) and model card ([model-card.md](model-card.md)) | Read `docs/ml/` |

### Maximum requirements (grade 10)

| Rubric requirement | Claimed & where in the repository | How to check |
|---|---|---|
| Deploy as web service / interactive app running predictions & showing evaluation metrics | Production FastAPI service (`services/inference`, `MODEL_BACKEND=surrogate`) + standalone interactive FastAPI web application (`ml/scripts/demo_app.py`) serving live {samples:,}-sample retrievals, OOD reliability badges, evaluation tables and diagnostic plots | `python ml/scripts/demo_app.py --port 8501` → open `http://127.0.0.1:8501`; unit test `ml/tests/test_demo_app.py` |
| Hyperparameter optimisation & multi-model comparison justifying final choice | Bayesian TPE via Optuna 5.1 (`ml/scripts/run_experiments.py`, search space in `ml/configs/protocol.json`: {n_m2_trials} trials for M2, {n_m3_trials} trials for M3); comparison of M0, M1, M2, M3, M4; pre-registered validation selection rule chose **{sel['model_id']}** (`val_nll = {sel['val_nll']:.4f}`, `min_cov95 = {sel['min_cov95']*100:.1f} %`) | [evidence/hpo_results.json](evidence/hpo_results.json), [evidence/validation_and_selection.json](evidence/validation_and_selection.json) |
| Experiment tracking (MLflow) to log runs, learning curves & compare runs | Local MLflow SQLite tracking store (`ml/exo_ml/tracking.py`) recording **{n_mlflow_runs} runs** (`exo-abc-hpo` and `exo-abc-surrogate`) with hyperparameters, epoch-by-epoch `train_nll`/`val_nll` and summary metrics | [evidence/mlflow-runs.txt](evidence/mlflow-runs.txt) (run list exported from the store); the store itself is local and git-ignored — on the training machine: `mlflow ui --backend-store-uri sqlite:///ml/runs/mlruns/mlflow.db` |
| Automated testing & CI/CD pipeline with synchronised model and code versions | `.github/workflows/ci.yml` job `ml` (`pyflakes`, unit & integration tests with coverage gate `≥ 80 %`, and `ml/scripts/check_model_sync.py` verifying SHA-256 & `software_version` parity across the `.npz` bundle, evidence JSON, SQL seed and `SurrogateBackend`, and that `db/seeds/01_abc_surrogate.sql`, this report and the model card equal the text regenerated from the evidence) + job `python` (`services/inference` coverage `≥ 80 %`, `pip-audit`) blocking `images` build/push to GHCR | `python ml/scripts/check_model_sync.py`; `.github/workflows/ci.yml` |
| Inference optimisation (folding, batching, int8 quantisation) with before/after timing | Single-core benchmark (`ml/scripts/benchmark_latency.py`, `OMP_NUM_THREADS=1`, {lat['protocol']['n_heldout_latency_spectra']} held-out spectra, {samples:,} samples + OOD): PyTorch eager **{eag['latency']['median_ms']:.1f} ms** → deployed folded-mask hoisted-context NumPy **{med:.1f} ms** (**{dep['speedup_vs_eager']:.2f}×**, $|\Delta\text{{K2a}}| < {delta_bound}$, zero PyTorch in Docker) → PyTorch dynamic int8 **{q8['latency']['median_ms']:.1f} ms** (**{q8['speedup_vs_eager']:.2f}×**) & NumPy int8 weights **{w8['latency']['median_ms']:.1f} ms** ({w_ratio:.0f}× linear weight compression) | [§7 Inference cost & optimisation](#7-inference-cost-h4-and-runtime-optimisation); [evidence/latency_optimization.json](evidence/latency_optimization.json) |
| Feature-importance / SHAP explanations + data bias & ethical ML note | `shap.PermutationExplainer` over **{n_shap} held-out spectra** × 52 wavelength bins (`ml/exo_ml/explain.py`), with the attribution of each parameter compared with the absorption-band windows of its molecule (§8: clear for $\mathrm{{CO_2}}$, $\mathrm{{CH_4}}$, $\mathrm{{CO}}$ and $\mathrm{{H_2O}}$, least specific for $\mathrm{{NH_3}}$); bias & ethics analysis in [§9](#9-data-bias-ethical-considerations-and-limitations) and [model-card.md](model-card.md) | [figures/fig6_shap_wavelength_attribution.png](figures/fig6_shap_wavelength_attribution.png); [evidence/shap_attribution.json](evidence/shap_attribution.json) |
| Unit & integration tests with ≥ 70 % coverage + attached evidence | `exo_ml`: **{n_ml_tests} tests, {cov_ml} statement+branch coverage** (`ml/.coveragerc` gate `80 %`); `services/inference`: **{n_inf_tests} tests, {cov_inf} statement+branch coverage** (`services/inference/.coveragerc` gate `80 %`) *(10 Dec hash-locked release-manifest snapshot; current suites after S4/S5/S7/S8 additions: 14 `exo_ml` + 5 exporter tests at 92 %, 94 `services/inference` tests at 93 %)* | [evidence/coverage-ml.txt](evidence/coverage-ml.txt), [evidence/coverage-inference.txt](evidence/coverage-inference.txt); `cd ml && python -m coverage run -m unittest discover -s tests && python -m coverage report` |
| Meaningful visualisations & working demo app | Seven diagnostic figures in [`docs/ml/figures/`](figures/) generated from JSON evidence by `ml/scripts/make_figures.py`, embedded below and served in `ml/scripts/demo_app.py` | Inspect [`docs/ml/figures/`](figures/) |
| Compare multiple ML approaches, analyse differences & future directions | Comparison across 5 model families + 2 physical ablations, statistical testing, scale-height degeneracy analysis and concrete roadmap | [§5–§9](#5-held-out-and-independent-set-evaluation) |

### Penalty checklist

| Rubric penalty category | How it is prevented |
|---|---|
| Model fails to train or produce valid predictions (−2) | All 5 models train with fixed seeds (seeded, not bit-deterministic on GPU); `SurrogateBackend` and `check_prediction` enforce finite ordered credible intervals (`ci95_low ≤ ci68_low ≤ median ≤ ci68_high ≤ ci95_high`) and non-negative OOD scores on every call |
| No dataset description or missing metrics (−1) | Complete SHA-256 audit in [data.md](data.md) and per-parameter bootstrap CIs in [evidence/heldout_evaluation.json](evidence/heldout_evaluation.json) |
| Missing documentation / API docs (−1) | OpenAPI specification (`services/inference`), CLI `--help`, [data.md](data.md), [model-card.md](model-card.md) and this report |
| Outdated or unsupported frameworks (−1) | Training environment: Python 3.12, PyTorch 2.6, Scikit-learn 1.9, Optuna 5.1, MLflow 3.18, SHAP 0.54; the test suites also pass on Python 3.13 with the current releases of the bounded ranges (coverage evidence); the deployed runtime needs only NumPy 2.5 and FastAPI 0.165. `pip-audit` (0 vulnerabilities, CI job `python`) audits the exact production pins of the deployed runtime (`services/inference/requirements.txt`); `ml/requirements.txt` holds bounded version ranges for the offline training environment, which is not deployed |
| No consideration of data bias or explainability (−1) | SHAP 52-bin spectroscopy alignment ([§8](#8-explainability-shap-wavelength-bin-attribution)) + synthetic-to-real bias & ethical safeguards ([§9](#9-data-bias-ethical-considerations-and-limitations), [model-card.md](model-card.md)) |
| Static or hardcoded outputs instead of real predictions (−2) | Real autoregressive flow transformation over {samples:,} base draws conditioned on the input spectrum (the NumPy runtime of `exo_ml.export` matches PyTorch to `< 1e-5` in `test_flow_invertibility_exact_jacobian_and_numpy_parity`; `SurrogateBackend` matches the offline bundle medians to `1e-3` in `ml/scripts/check_model_sync.py`) |
| Poorly structured or non-modular code (−1) | Modular `exo_ml` package (`abc_data`, `splits`, `features`, `flows`, `models`, `metrics`, `ood`, `export`, `explain`, `tracking`, `telemetry`, `cli`), `pyflakes` clean |
| Coverage < 70 % (−1) | **{cov_ml}** on `exo_ml` and **{cov_inf}** on `services/inference`, enforced by CI gates at `80 %` |

---

## 2. Research question, pre-registered hypotheses and summary of verdicts

The experiment protocol was fixed on **5 December 2026** before any model was trained or evaluated on the held-out split (amendments approved by the student on 8 December 2026, before training).

| ID | Protocol (5.12) → what was done | Reason |
|---|---|---|
| D1 | K3(b) on the official ABC test set → not evaluable; K2(a) and coverage reported on the independent `level1_only` set (§5.4) | The official test set is not in the Zenodo release |
| D2 | Split by instance (US-1.1) → split by star–planet configuration | 91,392 instances share 5,539 configurations; an instance split leaks the planet |
| D3 | — → {n_rm_l2} Level-2 and {n_rm_l1} Level-1 instances removed by physical cleaning rules | Unphysical simulations ([data.md](data.md) §2) |
| D4 | US-1.1 names 2,997 test instances → not available (see D1) | — |
| D5 | Training on the given spectra, H2 on clean spectra → training with noise augmentation; H2 judged on a noisy realisation; on clean spectra the coverage is compared with NS itself (M4 68 % `{m4c_cov68}`, NS `{nsc_cov68}`: on clean spectra the ±5 pp band is missed by NS and by the surrogate) | ABC spectra carry no noise realisation; a calibrated posterior of a noise-free observation over-covers |

> **Research question:** *Can a neural surrogate trained on the ABC database recover the six atmospheric parameters of a transit spectrum with accuracy and calibration comparable to nested sampling (NS), at a much lower cost per spectrum, and does it flag the inputs on which it fails?*

| Hypothesis | Pre-registered criterion (BA KPI) | Measured result on locked evaluation splits | Verdict |
|---|---|---|---|
| **H1** (K2a) | Mean over held-out spectra of $\|\text{{median(surrogate)}} - \text{{median(NS)}}\| / \sigma(\text{{NS}}) \le 1.0$ (stretch $\le 0.5$) for all 6 parameters | **{n_pass_m4} of 6 parameters pass** on the spectrum-only API model **M4** ({m4c_per_mol} on clean; `{m4n_mol}` on noisy). Isothermal `temperature` scores `{m4c_T:.3f}` clean (`MAE = {m4c_Tmae:.2f} K`) and `{m4n_T:.3f}` noisy. The clean spectrum itself constrains the temperature: the spectrum-only model trained on clean spectra reaches `{ablc_T:.3f}` (`MAE = {ablc_Tmae:.1f} K`). The deployed model is trained for noisy observations (D5), and under noise the temperature is weakly constrained unless the stellar and planetary values $(R_s, R_p, M_p, g)$ are known, as they were to ABC's NS retrievals: with these 9 values as inputs (pre-registered `M3 + Aux` ablation) `temperature` drops to **`{auxc_T:.3f}`** clean and **`{auxn_T:.3f}`** noisy (`MAE = {auxn_Tmae:.2f} K`), {n_pass_aux_c}/6 parameters ≤ 1.0 clean and {n_pass_aux_n}/6 noisy | **NOT MET as pre-registered** ({n_pass_m4}/6: `temperature` above 1.0; {n_pass_m4_mol}/5 molecules pass; causes in §3.2) |
| **H2** (K2b) | Empirical 68 % and 95 % credible-interval coverage within $\pm 5$ pp of nominal (`63–73 %`, `90–100 %`) for every parameter on noisy observations (D5c) | **{n_h2} of 6 parameters pass both bounds:** noisy 68 % coverage lies in **`{cov68n}`** (max error `{err68:.1f} pp`) and 95 % coverage lies in **`{cov95n}`** (max error `{err95:.1f} pp`); replicated on `level1_only` (`{l1_cov68n}` and `{l1_cov95n}`, {n_h2_l1}/6 pass) | **{'PASSED' if n_h2 == 6 else 'NOT PASSED'} ({n_h2}/6 parameters)** |
| **H3** (K3a) | Reliability flag marks $\ge 90\%$ of the OOD benchmark (B1, B2) at $\le 5\%$ false flags on in-distribution held-out spectra | Marks **`{pct(o_b1['rate'])}`** of B1 (`noise ×3`), **`{pct(o_b2['rate'])}`** of B2 (`depth out of range`), and **`{pct(o_comb['rate'])}`** combined (`{o_comb['flagged_count']:,} / {o_comb['n']:,}`), while flagging **`{pct(o_id['rate'])}`** (`{o_id['flagged_count']} / {o_id['n']:,}`) of unchanged held-out spectra and **`{pct(o_idn['rate'])}`** of noisy held-out spectra | **{'PASSED' if ho['hypotheses_verdict']['H3_passed'] else 'NOT PASSED'}** |
| **H4** (NFR-1 / K1) | Median inference time per spectrum ({samples:,} posterior samples + reliability flag, 1 CPU thread, model loaded) $\le 1\text{{ s}}$ | **`{med:.2f} ms`** (`{dep['latency']['median_s']:.3f} s`, P90 `{dep['latency']['p90_ms']:.2f} ms`) for the deployed {n_flows}-flow NumPy runtime — **{budget_x:.1f}× below the 1 s budget** and **~{taurex_x:,.0f}× faster** than our {TAUREX_TRIAL_MINUTES} min TauREx NS trial (Business Analysis §1.3, 4 parameters) | **{'PASSED' if med <= 1000 else 'NOT PASSED'}** |

---

## 3. Preprocessing, feature extraction and ablations

### 3.1 Feature representation (`ml/exo_ml/features.py`)

Through `POST /infer` and CSV upload (BA US-2.1), the user supplies only the 52-bin transit depth $d \in \mathbb{{R}}^{{52}}$ and $1\sigma$ uncertainty $\sigma \in \mathbb{{R}}^{{52}}$ on the Ariel wavelength grid ($0.55$–$7.28\ \mu\mathrm{{m}}$). Because bulk transit depth $(R_p/R_s)^2$ spans two orders of magnitude across stars while molecular absorption features are $\sim 10^{{-4}}$ relative modulations on top of the continuum, raw depth bins poorly condition neural layers. Each spectrum is therefore mapped into **106 physical features**:

1. **Per-spectrum normalised shape (52 values):** $z_i = (d_i - \bar{{d}}) / s_d$, isolating relative molecular band heights and spectral slope regardless of stellar radius.
2. **Bulk scale & contrast (2 values):** $\log_{{10}}(\bar{{d}})$ and $\log_{{10}}(s_d)$, preserving continuum depth and overall atmospheric modulation amplitude.
3. **Bin-wise noise-to-modulation ratio (52 values):** $\log_{{10}}(\sigma_i / s_d)$, informing the posterior estimator which bins are signal-dominated versus photon-noise-dominated.

All 106 inputs and 6 targets (`temperature`, `log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`) are standardised with training-split statistics (`FeatureScaler`). Consistent with amendment D5 (ABC spectra are noiseless forward models, real observations are not), the input statistics are computed on one fixed noisy realisation of the training split, $d + \mathcal{{N}}(0, \sigma^2)$ with `seed = {seeds['scaler_noisy_train']}`, so that the scaler describes observations rather than noiseless simulations. Note that $\sum_{{i=1}}^{{52}} z_i = 0$ identically makes the raw $106 \times 106$ feature covariance rank-deficient; `OODDetector.fit` applies Tikhonov regularisation $\Sigma + 10^{{-3}} I$ so Mahalanobis precision inversion is strictly positive-definite.

### 3.2 Impact of dynamic observational noise augmentation (Deviation D5) and auxiliary features

As documented in [data.md](data.md), ABC `instrument_spectrum` stores noiseless forward-model transit depths. Training a neural density estimator directly on noiseless spectra (`Ablation: M3 clean-trained`) causes it to fit an almost deterministic inverse map (`clean NLL = {abl_nll_c:.2f}`, temperature `MAE = {abl_Tmae_c:.1f} K`), which **collapses catastrophically under realistic $1\sigma$ observational noise** (`noisy NLL = {abl_nll_n:+,.0f}`, 95 % interval coverage `{abl_cov95n}` instead of `95 %`). Drawing fresh observational realisations $d + \mathcal{{N}}(0, \sigma^2)$ every training epoch restores calibration on noisy observations (`{cov95n}` coverage at 95 %, `{cov68n}` at 68 %).

Second, adding the 9 log-transformed stellar and planetary quantities from `AuxillaryTable.csv` (`Ablation: M3 + 9 aux features`, 115 inputs total) quantifies the information gap between spectrum-only inference and auxiliary-conditioned nested sampling: molecular K2(a) improves modestly on clean spectra (`{m4c_mol}` → `{auxc_mol}`; noisy `{m4n_mol}` → `{auxn_mol}`), whereas `temperature` K2(a) drops **about {m4c_T / auxc_T:.0f}× on clean and {m4n_T / auxn_T:.0f}× on noisy spectra** (`{m4c_T:.3f}` → **`{auxc_T:.3f}`** clean, `{m4n_T:.3f}` → **`{auxn_T:.3f}`** noisy; `MAE` `{m4c_Tmae:.2f} K` → **`{auxc_Tmae:.2f} K`** clean, `{m4n_Tmae:.2f} K` → **`{auxn_Tmae:.2f} K`** noisy) because knowing surface gravity $g$ and $R_p/R_s$ breaks the scale-height degeneracy $H = k_{{\mathrm{{B}}}} T / (\mu g)$, which under observational noise the spectrum alone resolves only weakly. Two caveats: (i) on clean spectra the spectrum-only clean-trained ablation already reaches temperature K2(a) `{ablc_T:.3f}`, so the clean-spectrum gap of the deployed model comes mainly from training for noisy observations (wider posteriors), not from the spectrum lacking the information; (ii) the `M3 + Aux` ablation is not calibrated on clean spectra (temperature 68 % coverage `{auxc_Tcov68:.1f} %`, 95 % `{auxc_Tcov95:.1f} %`), so it is evidence about information content, not a deployable alternative.

---

## 4. Models, hyperparameter optimisation and model selection

Five models were trained and compared on the exact same configuration splits (`train`: {tr_n:,} instances / {tr_c:,} planets; `val`: {va_n:,} instances / {va_c:,} planets):

| ID | Model architecture | Output representation | Hyperparameters / Optuna TPE result |
|---|---|---|---|
| **M0** | `PriorMeanModel` | Training mean + marginal quantiles | Parameter-free naive baseline (BA §2.1) |
| **M1** | `QuantileGBRModel` (`HistGradientBoostingRegressor`) | 5 quantiles $\times$ 6 parameters (30 ensembles, non-crossing sort) | `max_iter={m1c['max_iter']}`, `lr={m1c['learning_rate']}`, `max_leaf_nodes={m1c['max_leaf_nodes']}`, `min_samples_leaf={m1c['min_samples_leaf']}`, `l2={m1c['l2_regularization']}` (fixed in `ml/configs/protocol.json`) |
| **M2** | `GaussianMLPModel` (PyTorch residual MLP + LayerNorm + SiLU) | Mean $\mu(x)$ and bounded diagonal $\log \sigma^2(x)$ | Optuna TPE ({n_m2_trials} trials, [hpo_results.json](evidence/hpo_results.json)): `hidden_dim={m2_bp['hidden_dim']}`, `n_layers={m2_bp['n_layers']}`, `dropout={m2_bp['dropout']}`, `lr={m2_bp['lr']:.5f}`, `weight_decay={m2_bp['weight_decay']:.6f}` ({n_seeds} seeds $\times$ up to {ft['m2_epochs']} epochs) |
| **M3** | `ConditionalMAFModel` (PyTorch Conditional Masked Autoregressive Flow) | Shared residual `ContextEncoder` + $K$ MADE affine blocks with alternating cyclic/reversed permutations; joint posterior samples | Optuna TPE ({n_m3_trials} trials, [hpo_results.json](evidence/hpo_results.json)): `context_dim={m3_bp['context_dim']}`, `hidden_dim={m3_bp['hidden_dim']}`, `n_blocks={m3_bp['n_blocks']}`, `dropout={m3_bp['dropout']}`, `lr={m3_bp['lr']:.5f}`, `weight_decay={m3_bp['weight_decay']:.6f}` ({n_seeds} seeds $\times$ up to {ft['m3_epochs']} epochs) |
| **M4** | `FlowEnsembleModel` (BA US-4.3) | Equal-weight mixture of the {n_flows} independently seeded M3 flows (${n_flows} \times {per_flow} = {samples:,}$ samples; exact log-sum-exp density) | Inherits M3 architecture across seeds `{seed_lo}..{seed_hi}` |

![Optuna HPO and 5-seed learning curves](figures/fig1_hpo_and_learning_curves.png)

### Pre-registered validation selection rule (before touching `heldout`)

Among M2–M4, the protocol selects the candidate with the lowest validation NLL (on the fixed seed-{seeds['val_noisy_realisation']} noisy validation split of {va_n:,} spectra) whose 95 % empirical validation coverage is $\ge {min_cov95_rule:.0f}\%$ on all 6 parameters, breaking ties within {tie_tol:.0f} % relative NLL in favour of the cheaper model ([validation_and_selection.json](evidence/validation_and_selection.json)):

| Candidate | Validation NLL ({va_n:,} noisy spectra) | Min 95 % validation coverage across 6 parameters | Cost rank | Eligible ($\ge {min_cov95_rule:.0f}\%$)? | Decision |
|---|---:|---:|---:|---|---|
| **M2** (Gaussian MLP, {n_seeds}-seed mean) | `{c_m2['val_nll']:.4f}` | `{c_m2['min_cov95']*100:.2f} %` | {c_m2['cost_rank']} | {'Yes' if c_m2['min_cov95'] * 100 >= min_cov95_rule else 'No'} | Outperformed by M3/M4 (`+{d_m2_m4:.2f}` nats worse NLL than M4: diagonal Gaussians miss skewness & degeneracies) |
| **M3** (Single Conditional MAF, {n_seeds}-seed mean / best seed `{c_m3['best_seed']}`) | `{c_m3['val_nll']:.4f}` (best seed: `{c_m3['best_seed_val_nll']:.4f}`) | `{c_m3['min_cov95']*100:.2f} %` | {c_m3['cost_rank']} | {'Yes' if c_m3['min_cov95'] * 100 >= min_cov95_rule else 'No'} | `{rel_m3:.2f} %` worse NLL than M4 (exceeds the {tie_tol:.0f} % tie threshold) |
| **M4** ({n_flows}-flow equal mixture) | **`{sel['val_nll']:.4f}`** | **`{sel['min_cov95']*100:.2f} %`** | {sel['cost_rank']} | {'Yes' if sel['min_cov95'] * 100 >= min_cov95_rule else 'No'} | **Selected & exported (`{eb['software_version']}`)** |

---

## 5. Held-out and independent-set evaluation

### 5.1 Multi-model comparison on K2(a) and NLL ({ho_ns:,} held-out spectra with NS)

**Clean held-out spectra** (exact apple-to-apple input match with ABC's reference nested-sampling chains):

| Model | Standardised NLL | `temperature` | `log_h2o` | `log_co2` | `log_ch4` | `log_co` | `log_nh3` |
|---|---:|---:|---:|---:|---:|---:|---:|
{k2a_clean_block}

**Noisy held-out spectra** (fixed observational realisation `seed = {seeds['heldout_noisy_realisation']}`, protocol D5c):

| Model | Standardised NLL | `temperature` | `log_h2o` | `log_co2` | `log_ch4` | `log_co` | `log_nh3` |
|---|---:|---:|---:|---:|---:|---:|---:|
{k2a_noisy_block}

![Model comparison on K2(a)](figures/fig2_model_comparison_k2a.png)

### 5.2 Deployed model (M4) per-parameter accuracy and calibration with 95 % bootstrap CIs

Bootstrap intervals use {n_boot:,} resamples of the {ho_ns:,} held-out spectra ([heldout_evaluation.json](evidence/heldout_evaluation.json)). On clean spectra M4's empirical 68 % coverage (`{m4c_cov68}`) tracks nested sampling's own over-coverage (`{nsc_cov68}`, US-4.4 baseline), while on noisy observations M4's coverage lies inside the nominal **68 % $\pm$ 5 pp** (`63–73 %`) and **95 % $\pm$ 5 pp** (`90–100 %`) target bands for **{n_h2} of 6 parameters**:

| Parameter | K2(a) clean [95 % CI] | K2(a) noisy [95 % CI] | 68 % cov clean (vs NS US-4.4) | 68 % cov noisy [95 % CI] (H2: 63–73 %) | 95 % cov noisy [95 % CI] (H2: 90–100 %) | Clean-trained ablation 95 % cov (noisy) | Noisy MAE / RMSE |
|---|---|---|---|---|---|---|---|
{detail_block}

![Calibration coverage and PIT histograms](figures/fig3_calibration_and_pit.png)

![Posterior comparison against nested sampling on Held-out Planet_{ex_planet}](figures/fig4_posterior_vs_ns_example.png)

*Figure 4. Left: noisy observation (seed {seeds['heldout_noisy_realisation']}) and noiseless forward-model spectrum of held-out Planet_{ex_planet}. Right: posterior samples of the deployed M4 surrogate and of ABC's MultiNest retrieval; both are conditioned on the noiseless forward-model spectrum, which is the input of the ABC reference retrieval.*

### 5.3 Paired Wilcoxon signed-rank test with Holm-Bonferroni correction (M4 vs M3)

Per protocol §5, per-spectrum K2(a) of the chosen model (**M4**) is tested against the next best spectrum-only model (**M3** {n_seeds}-seed mean) across all {ho_ns:,} held-out spectra using a two-sided paired Wilcoxon signed-rank test at $\alpha = 0.05$ with Holm step-down multiplicity adjustment:

| Parameter | Mean K2(a) M4 | Mean K2(a) M3 | Mean difference | Wilcoxon $W$ | Raw $p$-value | Holm-adjusted $p$ | Significant ($\alpha = 0.05$)? |
|---|---:|---:|---:|---:|---:|---:|---|
{wilc_block}

The differences are small in practice (mean K2(a) differences `{w_lo:.4f}`–`{w_hi:.4f}`, i.e. `{min(wrel):.1f}`–`{max(wrel):.1f}` % of the M3 values), but consistent: ensembling {n_flows} diverse flow seeds yields a statistically significant K2(a) reduction on {sig_scope} ($p_{{\mathrm{{Holm}}}} \le {p_tex}$) alongside the `{d_m3_m4:.3f}`-nat validation NLL gain.

### 5.4 Independent `level1_only` check ({n_l1_indep:,} unseen planet configurations with NS, Deviation D1)

Because the official 2,997-spectrum challenge test set is not part of the public Zenodo release (BA Risk R5, Deviation D1), we evaluate the deployed M4 bundle without any re-tuning on the **{n_l1_indep:,}** Level-1 instances that are absent from Level 2, carry nested-sampling retrievals, and belong to star–planet configurations never seen in `train`:

| Parameter | K2(a) clean | K2(a) noisy | 68 % cov clean (vs NS) | 68 % cov noisy (H2: 63–73 %) | 95 % cov noisy (H2: 90–100 %) | Noisy MAE / RMSE |
|---|---:|---:|---|---:|---:|---|
{l1_block}

The `level1_only` results replicate the held-out split: all five molecular abundances satisfy $\text{{K2(a)}} \le {l1c_mol_max:.3f}$ clean ($\le {l1n_mol_max:.3f}$ noisy), `temperature` scores `{l1c[T]['k2a']:.3f}` clean / `{l1n[T]['k2a']:.3f}` noisy, and {n_h2_l1} of 6 parameters lie within the nominal 68 % $\pm$ 5 pp (`{l1_cov68n}`) and 95 % $\pm$ 5 pp (`{l1_cov95n}`) calibration bands.

---

## 6. Reliability flag and out-of-distribution detection (H3 / K3a)

`OODDetector` (`ml/exo_ml/ood.py`) combines:
1. **Physical range check:** $\log_{{10}}(\bar{{d}}) \notin [{ood['depth_log10_bounds'][0]:.4f}, {ood['depth_log10_bounds'][1]:.4f}]$ or $\log_{{10}}(\text{{median}}(\sigma_i / d_i)) \notin [{ood['noise_ratio_log10_bounds'][0]:.4f}, {ood['noise_ratio_log10_bounds'][1]:.4f}]$ (the $0.1$–$99.9\%$ training range);
2. **Spectral-shape Mahalanobis check:** regularised Mahalanobis distance in 106-D feature space exceeding the 95th percentile of the validation split ($\tau = {tau:.4f}$), fixed before touching the evaluation benchmarks.

Consistent with amendment D5, the detector is fitted on the fixed noisy realisation of the training split (`seed = {seeds['scaler_noisy_train']}`) and $\tau$ is the 95th percentile of the noisy validation split (`seed = {seeds['val_noisy_realisation']}`). Real observations carry noise, so calibrating on noiseless simulations would flag almost every real spectrum. As a consequence, noisy in-distribution held-out spectra are flagged close to the nominal 5 % calibration rate (`{pct(o_idn['rate'])}`), while the unchanged (noiseless) held-out spectra required by protocol §6 lie deeper inside the noisy covariance ellipsoid and are flagged far less often (`{pct(o_id['rate'])}`).

| Evaluation set | Instances | Flagged | Share flagged [95 % bootstrap CI] | Breakdown (range / shape) | Target (H3 / K3a) |
|---|---:|---:|---|---|---|
| Held-out in-distribution (unchanged, §6) | {o_id['n']:,} | {o_id['flagged_count']} | **`{pct(o_id['rate'])}`** [`{pct(o_id['rate_ci95'][0])}`, `{pct(o_id['rate_ci95'][1])}`] | {o_id['range_flagged']} range / {o_id['shape_flagged']} shape | **$\le 5.0 \%$ ({'PASS' if o_id['rate'] <= 0.05 else 'FAIL'})** |
| Held-out in-distribution (noisy seed {seeds['heldout_noisy_realisation']}) | {o_idn['n']:,} | {o_idn['flagged_count']} | **`{pct(o_idn['rate'])}`** [`{pct(o_idn['rate_ci95'][0])}`, `{pct(o_idn['rate_ci95'][1])}`] | {o_idn['range_flagged']} range / {o_idn['shape_flagged']} shape | $\le 5.0 \%$ (point estimate {'PASS' if o_idn['rate'] <= 0.05 else 'FAIL'}; informative, not part of the §6 gate) |
| **B1:** Noise $\times 3$ + $\mathcal{{N}}(0, (3\sigma)^2)$ (seed {seeds['ood_b1_noise']}) | {o_b1['n']:,} | {o_b1['flagged_count']:,} | **`{pct(o_b1['rate'])}`** [`{pct(o_b1['rate_ci95'][0])}`, `{pct(o_b1['rate_ci95'][1])}`] | {o_b1['range_flagged']} range / {o_b1['shape_flagged']:,} shape | **$\ge 90.0 \%$ ({'PASS' if o_b1['rate'] >= 0.9 else 'FAIL'})** |
| **B2:** Mean transit depth outside training range ($1.5\times\max$ / $0.5\times\min$; caught by the range rule by construction) | {o_b2['n']:,} | {o_b2['flagged_count']:,} | **`{pct(o_b2['rate'])}`** [`{pct(o_b2['rate_ci95'][0])}`, `{pct(o_b2['rate_ci95'][1])}`] | {o_b2['range_flagged']:,} range / {o_b2['shape_flagged']} shape | **$\ge 90.0 \%$ ({'PASS' if o_b2['rate'] >= 0.9 else 'FAIL'})** |
| **Combined OOD benchmark (B1 $\cup$ B2)** | {o_comb['n']:,} | {o_comb['flagged_count']:,} | **`{pct(o_comb['rate'])}`** [`{pct(o_comb['rate_ci95'][0])}`, `{pct(o_comb['rate_ci95'][1])}`] | — | **$\ge 90.0 \%$ ({'PASS' if o_comb['rate'] >= 0.9 else 'FAIL'})** |

![OOD reliability flag performance](figures/fig5_ood_detection.png)

**Reasons in the CLI, the demo and the platform.** `python -m exo_ml.cli predict` and `ml/scripts/demo_app.py` report the two protocol §6 reasons ("transit depth or noise level outside the training range", "spectrum shape unlike the training data"). The platform's `InferenceCompleted` message (Stage 2 AsyncAPI contract, unchanged) carries only `oodScore` and `oodThreshold`, so `SurrogateBackend` encodes a range violation as a score above the threshold (`oodScore > oodThreshold` exactly when the range check or the shape check fires), and the retrieval service stores the generic reason "Distance score … is above the threshold …". Passing the specific reason through the platform needs an additive optional field in the message contract (future work).

---

## 7. Inference cost (H4) and runtime optimisation

Single-core CPU latency was measured in an isolated single-thread process (`OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `OPENBLAS_NUM_THREADS=1`, `torch.set_num_threads(1)`, `{lat['environment']['cpu']}`, Python `{lat['environment']['python']}`) over **{lat['protocol']['n_heldout_latency_spectra']} held-out spectra** after {lat['protocol']['warmup_calls']} warm-up calls, drawing **{samples:,} posterior samples** (${n_flows} \times {per_flow}$) plus the OOD reliability flag per spectrum, and evaluating K2(a) across all {lat['protocol']['n_heldout_k2a_spectra']:,} held-out spectra ([latency_optimization.json](evidence/latency_optimization.json)):

| Runtime variant | Median latency (1 core) | P90 latency (1 core) | Speedup vs eager | Mean K2(a) ($\Delta$) | Max K2(a) ($\Delta$) | Implementation notes |
|---|---:|---:|---:|---:|---:|---|
{lat_block}

*Note:* all variants in this table use the same per-spectrum, hash-seeded base draws of the deployed runtime, so their K2(a) differences measure only the optimisation. §5 uses one batch-seeded draw for the whole held-out set; the resulting Monte Carlo difference of the worst-parameter K2(a) between §5.1 and this table is `{mc_diff:.4f}`.

![Single-core CPU latency and quantisation trade-off](figures/fig7_latency_optimization.png)

**Why the fp32 folded-mask NumPy bundle is deployed in `services/inference`:**
- It satisfies H4 / NFR-1 with a **{budget_x:.1f}× safety margin** (`{med:.1f} ms` vs `1,000 ms`, ~{k1_min:.1f} min of model compute for a 1,000-spectrum K1 survey batch), leaves accuracy unchanged ($|\Delta\text{{K2a}}| < {delta_bound}$ against PyTorch eager), and keeps PyTorch out of the `exo/inference` Docker image (the runtime needs only `numpy` and the `{bundle_mib:.2f} MiB` compressed `.npz` bundle).
- `pytorch_dynamic_int8` reaches `{q8['latency']['median_ms']:.1f} ms` (**{q8['speedup_vs_eager']:.2f}×** faster than eager), demonstrating native `qint8` GEMM acceleration when PyTorch is resident, at a `{q8['delta_mean_k2a_vs_eager']:+.3f}` mean K2(a) shift caused by dynamic 8-bit activation quantisation across {m3_bp['n_blocks']} autoregressive blocks.

---

## 8. Explainability: SHAP wavelength-bin attribution

Using `shap.PermutationExplainer` (`ml/exo_ml/explain.py`), we attributed each parameter's predicted posterior median across **{n_shap} held-out spectra** (background of {n_bg} training spectra) to the 52 normalised spectral-shape bins, holding bulk depth and noise scale constant so coalitions perturb only local absorption features ([shap_attribution.json](evidence/shap_attribution.json)):

| Parameter | Strongest individual bin (`mean \|SHAP\|` share) | Alignment with known molecular / physical bands |
|---|---|---|
{shap_block}

![SHAP wavelength attribution across 52 Ariel bins](figures/fig6_shap_wavelength_attribution.png)

How to read the table: the principal absorption bands in the Ariel window are CO at 4.7 µm, CO$_2$ at 4.3 µm, CH$_4$ at 3.3 µm, H$_2$O at 2.7 µm, and NH$_3$ (with HCN) near 3 µm (Venot et al. 2026, RAS Techniques and Instruments, [doi:10.1093/rasti/rzag053](https://doi.org/10.1093/rasti/rzag053), §3.5.2); the other windows in `KNOWN_ABSORPTION_BANDS_UM` (`ml/exo_ml/explain.py`) are secondary bands chosen by the author and are used only descriptively. Against these bands the attribution is **consistent but not uniformly specific**: $\mathrm{{CO_2}}$ has its strongest single bin at {top['log_co2']['wavelength_um']:.2f} µm and {bs('log_co2', 'CO2 4.3 um')} of its attribution in the 4.3 µm window; $\mathrm{{CO}}$ has {bs('log_co', 'CO 4.67 um')} in the 4.5–4.95 µm window (strongest bin {top['log_co']['wavelength_um']:.2f} µm); $\mathrm{{CH_4}}$ has {bs('log_ch4', 'CH4 3.3 um')} in the 3.3 µm window, although its strongest single bin is the optical bin at {top['log_ch4']['wavelength_um']:.2f} µm; $\mathrm{{H_2O}}$ draws most on the 1.4 µm band ({bs('log_h2o', 'H2O 1.4 um')}) and {bs('log_h2o', 'H2O 2.7 um')} on the 2.7 µm band; $\mathrm{{NH_3}}$ is spread over windows at 1.5 µm ({bs('log_nh3', 'NH3 1.5 um')}), 2.0 µm ({bs('log_nh3', 'NH3 2.0 um')}) and 3.0 µm ({bs('log_nh3', 'NH3 3.0 um')}) that overlap water bands, so its attribution is the least specific. The temperature draws {bs('temperature', 'IR continuum / H2O wings')} from the 1.3–4.8 µm continuum and band wings, as expected for a parameter that sets the scale height of every feature. Optical bins (0.55–0.95 µm) carry weight for several parameters because the features are measured relative to the continuum level ($z_i$ is normalised per spectrum). SHAP shows which inputs the model uses, not that it reproduces the radiative transfer; the agreement with the known bands is evidence against purely spurious correlations, not proof of physical correctness.

---

## 9. Data bias, ethical considerations and limitations

1. **Synthetic forward-model bias (sim-to-real gap):** The ABC database is generated with TauREx 3 assuming 1-D isothermal, cloud-free (or grey-deck), free-chemistry hydrostatic $\mathrm{{H_2/He}}$-dominated atmospheres without stellar spots/faculae (unocculted starspot contamination) or 3-D terminator limb asymmetries. Applying the surrogate blindly to real JWST or future Ariel observations of cloudy, non-isothermal or high-mean-molecular-weight secondary atmospheres can yield biased posteriors.
2. **Prior-range and target-selection bias:** The training abundances span fixed ranges of $\log_{{10}} X$ ([data.md §4](data.md#4-parameter-prior-ranges-in-the-training-split): $[-9, -3]$ for H$_2$O and CH$_4$, $[-9, -4]$ for CO$_2$ and NH$_3$, $[-6, -3]$ for CO). Where a molecule's features are below the noise its posterior follows these ranges, so wide lower tails are upper limits, not detections.
3. **Temperature from a noisy spectrum alone:** isothermal temperature $T$ is coupled to surface gravity $g$ through the scale height $H = k_{{\mathrm{{B}}}}T/(\mu g)$; ABC's nested-sampling retrievals knew $g$ and $R_s$, the platform's users supply only the spectrum. The deployed (noise-trained) model has a temperature MAE of `{m4c_Tmae:.2f} K` on clean held-out spectra, against `{ns_Tmae:.2f} K` for the nested-sampling medians, `{ablc_Tmae:.1f} K` for the spectrum-only clean-trained ablation (not usable on real, noisy data) and `{auxc_Tmae:.2f} K` with the 9 auxiliary values; the planned fix is optional auxiliary inputs (future directions).
4. **Unreleased shifted challenge test set (Deviation D1 / BA Risk R5):** Because the 2,997-spectrum NeurIPS 2022 test set is not publicly released on Zenodo, K3(b) on chemical-equilibrium/cloudy shifts built by the challenge organisers could not be evaluated; out-of-domain safety relies on the conservative `OODDetector` (`{pct(o_comb['rate'])}` detection on B1 $\cup$ B2).
5. **Ethical safeguards in the platform:** No personal or human-subject data exist in exoplanet spectra. To prevent scientific misreporting of fast ML estimates in astronomical literature or public archives (BA BG1, BG3, A6), every prediction carries (a) full 68 % and 95 % credible intervals, (b) an automatic OOD reliability flag recommending full nested sampling whenever `oodScore > oodThreshold`, (c) an immutable W3C PROV provenance record naming the exact `softwareVersion` (`{eb['software_version']}`), `modelArtifactSha256` and `datasetVersionId`, and (d) dataset-licence enforcement blocking export of restricted data (US-1.3).

### Future improvement directions

- **Optional auxiliary conditioning in the API:** Extend `POST /infer` and the upload form to accept optional stellar/planetary priors $(R_s, M_p, R_p, g)$ with uncertainties, closing the temperature precision gap demonstrated by `M3 + Aux` while keeping spectrum-only inference available when planetary mass is unknown.
- **Neural Spline Flows (NSF) & physical domain adaptation:** Replace affine MADE couplings with rational-quadratic splines for sharper multimodal posteriors, and expand training simulations with TauREx cloudy, non-isothermal and stellar-contamination forward models.
- **Conformal / temperature-scaled recalibration under shift:** Pair the Mahalanobis OOD detector with split-conformal credible regions for guaranteed finite-sample marginal coverage.
- **Specific OOD reason in the platform:** add an optional `oodReason` field to `InferenceCompleted` so the stored result names which §6 check fired.

---

## 10. Reproducibility and usage guide

### 10.1 Install and run tests & coverage

```bash
cd ml
python -m venv .venv
# Linux/macOS: source .venv/bin/activate   |   Windows PowerShell: .\\.venv\\Scripts\\Activate.ps1
pip install -r requirements.txt
python -m pyflakes exo_ml scripts tests
python -m coverage run -m unittest discover -s tests -v
python -m coverage report          # fails below 80 % (.coveragerc); measured: {cov_ml}
python scripts/check_model_sync.py # bundle, evidence, DB seed, inference service and generated docs in sync
```

### 10.2 Command-line predictions and interactive web demo (no Docker required)

```bash
# Inspect the exported model bundle:
cd ml
python -m exo_ml.cli info --bundle ../services/inference/models/surrogate-abc-v1.npz

# Run {samples:,}-sample retrieval + OOD check on a 52-bin transit spectrum CSV:
python -m exo_ml.cli predict \
  --bundle ../services/inference/models/surrogate-abc-v1.npz \
  --input ../docs/ml/examples/abc_heldout_planet_{ex_planet}.csv

# Launch the standalone interactive FastAPI demo & evaluation viewer on http://127.0.0.1:8501:
python scripts/demo_app.py --port 8501
```

### 10.3 Plugging into the full platform (`services/inference` + PostgreSQL)

```bash
# 1. Seed PostgreSQL with the 52-bin ABC grid (abc-52), 6 parameters and the active surrogate version
#    (after `docker compose up -d db` and `docker compose run --rm migrate`):
docker compose run --rm dbtools bash db/scripts/load-abc-model.sh
#    or, with a local psql client:
DATABASE_URL=postgres://exo_admin:<password>@127.0.0.1:5432/exo bash db/scripts/load-abc-model.sh

# 2. Set MODEL_BACKEND=surrogate in .env (or pass it to Docker Compose) and start the stack:
MODEL_BACKEND=surrogate docker compose up -d --build

# 3. Clear the services' Redis cache (grid, parameters and model versions are cached for up to 300 s); the script
#    does it itself when REDIS_URL is set and redis-cli is available, otherwise:
docker compose restart redis

# 4. End-to-end check through the gateway (prints Passed/Failed):
bash ml/scripts/platform_surrogate_check.sh http://localhost:8080
```

The seed replaces the 8-bin `demo-8` test fixture and **empties the data tables** (all spectra, jobs, results, exports and provenance records): use it on a test or new database. `db/scripts/verify.sh`, `scripts/e2e.sh` and the contract tests check that fixture, so before running them load it again with `docker compose run --rm dbtools bash db/scripts/load-test-data.sh` and start the inference service with `MODEL_BACKEND=stub` (the default).

### 10.4 Full data preparation and training from raw Zenodo archives

```bash
# Unpack Zenodo 6770103 Level1Data.zip and Level2Data.zip into <ABC_RAW_DIR>, then:
python ml/scripts/prepare_abc.py --root <ABC_RAW_DIR> --out <ABC_PROCESSED_DIR>
python ml/scripts/run_experiments.py --data-dir <ABC_PROCESSED_DIR>
python ml/scripts/make_figures.py --docs-dir docs/ml
python ml/scripts/write_db_seed.py && python ml/scripts/write_ml_docs.py
```

---

## 11. Use of AI tools

Claude (Anthropic) drafted the initial ABC archive reader and split module (`abc_data.py`, `splits.py`, `prepare_abc.py`) and the pre-registered protocol (`S3-protocol fixed-2026-12-05.md`); Antigravity (Google) implemented the remaining `exo_ml` modules (`features`, `ood`, `metrics`, `flows`, `models`, `export`, `explain`, `tracking`, `telemetry`, `cli`), `SurrogateBackend`, the test suites, the CI sync check, the interactive demo and this report, and executed all GPU training and single-core benchmarks on the student's workstation. An independent read-only AI review checked the diff against the rubric and evidence files before delivery, and its findings were fixed. Every measured value in this document (metrics, counts, timings, hashes) is generated by `ml/scripts/write_ml_docs.py` from [`docs/ml/evidence/`](evidence/), [data-manifest.json](data-manifest.json), `ml/configs/protocol.json` and the exported bundle; protocol settings, library versions and literature band positions are part of the template, and the CI job `ml` fails when this file differs from the regenerated text. The student reviews, commits and defends the work.
"""

    model_card = rf"""# Model Card — Exo Retrieval ABC Neural Surrogate (`{eb['software_version']}`)

Following Mitchell et al. (2019), *Model Cards for Model Reporting*.

## 1. Model details

- **Name & version:** `{eb['software_version']}` (`model_id = {sel['model_id']}`, {n_flows}-flow Conditional Masked Autoregressive Flow ensemble)
- **Author:** Aleksandr Krichevtsov (Bachelor's Diploma Project, EHU, Topic E6; supervisor Vasili Braga)
- **Date trained:** {trained_date} (bundle metadata `trained_at_utc`)
- **Artifact path & SHA-256:** `services/inference/models/surrogate-abc-v1.npz` (`{eb['bytes']:,}` bytes, SHA-256 `{eb['sha256']}`)
- **Architecture:** Equal-weight mixture of {n_flows} independently seeded Conditional Masked Autoregressive Flows (`seeds = {seed_lo}..{seed_hi}`). Each member flow comprises a 2-layer residual `ContextEncoder` (`106 → {m3_bp['context_dim']} → {m3_bp['context_dim']}`, `LayerNorm` + `SiLU`) and `{m3_bp['n_blocks']}` conditional MADE affine blocks (`hidden_dim = {m3_bp['hidden_dim']}`, alternating cyclic and reversed permutations, zero-initialised affine heads with $\tanh$-bounded log-scales).
- **Runtime:** Pure-NumPy float32 inference engine (`exo_ml.export.SurrogateBundle` / `services/inference/surrogate_backend.py`) with binary MADE masks folded into weights, hoisted context projections and spectrum-hash-seeded deterministic sampling (${n_flows} \times {per_flow} = {samples:,}$ joint posterior draws + range/Mahalanobis OOD flag in **`{med:.1f} ms`** median on one CPU thread).
- **Code & artifact licence:** MIT License (code); trained on CC BY 4.0 data (ABC database).

## 2. Intended use

- **Primary intended use:** Fast (median `{dep['latency']['median_s']:.3f} s` per spectrum on one CPU core) first-pass Bayesian atmospheric parameter screening and survey-scale triage of simulated 52-bin Ariel Tier-2 exoplanet transit spectra ($0.55$–$7.28\ \mu\mathrm{{m}}$), returning joint posterior medians, central 68 % and 95 % credible intervals for six parameters (`temperature`, `log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`) and an out-of-distribution reliability flag.
- **Primary intended users:** Exoplanet retrieval researchers screening large target samples before committing classical nested-sampling compute, and archive data curators inspecting provenance-complete retrieval records.
- **Out-of-scope uses:** Direct scientific claims on real JWST, HST or Ariel observations without classical nested-sampling verification; spectra outside the 52-bin $0.55$–$7.28\ \mu\mathrm{{m}}$ grid; non-$\mathrm{{H_2/He}}$ secondary atmospheres, emission spectra, or any spectrum flagged `inDistribution = false` (`oodScore > {tau:.4f}`).

## 3. Training and evaluation data

- **Dataset:** Atmospheric Big Challenge (ABC) Database ([Changeat & Yip 2023](https://doi.org/10.1093/rasti/rzad001), Zenodo [6770103](https://doi.org/10.5281/zenodo.6770103) v1, CC BY 4.0).
- **Cleaning & leakage-free splits ([data.md](data.md)):** {n_rm_l2} Level-2 and {n_rm_l1} Level-1 unphysical simulations removed ($d_i \ge 1$ or $\bar{{d}} / (R_p/R_s)^2 \ge 4$). Partitioned strictly by star–planet configuration (`seed = {man['seed']}`):
  - `train`: **{tr_n:,}** spectra ({tr_c:,} planets), dynamically augmented each epoch with $d + \mathcal{{N}}(0, \sigma^2)$;
  - `val`: **{va_n:,}** spectra ({va_c:,} planets, {va_ns:,} with NS), used for early stopping, Optuna HPO, model selection and the 95th-percentile Mahalanobis OOD threshold;
  - `heldout`: **{ho_n:,}** spectra ({ho_c:,} planets, **{ho_ns:,}** with MultiNest NS posteriors), evaluated once;
  - `level1_only`: **{n_l1_indep:,}** unseen-planet Level-1 spectra with NS posteriors, evaluated once as an independent check.
- **Noise handling (amendment D5):** the input `FeatureScaler` and the `OODDetector` are fitted on one fixed noisy realisation of the training split (`seed = {seeds['scaler_noisy_train']}`); the OOD threshold ($\tau = {tau:.4f}$) is the 95th percentile of the noisy validation split (`seed = {seeds['val_noisy_realisation']}`). This is why noisy held-out spectra are flagged at `{pct(o_idn['rate'])}` and noiseless held-out spectra at `{pct(o_id['rate'])}`.

## 4. Quantitative performance summary

| Metric | Held-out (`{ho_ns:,}` with NS) | Independent `level1_only` (`{n_l1_indep:,}` with NS) | Target |
|---|---|---|---|
| Molecular K2(a) (`log_h2o`, `log_co2`, `log_ch4`, `log_co`, `log_nh3`), clean / noisy | **`{m4c_mol}`** / **`{m4n_mol}`** | **`{l1c_mol}`** / **`{l1n_mol}`** | $\le 1.0$ (PASS {n_pass_m4_mol}/5 molecules) |
| Isothermal `temperature` K2(a), clean / noisy (spectrum-only vs auxiliary-conditioned NS) | `{m4c_T:.3f}` (`MAE {m4c_Tmae:.2f} K`) / `{m4n_T:.3f}` (`MAE {m4n_Tmae:.2f} K`) | `{l1c[T]['k2a']:.3f}` / `{l1n[T]['k2a']:.3f}` | Exceeds $1.0$ (H1 not met): the model is trained for noisy observations, under which temperature is weakly constrained without $(g, R_s)$; clean-trained ablation `{ablc_T:.3f}`, with the 9 auxiliary values `{auxc_T:.3f}` / `{auxn_T:.3f}` |
| 68 % credible-interval coverage on noisy observations (all 6 parameters) | **`{cov68n_sp}`** | **`{l1_cov68n_sp}`** | `63 % – 73 %` (**PASS {n_h2}/6** held-out, {n_h2_l1}/6 `level1_only`) |
| 95 % credible-interval coverage on noisy observations (all 6 parameters) | **`{cov95n_sp}`** | **`{l1_cov95n_sp}`** | `90 % – 100 %` (**PASS {n_h2}/6** held-out, {n_h2_l1}/6 `level1_only`) |
| OOD detection rate on B1 (`noise ×3`) / B2 (`depth range`) / combined | **`{pct(o_b1['rate'])}` / `{pct(o_b2['rate'])}` / `{pct(o_comb['rate'])}`** | — | $\ge 90.0 \%$ (**{'PASS' if ho['hypotheses_verdict']['H3_ood_benchmark_ge_90pct'] else 'FAIL'}**) |
| In-distribution false-flag rate (`{o_id['n']:,}` held-out spectra: unchanged / noisy) | **`{pct(o_id['rate'])}`** / **`{pct(o_idn['rate'])}`** | — | $\le 5.0 \%$ on unchanged spectra (**{'PASS' if o_id['rate'] <= 0.05 else 'FAIL'}**) |
| Single-core CPU latency ({samples:,} samples + OOD flag, median / P90) | **`{med:.2f} ms`** / **`{dep['latency']['p90_ms']:.2f} ms`** | — | $\le 1,000\text{{ ms}}$ (**{'PASS' if med <= 1000 else 'FAIL'}**) |

## 5. Caveats, biases and recommendations

- **Always inspect `oodScore` vs `oodThreshold` (`{tau:.4f}`):** Any flagged spectrum must be routed to a full nested-sampling code (e.g. TauREx 3 / MultiNest).
- **Forward-model assumptions:** Predictions assume 1-D isothermal $\mathrm{{H_2/He}}$-dominated atmospheres as simulated in ABC; unmodeled clouds, hazes, chemical gradients or stellar activity can bias abundances even if `oodScore` remains moderate.
- **Abundance upper limits:** When a trace gas concentration lies below $\sim 10^{{-7}}$, the posterior spans the lower prior tail ($[-9, -7]$); check the width of `ci95` before claiming a molecular detection.
- **OOD reason in the platform:** results stored by the platform carry the distance score and threshold only; the CLI and the demo name which check fired (see `docs/ml/README.md`, §6).
"""
    return readme, model_card


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true",
                    help="do not write; exit 1 if docs/ml/README.md or docs/ml/model-card.md differ from the regenerated text")
    args = ap.parse_args(argv)

    if not args.check:
        export_mlflow_summary()
    readme, model_card = build_texts()
    targets = [(os.path.join(DOCS, "README.md"), readme), (os.path.join(DOCS, "model-card.md"), model_card)]

    if args.check:
        stale = []
        for path, text in targets:
            current = read_text(path).replace("\r\n", "\n") if os.path.isfile(path) else ""
            if current != text:
                stale.append(os.path.relpath(path, ROOT))
        if stale:
            print(f"FAIL: {', '.join(stale)} out of date; run python ml/scripts/write_ml_docs.py")
            return 1
        print("PASS  docs/ml/README.md and docs/ml/model-card.md match the evidence")
        return 0

    for path, text in targets:
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    print(f"Wrote docs/ml/README.md and docs/ml/model-card.md ({mlflow_run_count()} MLflow runs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
