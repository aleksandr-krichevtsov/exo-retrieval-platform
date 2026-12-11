"""Reliability flag and out-of-distribution (OOD) benchmark (protocol section 6, BA K3a / US-4.2).

Flag triggers when EITHER condition holds:
  1. Range check: log10(mean depth) or log10(median(noise / depth)) falls outside the 0.1-99.9 %
     empirical range of the training split -> reason "transit depth or noise level outside the training range".
  2. Shape check: Mahalanobis distance of the 106-D standardised feature vector (using regularised
     training mean and covariance) exceeds the 95th percentile of the validation split
     -> reason "spectrum shape unlike the training data".

Because the platform's InferenceCompleted contract expresses OOD as a single scalar comparison
`oodScore > oodThreshold`, `combined_score` maps both checks onto the same threshold `mahalanobis_threshold`
so `combined_score > mahalanobis_threshold` holds if and only if at least one of the two checks triggers.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np

from .features import EPS_DEPTH, EPS_NOISE, FeatureScaler

REASON_RANGE = "transit depth or noise level outside the training range"
REASON_SHAPE = "spectrum shape unlike the training data"


def range_statistics(spectrum: np.ndarray, noise: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Returns (log10_mean_depth, log10_median_noise_to_depth) for shape (N, 52) or (52,)."""
    s = np.asarray(spectrum, dtype=np.float64)
    n = np.asarray(noise, dtype=np.float64)
    single = s.ndim == 1
    if single:
        s = s[None, :]
        n = n[None, :]
    log_mean_depth = np.log10(np.maximum(s.mean(axis=1), EPS_DEPTH))
    ratio = np.maximum(n, EPS_NOISE) / np.maximum(s, EPS_DEPTH)
    log_med_snr_inv = np.log10(np.median(ratio, axis=1))
    if single:
        return log_mean_depth[0], log_med_snr_inv[0]
    return log_mean_depth, log_med_snr_inv


def _normalized_box_ratio(value: np.ndarray, low: float, high: float) -> np.ndarray:
    """Returns >= 0; strictly > 1.0 iff value < low or value > high."""
    mid = 0.5 * (low + high)
    half = max(0.5 * (high - low), 1e-12)
    return np.abs(value - mid) / half


@dataclass(frozen=True)
class OODEvaluation:
    flagged: np.ndarray              # (N,) bool
    range_flagged: np.ndarray        # (N,) bool
    shape_flagged: np.ndarray        # (N,) bool
    mahalanobis: np.ndarray          # (N,) float64
    combined_score: np.ndarray       # (N,) float64 — > threshold iff flagged
    threshold: float
    reasons: List[Optional[str]]


@dataclass(frozen=True)
class OODDetector:
    """Range + Mahalanobis OOD detector fitted on train and calibrated on validation."""

    depth_bounds: Tuple[float, float]
    noise_ratio_bounds: Tuple[float, float]
    feat_mean: np.ndarray
    precision: np.ndarray
    mahalanobis_threshold: float
    ridge: float = 1e-3

    @classmethod
    def fit(
        cls,
        scaler: FeatureScaler,
        train_spectrum: np.ndarray,
        train_noise: np.ndarray,
        val_spectrum: np.ndarray,
        val_noise: np.ndarray,
        ridge: float = 1e-3,
        range_quantiles: Tuple[float, float] = (0.001, 0.999),
        val_quantile: float = 0.95,
    ) -> "OODDetector":
        if scaler.include_aux:
            raise ValueError("OODDetector operates on the 106-D spectrum-only feature space")
        d_tr, r_tr = range_statistics(train_spectrum, train_noise)
        depth_bounds = (float(np.quantile(d_tr, range_quantiles[0])), float(np.quantile(d_tr, range_quantiles[1])))
        noise_bounds = (float(np.quantile(r_tr, range_quantiles[0])), float(np.quantile(r_tr, range_quantiles[1])))

        x_tr = scaler.transform_x(train_spectrum, train_noise)
        feat_mean = x_tr.mean(axis=0)
        centered = x_tr - feat_mean
        cov = (centered.T @ centered) / max(len(x_tr) - 1, 1)
        # Note: the first 52 standardised-spectrum features sum to zero identically, so cov has a null eigenvalue;
        # Tikhonov ridge regularisation makes the covariance strictly positive-definite and well-conditioned.
        cov_reg = cov + ridge * np.eye(cov.shape[0], dtype=np.float64)
        precision = np.linalg.inv(cov_reg)

        x_val = scaler.transform_x(val_spectrum, val_noise)
        dx_val = x_val - feat_mean
        m_val = np.sqrt(np.maximum(np.einsum("ni,ij,nj->n", dx_val, precision, dx_val), 0.0))
        threshold = float(np.quantile(m_val, val_quantile))
        return cls(
            depth_bounds=depth_bounds,
            noise_ratio_bounds=noise_bounds,
            feat_mean=feat_mean,
            precision=precision,
            mahalanobis_threshold=threshold,
            ridge=ridge,
        )

    def mahalanobis_distance(self, x_scaled: np.ndarray) -> np.ndarray:
        x = np.asarray(x_scaled, dtype=np.float64)
        single = x.ndim == 1
        if single:
            x = x[None, :]
        dx = x - self.feat_mean
        m = np.sqrt(np.maximum(np.einsum("ni,ij,nj->n", dx, self.precision, dx), 0.0))
        return m[0] if single else m

    def evaluate(self, scaler: FeatureScaler, spectrum: np.ndarray, noise: np.ndarray) -> OODEvaluation:
        s = np.asarray(spectrum, dtype=np.float64)
        n = np.asarray(noise, dtype=np.float64)
        if s.ndim == 1:
            s = s[None, :]
            n = n[None, :]
        log_d, log_r = range_statistics(s, n)
        r_depth = _normalized_box_ratio(log_d, self.depth_bounds[0], self.depth_bounds[1])
        r_noise = _normalized_box_ratio(log_r, self.noise_ratio_bounds[0], self.noise_ratio_bounds[1])
        range_ratio = np.maximum(r_depth, r_noise)
        range_flag = range_ratio > 1.0

        x = scaler.transform_x(s, n)
        m_dist = self.mahalanobis_distance(x)
        tau = self.mahalanobis_threshold
        shape_flag = m_dist > tau
        flagged = range_flag | shape_flag

        # Preserve exact equivalence: combined_score > tau <=> range_flag or shape_flag.
        # Add a tiny margin when range_flag triggers near 1.0 so float rounding keeps combined_score > tau.
        range_equiv = np.where(range_flag, np.maximum(tau * range_ratio, tau + 1e-3), tau * range_ratio)
        combined = np.maximum(m_dist, range_equiv)

        reasons: List[Optional[str]] = []
        for rf, sf in zip(range_flag.tolist(), shape_flag.tolist()):
            if rf:
                reasons.append(REASON_RANGE)
            elif sf:
                reasons.append(REASON_SHAPE)
            else:
                reasons.append(None)
        return OODEvaluation(
            flagged=flagged,
            range_flagged=range_flag,
            shape_flagged=shape_flag,
            mahalanobis=m_dist,
            combined_score=combined,
            threshold=tau,
            reasons=reasons,
        )

    def to_arrays(self) -> Dict[str, np.ndarray]:
        return {
            "ood_depth_bounds": np.array(self.depth_bounds, dtype=np.float64),
            "ood_noise_ratio_bounds": np.array(self.noise_ratio_bounds, dtype=np.float64),
            "ood_feat_mean": self.feat_mean.astype(np.float64),
            "ood_precision": self.precision.astype(np.float64),
            "ood_mahalanobis_threshold": np.array(self.mahalanobis_threshold, dtype=np.float64),
            "ood_ridge": np.array(self.ridge, dtype=np.float64),
        }

    @classmethod
    def from_arrays(cls, data: Dict[str, np.ndarray]) -> "OODDetector":
        db = np.asarray(data["ood_depth_bounds"], dtype=np.float64)
        nb = np.asarray(data["ood_noise_ratio_bounds"], dtype=np.float64)
        return cls(
            depth_bounds=(float(db[0]), float(db[1])),
            noise_ratio_bounds=(float(nb[0]), float(nb[1])),
            feat_mean=np.asarray(data["ood_feat_mean"], dtype=np.float64),
            precision=np.asarray(data["ood_precision"], dtype=np.float64),
            mahalanobis_threshold=float(data["ood_mahalanobis_threshold"]),
            ridge=float(data["ood_ridge"]),
        )


def build_ood_benchmarks(
    heldout_traced_spectrum: np.ndarray,
    heldout_traced_noise: np.ndarray,
    train_spectrum: np.ndarray,
    seed_b1: int = 1,
) -> Dict[str, Tuple[np.ndarray, np.ndarray]]:
    """Builds the two OOD benchmarks specified in protocol section 6 from the 2,202 held-out spectra with NS.

      B1_noise_x3: error bars multiplied by 3 and one Gaussian realisation N(0, (3*sigma)^2) added per bin (seed 1).
      B2_depth_out_of_range: first half scaled to 1.5 * max(train mean depth), second half to 0.5 * min(train mean depth),
                             noise scaled by the exact same factor (unchanged SNR).
    """
    s = np.asarray(heldout_traced_spectrum, dtype=np.float64)
    n = np.asarray(heldout_traced_noise, dtype=np.float64)
    rng = np.random.default_rng(seed_b1)
    n_b1 = 3.0 * n
    s_b1 = np.clip(s + rng.normal(0.0, n_b1, size=s.shape), EPS_DEPTH, 0.999999)

    train_means = np.asarray(train_spectrum, dtype=np.float64).mean(axis=1)
    max_train_mean = float(train_means.max())
    min_train_mean = float(train_means.min())
    cur_means = s.mean(axis=1)
    half = len(s) // 2
    target_means = np.empty(len(s), dtype=np.float64)
    target_means[:half] = 1.5 * max_train_mean
    target_means[half:] = 0.5 * min_train_mean
    factors = target_means / np.maximum(cur_means, EPS_DEPTH)
    s_b2 = s * factors[:, None]
    n_b2 = n * factors[:, None]
    return {
        "B1_noise_x3": (s_b1, n_b1),
        "B2_depth_out_of_range": (s_b2, n_b2),
    }
