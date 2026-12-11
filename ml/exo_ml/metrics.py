"""Evaluation metrics, calibration diagnostics and statistical tests (protocol section 5).

Implements:
  - K2(a) per-spectrum & mean normalised median difference vs nested sampling: |med(surr) - med(NS)| / sigma(NS)
    where sigma(NS) = (q84(NS) - q16(NS)) / 2
  - K2(b) empirical coverage of central 68 % (16-84 %) and 95 % (2.5-97.5 %) credible intervals w.r.t. true params
  - Probability Integral Transform (PIT) values and histograms
  - MAE and RMSE of posterior medians w.r.t. generation parameters
  - 95 % bootstrap confidence intervals (1,000 resamples over spectra, or jointly over seeds and spectra)
  - Paired Wilcoxon signed-rank test with Holm-Bonferroni correction across the 6 parameters
"""
from __future__ import annotations

from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from scipy import stats

from . import PARAMETERS

QUANTILE_LEVELS = (0.025, 0.16, 0.50, 0.84, 0.975)


def quantiles_from_samples(samples: np.ndarray, levels: Sequence[float] = QUANTILE_LEVELS) -> np.ndarray:
    """samples: (N, S, D) or (S, D) -> (N, len(levels), D) or (len(levels), D)."""
    arr = np.asarray(samples, dtype=np.float64)
    if arr.ndim == 2:
        return np.quantile(arr, levels, axis=0)
    if arr.ndim != 3:
        raise ValueError(f"samples must have shape (N, S, D) or (S, D), got {arr.shape}")
    # np.quantile along axis=1 produces (len(levels), N, D) -> transpose to (N, len(levels), D)
    return np.transpose(np.quantile(arr, levels, axis=1), (1, 0, 2))


def ns_sigma(ns_quantiles: np.ndarray) -> np.ndarray:
    """sigma(NS) = (q84 - q16) / 2 from quantiles ordered as (2.5, 16, 50, 84, 97.5) %."""
    q = np.asarray(ns_quantiles, dtype=np.float64)
    if q.ndim != 3 or q.shape[1] != 5:
        raise ValueError(f"ns_quantiles must have shape (N, 5, D), got {q.shape}")
    half_width = 0.5 * (q[:, 3, :] - q[:, 1, :])
    if np.any(half_width <= 0):
        raise ValueError("ns_sigma encountered non-positive (q84 - q16) / 2")
    return half_width


def per_spectrum_k2a(pred_quantiles: np.ndarray, ns_quantiles: np.ndarray) -> np.ndarray:
    """Returns (N, D) array of |median(pred) - median(NS)| / sigma(NS)."""
    pq = np.asarray(pred_quantiles, dtype=np.float64)
    nq = np.asarray(ns_quantiles, dtype=np.float64)
    return np.abs(pq[:, 2, :] - nq[:, 2, :]) / ns_sigma(nq)


def coverage_indicators(pred_quantiles: np.ndarray, true_params: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Returns boolean arrays (cov68, cov95) each of shape (N, D) for central 68 % and 95 % intervals."""
    pq = np.asarray(pred_quantiles, dtype=np.float64)
    y = np.asarray(true_params, dtype=np.float64)
    cov68 = (pq[:, 1, :] <= y) & (y <= pq[:, 3, :])
    cov95 = (pq[:, 0, :] <= y) & (y <= pq[:, 4, :])
    return cov68, cov95


def mae_rmse(pred_quantiles: np.ndarray, true_params: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Returns (mae, rmse) of the posterior median w.r.t. true_params, each of shape (D,)."""
    err = np.asarray(pred_quantiles, dtype=np.float64)[:, 2, :] - np.asarray(true_params, dtype=np.float64)
    mae = np.mean(np.abs(err), axis=0)
    rmse = np.sqrt(np.mean(err ** 2, axis=0))
    return mae, rmse


def pit_values(samples: np.ndarray, true_params: np.ndarray) -> np.ndarray:
    """Empirical CDF of true_params under posterior samples (N, S, D) -> (N, D) in [0, 1]."""
    s = np.asarray(samples, dtype=np.float64)
    y = np.asarray(true_params, dtype=np.float64)
    if s.ndim != 3 or s.shape[0] != y.shape[0] or s.shape[2] != y.shape[1]:
        raise ValueError(f"samples {s.shape} and true_params {y.shape} do not align")
    return np.mean(s <= y[:, None, :], axis=1)


def pit_histogram(pit: np.ndarray, bins: int = 10) -> Dict[str, object]:
    """Computes normalised PIT bin densities and K-S distance from Uniform(0, 1) per parameter."""
    p = np.asarray(pit, dtype=np.float64)
    edges = np.linspace(0.0, 1.0, bins + 1)
    per_param: Dict[str, object] = {}
    for j, code in enumerate(PARAMETERS[: p.shape[1]]):
        counts, _ = np.histogram(p[:, j], bins=edges)
        density = counts / max(len(p) * (1.0 / bins), 1e-12)
        ks_stat, ks_p = stats.kstest(p[:, j], "uniform")
        per_param[code] = {
            "counts": counts.tolist(),
            "density": [round(float(x), 4) for x in density],
            "ks_stat": float(ks_stat),
            "ks_pvalue": float(ks_p),
        }
    return {"bin_edges": edges.tolist(), "parameters": per_param}


def bootstrap_ci(
    values: np.ndarray,
    n_resamples: int = 1000,
    seed: int = 20261208,
    alpha: float = 0.05,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Computes mean and (low, high) (1 - alpha) bootstrap CI.

    Accepts:
      - (N, D) or (N,): single-model per-spectrum metric -> resamples N spectra with replacement.
      - (K, N, D): multi-seed per-spectrum metric -> jointly resamples K seeds and N spectra with replacement
        (protocol section 5: '1,000 resamples of spectra and seeds').
    """
    arr = np.asarray(values, dtype=np.float64)
    rng = np.random.default_rng(seed)
    q_low, q_high = 100.0 * (alpha / 2.0), 100.0 * (1.0 - alpha / 2.0)

    if arr.ndim == 1:
        n = arr.shape[0]
        point = np.array(arr.mean())
        idx = rng.integers(0, n, size=(n_resamples, n))
        reps = arr[idx].mean(axis=1)
        return point, np.percentile(reps, q_low), np.percentile(reps, q_high)

    if arr.ndim == 2:
        n, d = arr.shape
        point = arr.mean(axis=0)
        reps = np.empty((n_resamples, d), dtype=np.float64)
        for b in range(n_resamples):
            idx = rng.integers(0, n, size=n)
            reps[b] = arr[idx].mean(axis=0)
        return point, np.percentile(reps, q_low, axis=0), np.percentile(reps, q_high, axis=0)

    if arr.ndim == 3:
        k, n, d = arr.shape
        point = arr.mean(axis=(0, 1))
        reps = np.empty((n_resamples, d), dtype=np.float64)
        for b in range(n_resamples):
            s_idx = rng.integers(0, k, size=k)
            i_idx = rng.integers(0, n, size=n)
            reps[b] = arr[s_idx][:, i_idx, :].mean(axis=(0, 1))
        return point, np.percentile(reps, q_low, axis=0), np.percentile(reps, q_high, axis=0)

    raise ValueError(f"values must have ndim 1, 2 or 3, got {arr.ndim}")


def holm_adjust(pvalues: Sequence[float]) -> List[float]:
    """Holm-Bonferroni step-down multiplicity correction."""
    m = len(pvalues)
    order = np.argsort(pvalues)
    adjusted_sorted = np.empty(m, dtype=np.float64)
    running_max = 0.0
    for rank, idx in enumerate(order):
        val = (m - rank) * float(pvalues[idx])
        running_max = max(running_max, val)
        adjusted_sorted[rank] = min(1.0, running_max)
    out = np.empty(m, dtype=np.float64)
    out[order] = adjusted_sorted
    return [float(x) for x in out]


def paired_wilcoxon_holm(
    k2a_chosen: np.ndarray,
    k2a_other: np.ndarray,
    alpha: float = 0.05,
    param_names: Sequence[str] = PARAMETERS,
) -> List[Dict[str, object]]:
    """Paired two-sided Wilcoxon signed-rank test on per-spectrum K2(a), Holm-corrected across parameters."""
    a = np.asarray(k2a_chosen, dtype=np.float64)
    b = np.asarray(k2a_other, dtype=np.float64)
    if a.shape != b.shape or a.ndim != 2:
        raise ValueError(f"k2a arrays must share 2D shape (N, D), got {a.shape} vs {b.shape}")
    raw_p: List[float] = []
    stats_list: List[float] = []
    diffs_mean: List[float] = []
    diffs_median: List[float] = []
    for j in range(a.shape[1]):
        diff = a[:, j] - b[:, j]
        diffs_mean.append(float(diff.mean()))
        diffs_median.append(float(np.median(diff)))
        if np.allclose(diff, 0.0):
            stats_list.append(0.0)
            raw_p.append(1.0)
        else:
            res = stats.wilcoxon(a[:, j], b[:, j], alternative="two-sided", zero_method="wilcox")
            stats_list.append(float(res.statistic))
            raw_p.append(float(res.pvalue))
    adj_p = holm_adjust(raw_p)
    rows: List[Dict[str, object]] = []
    for j, code in enumerate(param_names[: a.shape[1]]):
        rows.append({
            "parameter": code,
            "mean_k2a_chosen": float(a[:, j].mean()),
            "mean_k2a_other": float(b[:, j].mean()),
            "mean_diff": diffs_mean[j],
            "median_diff": diffs_median[j],
            "statistic": stats_list[j],
            "p_raw": raw_p[j],
            "p_holm": adj_p[j],
            "significant_alpha_0_05": bool(adj_p[j] < alpha),
        })
    return rows


def summarize_predictions(
    pred_quantiles: np.ndarray,
    true_params: np.ndarray,
    ns_quantiles: Optional[np.ndarray] = None,
    nll: Optional[float] = None,
    n_bootstrap: int = 1000,
    seed: int = 20261208,
) -> Dict[str, object]:
    """Builds a structured per-parameter and aggregate summary dictionary with 95 % bootstrap CIs.

    pred_quantiles may be (N, 5, D) for a single model or (K, N, 5, D) for K seeds.
    """
    pq = np.asarray(pred_quantiles, dtype=np.float64)
    y = np.asarray(true_params, dtype=np.float64)
    multi_seed = pq.ndim == 4
    if not multi_seed and pq.ndim != 3:
        raise ValueError(f"pred_quantiles must be 3D or 4D, got {pq.shape}")

    if multi_seed:
        k_seeds = pq.shape[0]
        cov68 = np.stack([coverage_indicators(pq[s], y)[0] for s in range(k_seeds)], axis=0)
        cov95 = np.stack([coverage_indicators(pq[s], y)[1] for s in range(k_seeds)], axis=0)
        abs_err = np.abs(pq[:, :, 2, :] - y[None, :, :])
        sq_err = (pq[:, :, 2, :] - y[None, :, :]) ** 2
    else:
        cov68, cov95 = coverage_indicators(pq, y)
        abs_err = np.abs(pq[:, 2, :] - y)
        sq_err = (pq[:, 2, :] - y) ** 2

    c68_m, c68_lo, c68_hi = bootstrap_ci(cov68.astype(np.float64), n_bootstrap, seed)
    c95_m, c95_lo, c95_hi = bootstrap_ci(cov95.astype(np.float64), n_bootstrap, seed + 1)
    mae_m, mae_lo, mae_hi = bootstrap_ci(abs_err, n_bootstrap, seed + 2)
    mse_m, mse_lo, mse_hi = bootstrap_ci(sq_err, n_bootstrap, seed + 3)
    rmse_m, rmse_lo, rmse_hi = np.sqrt(mse_m), np.sqrt(np.maximum(mse_lo, 0.0)), np.sqrt(np.maximum(mse_hi, 0.0))

    k2a_tuple = None
    if ns_quantiles is not None:
        if multi_seed:
            k2a_arr = np.stack([per_spectrum_k2a(pq[s], ns_quantiles) for s in range(pq.shape[0])], axis=0)
        else:
            k2a_arr = per_spectrum_k2a(pq, ns_quantiles)
        k2a_tuple = bootstrap_ci(k2a_arr, n_bootstrap, seed + 4)

    per_param: Dict[str, Dict[str, object]] = {}
    d = y.shape[1]
    for j, code in enumerate(PARAMETERS[:d]):
        entry: Dict[str, object] = {
            "cov68": float(c68_m[j]),
            "cov68_ci95": [float(c68_lo[j]), float(c68_hi[j])],
            "cov95": float(c95_m[j]),
            "cov95_ci95": [float(c95_lo[j]), float(c95_hi[j])],
            "mae": float(mae_m[j]),
            "mae_ci95": [float(mae_lo[j]), float(mae_hi[j])],
            "rmse": float(rmse_m[j]),
            "rmse_ci95": [float(rmse_lo[j]), float(rmse_hi[j])],
        }
        if k2a_tuple is not None:
            entry["k2a"] = float(k2a_tuple[0][j])
            entry["k2a_ci95"] = [float(k2a_tuple[1][j]), float(k2a_tuple[2][j])]
        per_param[code] = entry

    out: Dict[str, object] = {
        "n_spectra": int(len(y)),
        "n_seeds": int(pq.shape[0]) if multi_seed else 1,
        "nll": float(nll) if nll is not None else None,
        "parameters": per_param,
        "max_cov68_abs_err_pp": float(np.max(np.abs(c68_m - 0.68)) * 100.0),
        "max_cov95_abs_err_pp": float(np.max(np.abs(c95_m - 0.95)) * 100.0),
        "min_cov95": float(np.min(c95_m)),
        "h2_68_within_5pp": bool(np.all((c68_m >= 0.63) & (c68_m <= 0.73))),
        "h2_95_within_5pp": bool(np.all((c95_m >= 0.90) & (c95_m <= 1.00))),
    }
    if k2a_tuple is not None:
        out["max_k2a"] = float(np.max(k2a_tuple[0]))
        out["mean_k2a"] = float(np.mean(k2a_tuple[0]))
        out["h1_k2a_le_1_0"] = bool(np.all(k2a_tuple[0] <= 1.0))
        out["h1_stretch_le_0_5"] = bool(np.all(k2a_tuple[0] <= 0.5))
    return out
