"""PyTorch-free NumPy inference bundle for the trained surrogate (M3 single flow or M4 flow ensemble, or M2 MLP).

Used both in `ml/` (benchmarking, SHAP, CLI) and in `services/inference/surrogate_backend.py` so the production
inference container needs only `numpy` (no PyTorch dependency, keeping the Docker image compact).

Optimisations implemented here (protocol section 7):
  1. Binary MADE masks are folded into the weight matrices at export time.
  2. Context encoder and per-block context projections run once per spectrum `(1, C)` instead of 2,000 times.
  3. At each autoregressive coordinate j in {0..5}, only the 2 active output rows `[j, D + j]` of the final
     MADE linear layer are multiplied (`(S, H) @ (H, 2)` instead of `(S, H) @ (H, 12)`).
  4. Optional symmetric per-channel int8 weight quantisation (`quantize_int8()`) compresses weights 4x and
     measures quantisation impact on latency and K2(a).
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from . import PARAMETERS
from .features import FeatureScaler
from .metrics import QUANTILE_LEVELS
from .ood import OODDetector


def _silu(x: np.ndarray) -> np.ndarray:
    return x / (1.0 + np.exp(-np.clip(x, -50.0, 50.0)))


def _layer_norm(x: np.ndarray, weight: np.ndarray, bias: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    mean = x.mean(axis=-1, keepdims=True)
    var = ((x - mean) ** 2).mean(axis=-1, keepdims=True)
    return (x - mean) / np.sqrt(var + eps) * weight + bias


def _quantize_matrix_int8(w: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Symmetric per-row int8 weight quantisation: W ~= W_q * scale[:, None]."""
    max_abs = np.max(np.abs(w), axis=1)
    scale = np.maximum(max_abs / 127.0, np.float32(1e-12)).astype(np.float32)
    w_q = np.clip(np.rint(w / scale[:, None]), -127, 127).astype(np.int8)
    return w_q, scale


def _dequant_t(w_q: np.ndarray, scale: np.ndarray) -> np.ndarray:
    return (w_q.astype(np.float32) * scale[:, None]).T


class NumpyMAF:
    """Fast single-flow runtime in float32 NumPy with hoisted context projections."""

    def __init__(self, arrays: Dict[str, np.ndarray], prefix: str = "flow0", int8_weights: bool = False) -> None:
        self.prefix = prefix
        self.int8_weights = int8_weights
        self.n_blocks = int(arrays[f"{prefix}_n_blocks"])
        self.y_dim = int(arrays[f"{prefix}_y_dim"])
        self.max_log_scale = float(arrays[f"{prefix}_max_log_scale"])
        self.inv_perms = np.asarray(arrays[f"{prefix}_inv_perms"], dtype=np.int64)

        def load_wt(key: str) -> np.ndarray:
            w = np.asarray(arrays[key], dtype=np.float32)
            if int8_weights:
                wq, sc = _quantize_matrix_int8(w)
                return _dequant_t(wq, sc)
            return np.ascontiguousarray(w.T)

        self.enc_fc1_wt = load_wt(f"{prefix}_enc_fc1_w")
        self.enc_fc1_b = np.asarray(arrays[f"{prefix}_enc_fc1_b"], dtype=np.float32)
        self.enc_ln1_w = np.asarray(arrays[f"{prefix}_enc_ln1_w"], dtype=np.float32)
        self.enc_ln1_b = np.asarray(arrays[f"{prefix}_enc_ln1_b"], dtype=np.float32)
        self.enc_fc2_wt = load_wt(f"{prefix}_enc_fc2_w")
        self.enc_fc2_b = np.asarray(arrays[f"{prefix}_enc_fc2_b"], dtype=np.float32)
        self.enc_ln2_w = np.asarray(arrays[f"{prefix}_enc_ln2_w"], dtype=np.float32)
        self.enc_ln2_b = np.asarray(arrays[f"{prefix}_enc_ln2_b"], dtype=np.float32)

        self.blocks: List[Dict[str, object]] = []
        for k in range(self.n_blocks):
            w3_t = load_wt(f"{prefix}_b{k}_w3")  # (H, 2D)
            b3 = np.asarray(arrays[f"{prefix}_b{k}_b3"], dtype=np.float32)
            pair_w3 = [np.ascontiguousarray(w3_t[:, [j, self.y_dim + j]]) for j in range(self.y_dim)]
            self.blocks.append({
                "w1_t": load_wt(f"{prefix}_b{k}_w1"),
                "b1": np.asarray(arrays[f"{prefix}_b{k}_b1"], dtype=np.float32),
                "ctx1_wt": load_wt(f"{prefix}_b{k}_ctx1_w"),
                "w2_t": load_wt(f"{prefix}_b{k}_w2"),
                "b2": np.asarray(arrays[f"{prefix}_b{k}_b2"], dtype=np.float32),
                "pair_w3": pair_w3,
                "b3": b3,
                "ctx_out_wt": load_wt(f"{prefix}_b{k}_ctx_out_w"),
            })

    def encode_context(self, x_scaled: np.ndarray) -> np.ndarray:
        x = np.asarray(x_scaled, dtype=np.float32)
        if x.ndim == 1:
            x = x[None, :]
        h = _silu(_layer_norm(x @ self.enc_fc1_wt + self.enc_fc1_b, self.enc_ln1_w, self.enc_ln1_b))
        h2 = h @ self.enc_fc2_wt + self.enc_fc2_b
        return _silu(_layer_norm(h + h2, self.enc_ln2_w, self.enc_ln2_b))

    def sample_one(self, x_single_scaled: np.ndarray, z_samples: np.ndarray) -> np.ndarray:
        """Transforms base samples z_samples (S, D) -> standardized target samples (S, D) for one spectrum."""
        c = self.encode_context(x_single_scaled)  # (1, C)
        u = np.asarray(z_samples, dtype=np.float32).copy()
        mls = np.float32(self.max_log_scale)
        for k in range(self.n_blocks - 1, -1, -1):
            blk = self.blocks[k]
            w1_t = blk["w1_t"]          # type: ignore[assignment]
            w2_t = blk["w2_t"]          # type: ignore[assignment]
            b2 = blk["b2"]              # type: ignore[assignment]
            pair_w3 = blk["pair_w3"]    # type: ignore[assignment]
            ctx1 = (c @ blk["ctx1_wt"]) + blk["b1"]            # type: ignore[operator]
            ctx_out = (c @ blk["ctx_out_wt"]) + blk["b3"]      # type: ignore[operator]

            v = np.zeros_like(u)
            for j in range(self.y_dim):
                h1 = _silu(v @ w1_t + ctx1)
                h2 = _silu(h1 @ w2_t + b2)
                out_j = h2 @ pair_w3[j]
                mu_j = out_j[:, 0] + ctx_out[0, j]
                raw_j = out_j[:, 1] + ctx_out[0, self.y_dim + j]
                s_j = mls * np.tanh(raw_j / mls)
                v[:, j] = u[:, j] * np.exp(s_j) + mu_j
            u = v[:, self.inv_perms[k]]
        return u


def deterministic_spectrum_seed(wavelength: np.ndarray, depth: np.ndarray, noise: np.ndarray) -> int:
    """Canonical SHA-256 seed from rounded physical bin tuples so HTTP and RabbitMQ paths match identically."""
    h = hashlib.sha256()
    arr = np.stack([
        np.round(np.asarray(wavelength, dtype=np.float64), 8),
        np.round(np.asarray(depth, dtype=np.float64), 12),
        np.round(np.asarray(noise, dtype=np.float64), 12),
    ], axis=1)
    h.update(arr.tobytes())
    return int.from_bytes(h.digest()[:8], "little")


@dataclass
class SurrogateBundle:
    """Self-contained pure-NumPy inference bundle saved as a single compressed `.npz` file."""

    metadata: Dict[str, object]
    wavelength_grid: np.ndarray
    wavelength_width: np.ndarray
    scaler: FeatureScaler
    ood: OODDetector
    flows: List[NumpyMAF]
    raw_arrays: Dict[str, np.ndarray]

    @property
    def software_version(self) -> str:
        return str(self.metadata.get("software_version", "surrogate-0.1.0"))

    @property
    def model_id(self) -> str:
        return str(self.metadata.get("model_id", "M4"))

    @property
    def n_flows(self) -> int:
        return len(self.flows)

    def save(self, path: str) -> str:
        payload = dict(self.raw_arrays)
        payload["metadata_json"] = np.array(json.dumps(self.metadata, sort_keys=True))
        payload["grid_wavelength"] = self.wavelength_grid.astype(np.float64)
        payload["grid_width"] = self.wavelength_width.astype(np.float64)
        payload.update(self.scaler.to_arrays())
        payload.update(self.ood.to_arrays())
        payload["n_flows"] = np.array(len(self.flows), dtype=np.int64)
        np.savez_compressed(path, **payload)
        h = hashlib.sha256()
        with open(path, "rb") as f:
            while chunk := f.read(1 << 20):
                h.update(chunk)
        return h.hexdigest()

    @classmethod
    def load(cls, path: str, int8_weights: bool = False) -> "SurrogateBundle":
        with np.load(path, allow_pickle=False) as z:
            arrays = {k: z[k] for k in z.files}
        meta = json.loads(str(arrays["metadata_json"]))
        wl = np.asarray(arrays["grid_wavelength"], dtype=np.float64)
        wd = np.asarray(arrays["grid_width"], dtype=np.float64)
        scaler = FeatureScaler.from_arrays(arrays)
        ood = OODDetector.from_arrays(arrays)
        n_flows = int(arrays["n_flows"])
        flows = [NumpyMAF(arrays, prefix=f"flow{i}", int8_weights=int8_weights) for i in range(n_flows)]
        flow_arrays = {k: v for k, v in arrays.items() if k.startswith("flow")}
        return cls(metadata=meta, wavelength_grid=wl, wavelength_width=wd, scaler=scaler, ood=ood,
                   flows=flows, raw_arrays=flow_arrays)

    def sample_posterior(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: Optional[int] = None,
    ) -> Tuple[np.ndarray, Dict[str, object]]:
        """Draws `n_samples` joint posterior samples in physical units + OOD diagnostics for one 52-bin spectrum."""
        s = np.asarray(spectrum, dtype=np.float64)
        n = np.asarray(noise, dtype=np.float64)
        if s.shape != (len(self.wavelength_grid),) or n.shape != s.shape:
            raise ValueError(f"expected ({len(self.wavelength_grid)},) spectrum and noise, got {s.shape}, {n.shape}")
        if seed is None:
            seed = deterministic_spectrum_seed(self.wavelength_grid, s, n)
        rng = np.random.default_rng(seed)

        ood_ev = self.ood.evaluate(self.scaler, s, n)
        x_scaled = self.scaler.transform_x(s, n)

        k = len(self.flows)
        base_per_flow = n_samples // k
        rem = n_samples % k
        chunks: List[np.ndarray] = []
        for idx, flow in enumerate(self.flows):
            cnt = base_per_flow + (1 if idx < rem else 0)
            if cnt <= 0:
                continue
            z = rng.standard_normal((cnt, flow.y_dim), dtype=np.float32)
            y_std = flow.sample_one(x_scaled, z)
            chunks.append(y_std)
        y_all_std = np.concatenate(chunks, axis=0)
        samples_phys = self.scaler.inverse_transform_y(y_all_std)

        ood_info = {
            "flagged": bool(ood_ev.flagged[0]),
            "ood_score": float(ood_ev.combined_score[0]),
            "ood_threshold": float(ood_ev.threshold),
            "mahalanobis": float(ood_ev.mahalanobis[0]),
            "range_flagged": bool(ood_ev.range_flagged[0]),
            "shape_flagged": bool(ood_ev.shape_flagged[0]),
            "reason": ood_ev.reasons[0],
        }
        return samples_phys, ood_info

    def align_to_grid(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        wavelength: Optional[np.ndarray] = None,
        grid_atol: float = 1.5e-3,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Validates and orders (spectrum, noise) to match `self.wavelength_grid` (ABC descending wavelength order),
        accepting inputs sorted either ascending (CSV uploads) or descending (ABC HDF5) or in arbitrary bin order."""
        s = np.asarray(spectrum, dtype=np.float64)
        n = np.asarray(noise, dtype=np.float64)
        n_bins = len(self.wavelength_grid)
        if s.shape != (n_bins,) or n.shape != (n_bins,):
            raise ValueError(f"the ABC surrogate requires {n_bins} wavelength bins, got {s.shape}")
        if not (np.isfinite(s).all() and np.isfinite(n).all()):
            raise ValueError("spectrum and depth_err must be finite numbers")
        if (s <= 0).any() or (s >= 1).any() or (n <= 0).any():
            raise ValueError("transit depth must be in (0, 1) and depth_err must be > 0")
        if wavelength is None:
            return s, n

        w = np.asarray(wavelength, dtype=np.float64)
        if w.shape != (n_bins,) or not np.isfinite(w).all():
            raise ValueError(f"the ABC surrogate requires {n_bins} finite wavelength_um values")
        if np.allclose(w, self.wavelength_grid, rtol=0.0, atol=grid_atol):
            return s, n
        # Match each target grid wavelength to the closest input bin and ensure a 1-to-1 bijection within tolerance.
        diffs = np.abs(self.wavelength_grid[:, None] - w[None, :])
        order = np.argmin(diffs, axis=1)
        min_diffs = diffs[np.arange(n_bins), order]
        if np.any(min_diffs > grid_atol) or len(np.unique(order)) != n_bins:
            raise ValueError("wavelength_um values do not match the 52-bin ABC wavelength grid (0.55-7.28 um)")
        return s[order], n[order]

    def predict_summary(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        wavelength: Optional[np.ndarray] = None,
        requested_parameters: Sequence[str] = PARAMETERS,
        n_samples: int = 2000,
        seed: Optional[int] = None,
        grid_atol: float = 1.5e-3,
    ) -> Dict[str, object]:
        """Full prediction including ABC grid validation/ordering, posterior quantiles, and OOD score/reason."""
        unknown = [p for p in requested_parameters if p not in PARAMETERS]
        if unknown:
            raise ValueError(f"unsupported parameter codes for ABC surrogate: {unknown}")
        if not requested_parameters:
            raise ValueError("at least one parameter code must be requested")

        s_aligned, n_aligned = self.align_to_grid(spectrum, noise, wavelength=wavelength, grid_atol=grid_atol)
        samples, ood_info = self.sample_posterior(s_aligned, n_aligned, n_samples=n_samples, seed=seed)
        qs = np.quantile(samples, QUANTILE_LEVELS, axis=0)  # (5, 6)
        idx_map = {code: i for i, code in enumerate(PARAMETERS)}
        estimates = []
        for code in requested_parameters:
            j = idx_map[code]
            q025, q16, q50, q84, q975 = [float(x) for x in qs[:, j]]
            estimates.append({
                "code": code,
                "median": q50,
                "ci68": (q16, q84),
                "ci95": (q025, q975),
            })
        return {
            "parameters": estimates,
            "ood": ood_info,
            "software_version": self.software_version,
        }
