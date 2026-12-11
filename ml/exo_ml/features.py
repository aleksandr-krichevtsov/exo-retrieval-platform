"""Feature extraction and target scaling for ABC transit spectra (protocol section 3).

Only numpy and the standard library are used so the exact same transformation runs offline during
training/evaluation and online inside the FastAPI inference service without PyTorch.

Feature vector (106 dimensions for spectrum-only inputs):
  - 52 bins: transit depth standardised by the spectrum's own mean and standard deviation
  -  2 scalars: log10(mean transit depth) and log10(spectral standard deviation)
  - 52 bins: log10(1-sigma noise / spectral standard deviation)
Optional ablation (+9 dimensions = 115 total):
  -  9 scalars: log10 of the 9 positive stellar/planetary auxiliary quantities from AuxillaryTable.csv
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, Optional, Tuple

import numpy as np

N_BINS = 52
N_SPEC_FEATURES = 2 * N_BINS + 2  # 106
N_AUX_FEATURES = 9
EPS_DEPTH = 1e-12
EPS_NOISE = 1e-15
EPS_AUX = 1e-30
EPS_STD = 1e-8


def _as_2d(spectrum: np.ndarray, noise: np.ndarray, aux: Optional[np.ndarray] = None) -> Tuple[np.ndarray, np.ndarray, Optional[np.ndarray], bool]:
    s = np.asarray(spectrum, dtype=np.float64)
    n = np.asarray(noise, dtype=np.float64)
    single = s.ndim == 1
    if single:
        s = s[None, :]
        n = n[None, :]
    if s.ndim != 2 or s.shape[1] != N_BINS:
        raise ValueError(f"spectrum must have shape (N, {N_BINS}) or ({N_BINS},), got {spectrum.shape}")
    if n.shape != s.shape:
        raise ValueError(f"noise shape {noise.shape} does not match spectrum shape {spectrum.shape}")
    if not (np.isfinite(s).all() and np.isfinite(n).all()):
        raise ValueError("spectrum and noise must contain only finite values")
    if (n <= 0).any():
        raise ValueError("noise (depth_err) must be strictly positive in every bin")
    a_out: Optional[np.ndarray] = None
    if aux is not None:
        a = np.asarray(aux, dtype=np.float64)
        if single and a.ndim == 1:
            a = a[None, :]
        if a.ndim != 2 or a.shape[0] != s.shape[0] or a.shape[1] != N_AUX_FEATURES:
            raise ValueError(f"aux must have shape (N, {N_AUX_FEATURES}), got {aux.shape}")
        if not np.isfinite(a).all():
            raise ValueError("aux must contain only finite values")
        a_out = a
    return s, n, a_out, single


def extract_raw_features(spectrum: np.ndarray, noise: np.ndarray, aux: Optional[np.ndarray] = None) -> np.ndarray:
    """Computes the 106-D (or 115-D with aux) raw feature vector before training-set standardisation."""
    s, n, a, single = _as_2d(spectrum, noise, aux)
    mean_d = s.mean(axis=1)
    std_d = s.std(axis=1, ddof=0)
    mean_pos = np.maximum(mean_d, EPS_DEPTH)
    std_pos = np.maximum(std_d, EPS_DEPTH)
    noise_pos = np.maximum(n, EPS_NOISE)

    norm_spec = (s - mean_d[:, None]) / std_pos[:, None]
    log_scale = np.stack([np.log10(mean_pos), np.log10(std_pos)], axis=1)
    log_rel_noise = np.log10(noise_pos / std_pos[:, None])
    parts = [norm_spec, log_scale, log_rel_noise]
    if a is not None:
        parts.append(np.log10(np.maximum(a, EPS_AUX)))
    out = np.concatenate(parts, axis=1)
    return out[0] if single else out


def add_noise_realisation(spectrum: np.ndarray, noise: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Draws d + N(0, sigma^2) per bin (protocol deviation D5)."""
    s = np.asarray(spectrum, dtype=np.float64)
    n = np.asarray(noise, dtype=np.float64)
    return s + rng.normal(0.0, n, size=s.shape)


@dataclass(frozen=True)
class FeatureScaler:
    """Training-set mean/std scaler for input features X and 6-parameter targets Y."""

    x_mean: np.ndarray
    x_std: np.ndarray
    y_mean: np.ndarray
    y_std: np.ndarray
    include_aux: bool = False

    @property
    def n_features(self) -> int:
        return int(self.x_mean.shape[0])

    @property
    def n_targets(self) -> int:
        return int(self.y_mean.shape[0])

    @classmethod
    def fit(cls, spectrum: np.ndarray, noise: np.ndarray, targets: np.ndarray,
            aux: Optional[np.ndarray] = None) -> "FeatureScaler":
        raw_x = extract_raw_features(spectrum, noise, aux=aux)
        y = np.asarray(targets, dtype=np.float64)
        if y.ndim != 2 or y.shape[0] != raw_x.shape[0]:
            raise ValueError(f"targets shape {y.shape} incompatible with {raw_x.shape[0]} spectra")
        x_mean = raw_x.mean(axis=0)
        x_std = np.maximum(raw_x.std(axis=0, ddof=0), EPS_STD)
        y_mean = y.mean(axis=0)
        y_std = np.maximum(y.std(axis=0, ddof=0), EPS_STD)
        return cls(x_mean=x_mean, x_std=x_std, y_mean=y_mean, y_std=y_std, include_aux=aux is not None)

    def transform_x(self, spectrum: np.ndarray, noise: np.ndarray, aux: Optional[np.ndarray] = None) -> np.ndarray:
        if (aux is not None) != self.include_aux:
            raise ValueError(f"scaler expects include_aux={self.include_aux}, got aux={'given' if aux is not None else 'None'}")
        raw_x = extract_raw_features(spectrum, noise, aux=aux)
        return (raw_x - self.x_mean) / self.x_std

    def transform_y(self, targets: np.ndarray) -> np.ndarray:
        y = np.asarray(targets, dtype=np.float64)
        return (y - self.y_mean) / self.y_std

    def inverse_transform_y(self, z: np.ndarray) -> np.ndarray:
        arr = np.asarray(z, dtype=np.float64)
        return arr * self.y_std + self.y_mean

    def to_arrays(self) -> Dict[str, np.ndarray]:
        return {
            "scaler_x_mean": self.x_mean.astype(np.float64),
            "scaler_x_std": self.x_std.astype(np.float64),
            "scaler_y_mean": self.y_mean.astype(np.float64),
            "scaler_y_std": self.y_std.astype(np.float64),
            "scaler_include_aux": np.array(int(self.include_aux), dtype=np.int8),
        }

    @classmethod
    def from_arrays(cls, data: Dict[str, np.ndarray]) -> "FeatureScaler":
        return cls(
            x_mean=np.asarray(data["scaler_x_mean"], dtype=np.float64),
            x_std=np.asarray(data["scaler_x_std"], dtype=np.float64),
            y_mean=np.asarray(data["scaler_y_mean"], dtype=np.float64),
            y_std=np.asarray(data["scaler_y_std"], dtype=np.float64),
            include_aux=bool(int(data["scaler_include_aux"])),
        )
