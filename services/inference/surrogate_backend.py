"""Trained ABC neural surrogate backend for the inference service (`MODEL_BACKEND=surrogate`).

Runs the exported Masked Autoregressive Flow bundle (`models/surrogate-abc-v1.npz` by default, or `MODEL_PATH`)
using NumPy only — no PyTorch dependency in the production container image. Top-level imports use only the Python
standard library so `python3 messages.py --examples` continues to work in environments without third-party packages.
"""
from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import re
from typing import Dict, List, Optional, Sequence, Tuple

from model_backend import ModelBackend, ParameterEstimate, Prediction, SpectrumPoint, register_backend

PARAMETERS = ("temperature", "log_h2o", "log_co2", "log_ch4", "log_co", "log_nh3")
QUANTILE_LEVELS = (0.025, 0.16, 0.50, 0.84, 0.975)
DEFAULT_BUNDLE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "surrogate-abc-v1.npz")
DEFAULT_SAMPLES = 2000
EPS_DEPTH = 1e-12
EPS_NOISE = 1e-15
GRID_ATOL_UM = 1.5e-3
SHA256_HEX = re.compile(r"^[0-9a-f]{64}$")


class ModelIntegrityError(RuntimeError):
    """The model bundle on disk is not the one the deployment pinned (MODEL_SHA256). The service must not start."""


def _silu(np, x):
    return x / (1.0 + np.exp(-np.clip(x, -50.0, 50.0)))


def _layer_norm(np, x, weight, bias, eps: float = 1e-5):
    mean = x.mean(axis=-1, keepdims=True)
    var = ((x - mean) ** 2).mean(axis=-1, keepdims=True)
    return (x - mean) / np.sqrt(var + eps) * weight + bias


def _spectrum_seed(np, wavelength, depth, noise) -> int:
    h = hashlib.sha256()
    arr = np.stack([np.round(wavelength, 8), np.round(depth, 12), np.round(noise, 12)], axis=1)
    h.update(arr.tobytes())
    return int.from_bytes(h.digest()[:8], "little")


class _RuntimeFlow:
    """Single folded-mask MAF flow executed with hoisted context projections in float32 NumPy."""

    def __init__(self, np, arrays: Dict[str, object], prefix: str) -> None:
        self._np = np
        self.n_blocks = int(arrays[f"{prefix}_n_blocks"])  # type: ignore[arg-type]
        self.y_dim = int(arrays[f"{prefix}_y_dim"])        # type: ignore[arg-type]
        self.max_log_scale = np.float32(float(arrays[f"{prefix}_max_log_scale"]))  # type: ignore[arg-type]
        self.inv_perms = np.asarray(arrays[f"{prefix}_inv_perms"], dtype=np.int64)

        def wt(key: str):
            return np.ascontiguousarray(np.asarray(arrays[key], dtype=np.float32).T)

        self.enc_fc1_wt = wt(f"{prefix}_enc_fc1_w")
        self.enc_fc1_b = np.asarray(arrays[f"{prefix}_enc_fc1_b"], dtype=np.float32)
        self.enc_ln1_w = np.asarray(arrays[f"{prefix}_enc_ln1_w"], dtype=np.float32)
        self.enc_ln1_b = np.asarray(arrays[f"{prefix}_enc_ln1_b"], dtype=np.float32)
        self.enc_fc2_wt = wt(f"{prefix}_enc_fc2_w")
        self.enc_fc2_b = np.asarray(arrays[f"{prefix}_enc_fc2_b"], dtype=np.float32)
        self.enc_ln2_w = np.asarray(arrays[f"{prefix}_enc_ln2_w"], dtype=np.float32)
        self.enc_ln2_b = np.asarray(arrays[f"{prefix}_enc_ln2_b"], dtype=np.float32)

        self.blocks: List[Dict[str, object]] = []
        for k in range(self.n_blocks):
            w3_t = wt(f"{prefix}_b{k}_w3")
            pair_w3 = [np.ascontiguousarray(w3_t[:, [j, self.y_dim + j]]) for j in range(self.y_dim)]
            self.blocks.append({
                "w1_t": wt(f"{prefix}_b{k}_w1"),
                "b1": np.asarray(arrays[f"{prefix}_b{k}_b1"], dtype=np.float32),
                "ctx1_wt": wt(f"{prefix}_b{k}_ctx1_w"),
                "w2_t": wt(f"{prefix}_b{k}_w2"),
                "b2": np.asarray(arrays[f"{prefix}_b{k}_b2"], dtype=np.float32),
                "pair_w3": pair_w3,
                "b3": np.asarray(arrays[f"{prefix}_b{k}_b3"], dtype=np.float32),
                "ctx_out_wt": wt(f"{prefix}_b{k}_ctx_out_w"),
            })

    def sample(self, x_scaled, z_samples):
        np = self._np
        x = np.asarray(x_scaled, dtype=np.float32)[None, :]
        h = _silu(np, _layer_norm(np, x @ self.enc_fc1_wt + self.enc_fc1_b, self.enc_ln1_w, self.enc_ln1_b))
        c = _silu(np, _layer_norm(np, h + (h @ self.enc_fc2_wt + self.enc_fc2_b), self.enc_ln2_w, self.enc_ln2_b))

        u = z_samples.copy()
        mls = self.max_log_scale
        for k in range(self.n_blocks - 1, -1, -1):
            blk = self.blocks[k]
            w1_t = blk["w1_t"]
            w2_t = blk["w2_t"]
            b2 = blk["b2"]
            pair_w3 = blk["pair_w3"]
            ctx1 = (c @ blk["ctx1_wt"]) + blk["b1"]            # type: ignore[operator]
            ctx_out = (c @ blk["ctx_out_wt"]) + blk["b3"]      # type: ignore[operator]
            v = np.zeros_like(u)
            for j in range(self.y_dim):
                h1 = _silu(np, v @ w1_t + ctx1)
                h2 = _silu(np, h1 @ w2_t + b2)
                out_j = h2 @ pair_w3[j]                        # type: ignore[index]
                mu_j = out_j[:, 0] + ctx_out[0, j]
                raw_j = out_j[:, 1] + ctx_out[0, self.y_dim + j]
                s_j = mls * np.tanh(raw_j / mls)
                v[:, j] = u[:, j] * np.exp(s_j) + mu_j
            u = v[:, self.inv_perms[k]]
        return u


@register_backend("surrogate")
class SurrogateBackend(ModelBackend):
    """Neural posterior estimation surrogate trained on the 52-bin ABC database."""

    name = "surrogate"
    software_version = "surrogate-0.1.0"
    stub = False

    def __init__(self, model_path: Optional[str] = None, n_samples: int = DEFAULT_SAMPLES,
                 expected_sha256: Optional[str] = None) -> None:
        super().__init__()
        self.model_path = model_path or DEFAULT_BUNDLE_PATH
        # Optional pin of the bundle (SHA-256, lowercase hex). When set, load() refuses any other file (fail closed).
        pin = (expected_sha256 if expected_sha256 is not None else os.environ.get("MODEL_SHA256", "")).strip()
        if pin and not SHA256_HEX.match(pin):
            raise ValueError("MODEL_SHA256 must be 64 lowercase hexadecimal characters")
        self.expected_sha256: Optional[str] = pin or None
        self.artifact_sha256: Optional[str] = None  # SHA-256 of the bytes that were actually loaded
        self.n_samples = n_samples
        self._np = None
        self._grid_wl = None
        self._x_mean = None
        self._x_std = None
        self._y_mean = None
        self._y_std = None
        self._depth_bounds: Tuple[float, float] = (0.0, 0.0)
        self._noise_bounds: Tuple[float, float] = (0.0, 0.0)
        self._ood_mean = None
        self._ood_prec = None
        self._ood_threshold: float = 0.0
        self._flows: List[_RuntimeFlow] = []
        self.metadata: Dict[str, object] = {}

    def supported_parameters(self) -> List[str]:
        return list(PARAMETERS)

    def load(self) -> None:
        import numpy as np

        if not os.path.isfile(self.model_path):
            raise FileNotFoundError(f"surrogate model bundle not found at {self.model_path}")
        # Read once, hash, and parse the very same bytes (no window between the check and the use of the file).
        with open(self.model_path, "rb") as fh:
            raw = fh.read()
        digest = hashlib.sha256(raw).hexdigest()
        if self.expected_sha256 is not None and not hmac.compare_digest(digest, self.expected_sha256):
            raise ModelIntegrityError(
                f"model bundle {self.model_path} has SHA-256 {digest}, but MODEL_SHA256 pins {self.expected_sha256}")
        self.artifact_sha256 = digest
        with np.load(io.BytesIO(raw), allow_pickle=False) as z:
            arrays = {k: z[k] for k in z.files}
        self._np = np
        self.metadata = json.loads(str(arrays["metadata_json"]))
        self.software_version = str(self.metadata.get("software_version", self.software_version))
        self._grid_wl = np.asarray(arrays["grid_wavelength"], dtype=np.float64)
        self._x_mean = np.asarray(arrays["scaler_x_mean"], dtype=np.float64)
        self._x_std = np.asarray(arrays["scaler_x_std"], dtype=np.float64)
        self._y_mean = np.asarray(arrays["scaler_y_mean"], dtype=np.float64)
        self._y_std = np.asarray(arrays["scaler_y_std"], dtype=np.float64)

        db = np.asarray(arrays["ood_depth_bounds"], dtype=np.float64)
        nb = np.asarray(arrays["ood_noise_ratio_bounds"], dtype=np.float64)
        self._depth_bounds = (float(db[0]), float(db[1]))
        self._noise_bounds = (float(nb[0]), float(nb[1]))
        self._ood_mean = np.asarray(arrays["ood_feat_mean"], dtype=np.float64)
        self._ood_prec = np.asarray(arrays["ood_precision"], dtype=np.float64)
        self._ood_threshold = float(arrays["ood_mahalanobis_threshold"])

        n_flows = int(arrays["n_flows"])
        self._flows = [_RuntimeFlow(np, arrays, f"flow{i}") for i in range(n_flows)]
        super().load()

    def _align_spectrum(self, spectrum: Sequence[SpectrumPoint]):
        np = self._np
        assert np is not None and self._grid_wl is not None
        n_bins = len(self._grid_wl)
        if len(spectrum) != n_bins:
            raise ValueError(f"the ABC surrogate requires {n_bins} wavelength bins, got {len(spectrum)}")
        wl = np.array([float(p.wavelength_um) for p in spectrum], dtype=np.float64)
        dp = np.array([float(p.depth) for p in spectrum], dtype=np.float64)
        er = np.array([float(p.depth_err) for p in spectrum], dtype=np.float64)
        if not (np.isfinite(wl).all() and np.isfinite(dp).all() and np.isfinite(er).all()):
            raise ValueError("spectrum points must be finite numbers")
        if (dp <= 0).any() or (dp >= 1).any() or (er <= 0).any():
            raise ValueError("depth must lie in (0, 1) and depth_err must be > 0")
        if np.allclose(wl, self._grid_wl, rtol=0.0, atol=GRID_ATOL_UM):
            return dp, er
        diffs = np.abs(self._grid_wl[:, None] - wl[None, :])
        order = np.argmin(diffs, axis=1)
        if np.any(diffs[np.arange(n_bins), order] > GRID_ATOL_UM) or len(np.unique(order)) != n_bins:
            raise ValueError("spectrum wavelengths do not match the 52-bin ABC wavelength grid (0.55-7.28 um)")
        return dp[order], er[order]

    def _features_and_ood(self, dp, er) -> Tuple[object, float]:
        np = self._np
        assert np is not None
        mean_d = float(dp.mean())
        std_d = float(dp.std(ddof=0))
        mean_pos = max(mean_d, EPS_DEPTH)
        std_pos = max(std_d, EPS_DEPTH)
        noise_pos = np.maximum(er, EPS_NOISE)

        norm_spec = (dp - mean_d) / std_pos
        log_scale = np.array([np.log10(mean_pos), np.log10(std_pos)], dtype=np.float64)
        log_rel_noise = np.log10(noise_pos / std_pos)
        raw_x = np.concatenate([norm_spec, log_scale, log_rel_noise])
        x_scaled = (raw_x - self._x_mean) / self._x_std

        log_mean_d = float(np.log10(mean_pos))
        log_med_ratio = float(np.log10(np.median(noise_pos / np.maximum(dp, EPS_DEPTH))))

        def box_ratio(val: float, bounds: Tuple[float, float]) -> float:
            mid = 0.5 * (bounds[0] + bounds[1])
            half = max(0.5 * (bounds[1] - bounds[0]), 1e-12)
            return abs(val - mid) / half

        r_range = max(box_ratio(log_mean_d, self._depth_bounds), box_ratio(log_med_ratio, self._noise_bounds))
        dx = x_scaled - self._ood_mean
        m_dist = float(np.sqrt(max(float(dx @ self._ood_prec @ dx), 0.0)))
        tau = self._ood_threshold
        range_equiv = max(tau * r_range, tau + 1e-3) if r_range > 1.0 else tau * r_range
        combined = max(m_dist, range_equiv)
        return x_scaled, combined

    def predict(self, spectrum: Sequence[SpectrumPoint], parameters: Sequence[str]) -> Prediction:
        if not self._loaded:
            self.load()
        np = self._np
        assert np is not None and self._grid_wl is not None
        if not parameters:
            raise ValueError("at least one parameter must be requested")
        unknown = [c for c in parameters if c not in PARAMETERS]
        if unknown:
            raise ValueError(f"unsupported parameter codes: {unknown}")

        dp, er = self._align_spectrum(spectrum)
        x_scaled, ood_score = self._features_and_ood(dp, er)

        seed = _spectrum_seed(np, self._grid_wl, dp, er)
        rng = np.random.default_rng(seed)
        k = len(self._flows)
        base = self.n_samples // k
        rem = self.n_samples % k
        chunks = []
        for idx, flow in enumerate(self._flows):
            cnt = base + (1 if idx < rem else 0)
            if cnt <= 0:
                continue
            z = rng.standard_normal((cnt, flow.y_dim), dtype=np.float32)
            chunks.append(flow.sample(x_scaled, z))
        y_phys = np.concatenate(chunks, axis=0).astype(np.float64) * self._y_std + self._y_mean
        qs = np.quantile(y_phys, QUANTILE_LEVELS, axis=0)

        col_of = {code: i for i, code in enumerate(PARAMETERS)}
        estimates: List[ParameterEstimate] = []
        for code in parameters:
            j = col_of[code]
            q025, q16, q50, q84, q975 = [round(float(v), 4) for v in qs[:, j]]
            # Ensure rounding at the 4th decimal never creates an inverted interval on ultra-sharp posteriors.
            c68 = (min(q16, q50), max(q84, q50))
            c95 = (min(q025, c68[0]), max(q975, c68[1]))
            estimates.append(ParameterEstimate(code, q50, c68, c95))
        score_rounded = round(ood_score, 4)
        thr_rounded = round(self._ood_threshold, 4)
        if ood_score > self._ood_threshold and score_rounded <= thr_rounded:
            score_rounded = round(thr_rounded + 1e-4, 4)
        return Prediction(estimates, score_rounded, thr_rounded)
