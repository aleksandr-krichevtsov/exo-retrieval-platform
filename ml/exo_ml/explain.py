"""SHAP wavelength-bin attribution for posterior medians (protocol section 8).

Attributes the predicted posterior median of each of the 6 atmospheric parameters to the 52 normalised
spectral-shape bins `z_i = (d_i - mean(d)) / std(d)`, holding each planet's bulk transit-depth scale and
observational noise profile fixed so coalitions test physical absorption features rather than bulk planet radius.
"""
from __future__ import annotations

from typing import Callable, Dict, List, Sequence, Tuple

import numpy as np
import torch

from . import PARAMETERS
from .features import FeatureScaler, extract_raw_features
from .models import ConditionalMAFModel, FlowEnsembleModel

# Wavelength windows (micrometres) for the descriptive band check of protocol section 8. The principal band of each
# molecule in the Ariel window follows Venot et al. 2026 (RAS Techniques and Instruments, doi:10.1093/rasti/rzag053):
# CO 4.7, CO2 4.3, CH4 3.3, H2O 2.7, NH3 near 3 um; the other windows are secondary bands chosen by the author.
KNOWN_ABSORPTION_BANDS_UM: Dict[str, List[Tuple[str, float, float]]] = {
    "temperature": [("Rayleigh / optical slope", 0.55, 1.10), ("IR continuum / H2O wings", 1.30, 4.80)],
    "log_h2o": [("H2O 1.4 um", 1.30, 1.50), ("H2O 1.9 um", 1.80, 2.00), ("H2O 2.7 um", 2.55, 2.90), ("H2O 6.0 um", 5.50, 6.60)],
    "log_co2": [("CO2 2.0 um", 1.95, 2.10), ("CO2 2.7 um", 2.65, 2.85), ("CO2 4.3 um", 4.15, 4.55)],
    "log_ch4": [("CH4 1.7 um", 1.60, 1.78), ("CH4 2.3 um", 2.20, 2.45), ("CH4 3.3 um", 3.15, 3.55)],
    "log_co": [("CO 2.35 um", 2.28, 2.42), ("CO 4.67 um", 4.50, 4.95)],
    "log_nh3": [("NH3 1.5 um", 1.45, 1.58), ("NH3 2.0 um", 1.95, 2.08), ("NH3 3.0 um", 2.85, 3.15), ("NH3 6.1 um", 5.80, 6.45)],
}


def _make_median_predictor(
    models: Sequence[ConditionalMAFModel],
    scaler: FeatureScaler,
    fixed_tail_raw: np.ndarray,
    base_z: torch.Tensor,
) -> Callable[[np.ndarray], np.ndarray]:
    """Builds a deterministic batched GPU/CPU function mapping shape_52 (M, 52) -> posterior medians (M, 6)
    for a single target planet whose scale/noise raw features `fixed_tail_raw` (54,) are held constant."""
    dev = models[0].device
    x_mean = torch.from_numpy(scaler.x_mean.astype(np.float32)).to(dev)
    x_std = torch.from_numpy(scaler.x_std.astype(np.float32)).to(dev)
    y_mean = scaler.y_mean.astype(np.float64)
    y_std = scaler.y_std.astype(np.float64)
    tail_t = torch.from_numpy(fixed_tail_raw.astype(np.float32)).to(dev)  # (54,)
    k = len(models)
    s_per = base_z.shape[0] // k

    @torch.no_grad()
    def predict_fn(shape_batch: np.ndarray) -> np.ndarray:
        sb = torch.from_numpy(np.asarray(shape_batch, dtype=np.float32)).to(dev)
        m = sb.shape[0]
        tail_rep = tail_t[None, :].expand(m, -1)
        raw_full = torch.cat([sb, tail_rep], dim=1)
        x_scaled = (raw_full - x_mean) / x_std  # (M, 106)

        medians_out = np.empty((m, len(PARAMETERS)), dtype=np.float64)
        chunk = 256
        for start in range(0, m, chunk):
            end = min(start + chunk, m)
            b = end - start
            xb = x_scaled[start:end]
            flow_samples = []
            for idx, member in enumerate(models):
                assert member.net is not None
                c = member.net.encoder(xb)
                c_rep = c[:, None, :].expand(b, s_per, -1).reshape(b * s_per, -1)
                z_sub = base_z[idx * s_per : (idx + 1) * s_per]
                u = z_sub[None, :, :].expand(b, -1, -1).reshape(b * s_per, -1).clone()
                for blk, inv_perm in zip(reversed(member.net.blocks), reversed(member.net.inv_perms)):
                    v = blk.inverse_step(u, c_rep)
                    u = v[:, inv_perm]
                flow_samples.append(u.reshape(b, s_per, -1))
            all_u = torch.cat(flow_samples, dim=1)  # (B, S_total, 6)
            med_std = torch.median(all_u, dim=1).values.cpu().numpy().astype(np.float64)
            medians_out[start:end] = med_std * y_std + y_mean
        return medians_out

    return predict_fn


def compute_shap_wavelength_attributions(
    deployed_model: FlowEnsembleModel | ConditionalMAFModel,
    scaler: FeatureScaler,
    background_spectrum: np.ndarray,
    background_noise: np.ndarray,
    eval_spectrum: np.ndarray,
    eval_noise: np.ndarray,
    wavelength_um: np.ndarray,
    n_posterior_draws: int = 400,
    max_evals: int = 120,
    seed: int = 20261208,
) -> Dict[str, object]:
    """Computes SHAP values (N_eval, 52, 6) using `shap.PermutationExplainer` on `N_eval` held-out spectra."""
    import shap

    members = deployed_model.members if isinstance(deployed_model, FlowEnsembleModel) else [deployed_model]
    dev = members[0].device
    k = len(members)
    s_total = max((n_posterior_draws // k) * k, k * 20)
    gen = torch.Generator(device=dev)
    gen.manual_seed(seed)
    base_z = torch.randn((s_total, scaler.n_targets), generator=gen, device=dev, dtype=torch.float32)

    bg_raw = extract_raw_features(background_spectrum, background_noise)
    bg_shapes = bg_raw[:, :52]
    ev_raw = extract_raw_features(eval_spectrum, eval_noise)

    n_eval = len(ev_raw)
    n_bins = 52
    n_params = len(PARAMETERS)
    shap_matrix = np.empty((n_eval, n_bins, n_params), dtype=np.float64)

    for i in range(n_eval):
        pred_fn = _make_median_predictor(members, scaler, ev_raw[i, 52:], base_z)
        explainer = shap.PermutationExplainer(pred_fn, bg_shapes, seed=seed + i)
        exp = explainer(ev_raw[i : i + 1, :52], max_evals=max_evals, silent=True)
        vals = np.asarray(exp.values, dtype=np.float64)  # (1, 52, 6)
        shap_matrix[i] = vals[0]

    mean_abs = np.mean(np.abs(shap_matrix), axis=0)  # (52, 6)
    wl = np.asarray(wavelength_um, dtype=np.float64)
    asc_order = np.argsort(wl)
    wl_asc = wl[asc_order]
    mean_abs_asc = mean_abs[asc_order]  # (52, 6) sorted from 0.55 to 7.28 um

    top_bins_by_param: Dict[str, List[Dict[str, object]]] = {}
    band_shares_by_param: Dict[str, List[Dict[str, object]]] = {}
    for j, code in enumerate(PARAMETERS):
        col = mean_abs_asc[:, j]
        col_sum = max(float(col.sum()), 1e-12)
        top_idx = np.argsort(col)[::-1][:5]
        top_bins_by_param[code] = [
            {
                "wavelength_um": round(float(wl_asc[idx]), 4),
                "mean_abs_shap": float(col[idx]),
                "share_of_total": round(float(col[idx] / col_sum), 4),
            }
            for idx in top_idx
        ]
        band_entries = []
        for label, lo, hi in KNOWN_ABSORPTION_BANDS_UM.get(code, []):
            mask = (wl_asc >= lo) & (wl_asc <= hi)
            share = float(col[mask].sum() / col_sum) if mask.any() else 0.0
            peak_wl = float(wl_asc[mask][np.argmax(col[mask])]) if mask.any() else None
            band_entries.append({
                "band": label,
                "range_um": [lo, hi],
                "attribution_share": round(share, 4),
                "peak_wavelength_um": round(peak_wl, 4) if peak_wl is not None else None,
            })
        band_shares_by_param[code] = band_entries

    return {
        "n_eval_spectra": int(n_eval),
        "n_background_spectra": int(len(bg_shapes)),
        "max_evals": int(max_evals),
        "wavelength_um_ascending": [round(float(w), 6) for w in wl_asc],
        "mean_abs_shap_ascending": {
            code: [float(x) for x in mean_abs_asc[:, j]] for j, code in enumerate(PARAMETERS)
        },
        "top_5_bins": top_bins_by_param,
        "known_band_alignment": band_shares_by_param,
        "raw_shap_values": shap_matrix,
    }
