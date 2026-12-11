"""Reading and checking the ABC release (Zenodo 10.5281/zenodo.6770103, version 1, CC BY 4.0).

Layout of the release, as found in the files (checked 5 December 2026; the record page does not describe it):

  Level2Data/Level2Data/
    SpectralData.hdf5            one group per instance "Planet_<id>" with datasets instrument_wlgrid,
                                 instrument_spectrum, instrument_noise, instrument_width, each of 52 values
    AuxillaryTable.csv           planet_ID + 9 stellar and planetary values (SI units: kg, m, days, AU, K, m/s^2)
    Ground Truth Package/
      FM_Parameter_Table.csv     planet_ID, planet_temp, log_H2O, log_CO2, log_CH4, log_CO, log_NH3 —
                                 the forward-model (generation) parameters of every instance
      QuartilesTable.csv         16/50/84 % quantiles of the nested-sampling posterior (empty for instances
                                 without a retrieval)
      Tracedata.hdf5             "Planet_<id>": tracedata (n, 6) and weights (n,) of the nested-sampling run;
                                 an empty data set when the instance has no retrieval
  Level1Data/Level1Data/
    observations.hdf5, all_target.hdf5, all_data.csv
                                 the whole database (105,887 instances, 26,109 with retrievals) with its own
                                 planet_ID numbering; in all_data.csv the columns planet_mass_kg and planet_radius_m
                                 hold Jupiter units (equal to planet_mass and planet_radius), not kg and m.

Level 2 holds the 91,392 training instances only (21,988 with retrievals); the official test set of the challenge
(2,997 instances) is not part of the files. 91,263 Level-1 instances have a Level-2 spectrum that is identical byte
for byte; the remaining 14,624 (4,124 with retrievals) are not in Level 2 (see docs/ml/data.md).

Only numpy, h5py and the standard library are used, so the preparation runs on a small machine.
"""
from __future__ import annotations

import csv
import hashlib
import os
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np

N_BINS = 52
FM_COLUMNS = ["planet_temp", "log_H2O", "log_CO2", "log_CH4", "log_CO", "log_NH3"]
AUX_COLUMNS = ["star_distance", "star_mass_kg", "star_radius_m", "star_temperature", "planet_mass_kg",
               "planet_orbital_period", "planet_distance", "planet_radius_m", "planet_surface_gravity"]
QUARTILE_COLUMNS = ["T_q1", "T_q2", "T_q3"] + [f"{m}_q{i}" for m in FM_COLUMNS[1:] for i in (1, 2, 3)]
LEVEL1_MOLECULES = ["H2O", "CO2", "CH4", "CO", "NH3"]
JUPITER_RADIUS_M = 7.1492e7      # equatorial radius, IAU 2015 nominal value
JUPITER_MASS_KG = 1.89813e27     # IAU 2015 nominal (GM_J / G)
NS_QUANTILES = (0.025, 0.16, 0.5, 0.84, 0.975)

LEVEL2_SPECTRA = "Level2Data/Level2Data/SpectralData.hdf5"
LEVEL2_AUX = "Level2Data/Level2Data/AuxillaryTable.csv"
LEVEL2_FM = "Level2Data/Level2Data/Ground Truth Package/FM_Parameter_Table.csv"
LEVEL2_QUARTILES = "Level2Data/Level2Data/Ground Truth Package/QuartilesTable.csv"
LEVEL2_TRACES = "Level2Data/Level2Data/Ground Truth Package/Tracedata.hdf5"
LEVEL1_SPECTRA = "Level1Data/Level1Data/observations.hdf5"
LEVEL1_TRACES = "Level1Data/Level1Data/all_target.hdf5"
LEVEL1_TABLE = "Level1Data/Level1Data/all_data.csv"
RAW_FILES = [LEVEL2_SPECTRA, LEVEL2_AUX, LEVEL2_FM, LEVEL2_QUARTILES, LEVEL2_TRACES,
             LEVEL1_SPECTRA, LEVEL1_TRACES, LEVEL1_TABLE]


class FormatError(ValueError):
    """The release does not look as documented above; the preparation stops instead of guessing."""


@dataclass
class Spectra:
    ids: np.ndarray          # (N,) int64, sorted
    spectrum: np.ndarray     # (N, 52) transit depth (Rp/Rs)^2 per bin
    noise: np.ndarray        # (N, 52) 1-sigma uncertainty of the depth
    wavelength: np.ndarray   # (52,) micrometres, identical for every instance (checked)
    width: np.ndarray        # (52,) bin width in micrometres (checked identical)


def sha256_file(path: str, chunk: int = 8 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def _planet_id(key: str) -> int:
    if not key.startswith("Planet_"):
        raise FormatError(f"unexpected group name {key!r} (expected Planet_<id>)")
    return int(key[len("Planet_"):])


def read_spectra(path: str) -> Spectra:
    """Reads every instance of an ABC spectra file (Level-2 SpectralData.hdf5 or Level-1 observations.hdf5)."""
    import h5py
    ids: List[int] = []
    spec: List[np.ndarray] = []
    noise: List[np.ndarray] = []
    wl = width = None
    with h5py.File(path, "r") as h:
        for key in h.keys():
            g = h[key]
            for name in ("instrument_wlgrid", "instrument_spectrum", "instrument_noise", "instrument_width"):
                if name not in g or g[name].shape != (N_BINS,):
                    raise FormatError(f"{path}:{key}/{name} missing or not of shape ({N_BINS},)")
            w, b = g["instrument_wlgrid"][()], g["instrument_width"][()]
            if wl is None:
                wl, width = w, b
            elif not (np.array_equal(w, wl) and np.array_equal(b, width)):
                raise FormatError(f"{path}:{key} has a different wavelength grid")
            ids.append(_planet_id(key))
            spec.append(g["instrument_spectrum"][()])
            noise.append(g["instrument_noise"][()])
    order = np.argsort(ids)
    return Spectra(np.asarray(ids, dtype=np.int64)[order], np.asarray(spec)[order], np.asarray(noise)[order],
                   np.asarray(wl), np.asarray(width))


def read_table(path: str, expected_columns: Optional[Sequence[str]] = None) -> Tuple[List[str], Dict[int, List[str]]]:
    """Reads a CSV keyed by planet_ID; checks the header when expected_columns is given."""
    with open(path, newline="") as f:
        rows = list(csv.reader(f))
    header = rows[0]
    if header[0] != "planet_ID":
        raise FormatError(f"{path}: first column is {header[0]!r}, not planet_ID")
    if expected_columns is not None and header[1:] != list(expected_columns):
        raise FormatError(f"{path}: columns {header[1:]} differ from the documented {list(expected_columns)}")
    table = {int(r[0]): r[1:] for r in rows[1:]}
    if len(table) != len(rows) - 1:
        raise FormatError(f"{path}: duplicate planet_ID")
    return header, table


def table_matrix(table: Dict[int, List[str]], ids: Iterable[int]) -> np.ndarray:
    """Float matrix of a table for the given ids (empty cells -> NaN)."""
    return np.array([[float(x) if x != "" else np.nan for x in table[int(i)]] for i in ids], dtype=np.float64)


def weighted_quantiles(samples: np.ndarray, weights: np.ndarray, qs: Sequence[float]) -> np.ndarray:
    """Quantiles of a weighted sample, per column. samples (n, d), weights (n,) -> (len(qs), d).
    Uses the midpoint rule of the weighted empirical CDF (the same definition as np.quantile with
    method='hazen' for equal weights)."""
    w = np.asarray(weights, dtype=np.float64)
    if w.ndim != 1 or len(w) != len(samples) or np.any(w < 0) or w.sum() <= 0:
        raise ValueError("weights must be non-negative, one per sample, with a positive sum")
    w = w / w.sum()
    out = np.empty((len(qs), samples.shape[1]))
    for j in range(samples.shape[1]):
        order = np.argsort(samples[:, j], kind="stable")
        x, ww = samples[order, j], w[order]
        cdf = np.cumsum(ww) - 0.5 * ww
        out[:, j] = np.interp(qs, cdf, x)
    return out


def summarize_posterior(samples: np.ndarray, weights: np.ndarray) -> Dict[str, np.ndarray]:
    """Summary of one nested-sampling posterior: quantiles NS_QUANTILES, weighted mean and standard deviation."""
    w = weights / weights.sum()
    mean = w @ samples
    std = np.sqrt(w @ (samples - mean) ** 2)
    return {"quantiles": weighted_quantiles(samples, weights, NS_QUANTILES), "mean": mean, "std": std}


def resample_posterior(samples: np.ndarray, weights: np.ndarray, n: int, rng: np.random.Generator) -> np.ndarray:
    """n equally weighted draws from a weighted nested-sampling posterior (multinomial resampling)."""
    p = weights / weights.sum()
    return samples[rng.choice(len(samples), size=n, replace=True, p=p)]


def read_traces(path: str, ids: Sequence[int], n_samples: int = 0, sample_ids: Optional[set] = None,
                seed: int = 0) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, Dict[int, np.ndarray]]:
    """Nested-sampling summaries for the given ids.

    Returns has_trace (N,), quantiles (N, 5, 6), mean (N, 6), std (N, 6) — NaN where there is no retrieval — and,
    for ids in sample_ids, n_samples equally weighted draws each (seeded)."""
    import h5py
    rng = np.random.default_rng(seed)
    n = len(ids)
    has = np.zeros(n, dtype=bool)
    q = np.full((n, len(NS_QUANTILES), 6), np.nan)
    mean = np.full((n, 6), np.nan)
    std = np.full((n, 6), np.nan)
    draws: Dict[int, np.ndarray] = {}
    with h5py.File(path, "r") as h:
        for k, pid in enumerate(ids):
            g = h[f"Planet_{int(pid)}"]
            t = g["tracedata"]
            if t.ndim != 2:            # instances without a retrieval store a scalar NaN
                continue
            if t.shape[1] != 6 or t.shape[0] == 0:
                raise FormatError(f"{path}:Planet_{pid}/tracedata has shape {t.shape}")
            x, w = t[()], g["weights"][()]
            if w.shape != (x.shape[0],):
                raise FormatError(f"{path}:Planet_{pid}/weights has shape {w.shape}")
            s = summarize_posterior(x, w)
            has[k], q[k], mean[k], std[k] = True, s["quantiles"], s["mean"], s["std"]
            if n_samples and sample_ids is not None and int(pid) in sample_ids:
                draws[int(pid)] = resample_posterior(x, w, n_samples, rng).astype(np.float32)
    return has, q, mean, std, draws


def geometric_depth(aux: np.ndarray) -> np.ndarray:
    """(Rp/Rs)^2 from AuxillaryTable rows (planet_radius_m / star_radius_m)."""
    rs = aux[:, AUX_COLUMNS.index("star_radius_m")]
    rp = aux[:, AUX_COLUMNS.index("planet_radius_m")]
    return (rp / rs) ** 2


MAX_DEPTH = 1.0
MAX_DEPTH_TO_GEOMETRIC = 4.0


def cleaning_mask(spectrum: np.ndarray, noise: np.ndarray, aux: np.ndarray) -> Tuple[np.ndarray, Dict[str, int]]:
    """True = keep. Rules (docs/ml/data.md, decision D3):
      1. every depth and uncertainty finite, uncertainty > 0;
      2. every depth < 1 (a transit cannot block more than the whole star);
      3. mean depth / (Rp/Rs)^2 < 4, i.e. the effective radius of planet + atmosphere is below twice the planet
         radius; beyond that the hydrostatic, plane-parallel atmosphere of the forward model (scale height much
         smaller than the radius) no longer holds — the tail of this ratio reaches 8e5 in the release."""
    finite = np.isfinite(spectrum).all(1) & np.isfinite(noise).all(1) & (noise > 0).all(1)
    below_one = (spectrum < MAX_DEPTH).all(1)
    ratio = spectrum.mean(1) / geometric_depth(aux)
    compact = ratio < MAX_DEPTH_TO_GEOMETRIC
    keep = finite & below_one & compact
    counts = {"not_finite": int((~finite).sum()), "depth_ge_1": int((finite & ~below_one).sum()),
              "extended_atmosphere": int((finite & below_one & ~compact).sum()), "kept": int(keep.sum())}
    return keep, counts


def level1_aux(table: Dict[int, List[str]], header: List[str], ids: Sequence[int]) -> np.ndarray:
    """Level-1 rows converted to the Level-2 auxiliary columns and SI units."""
    col = {c: header.index(c) - 1 for c in header[1:]}
    out = np.empty((len(ids), len(AUX_COLUMNS)))
    for k, pid in enumerate(ids):
        r = table[int(pid)]
        for j, c in enumerate(AUX_COLUMNS):
            v = float(r[col[c]])
            if c == "planet_mass_kg":
                v = float(r[col["planet_mass"]]) * JUPITER_MASS_KG
            elif c == "planet_radius_m":
                v = float(r[col["planet_radius"]]) * JUPITER_RADIUS_M
            out[k, j] = v
    return out


def level1_parameters(table: Dict[int, List[str]], header: List[str], ids: Sequence[int]) -> np.ndarray:
    """Generation parameters from Level-1 all_data.csv in the FM_Parameter_Table order (log10 of mixing ratios)."""
    col = {c: header.index(c) - 1 for c in header[1:]}
    out = np.empty((len(ids), 6))
    for k, pid in enumerate(ids):
        r = table[int(pid)]
        out[k, 0] = float(r[col["planet_temp_model"]])
        for j, m in enumerate(LEVEL1_MOLECULES):
            out[k, j + 1] = np.log10(float(r[col[f"{m}_model"]]))
    return out


def configuration_keys(aux: np.ndarray, decimals: int = 6) -> np.ndarray:
    """One key per planet configuration (all auxiliary values, relative rounding), used to group instances that
    share star and planet and differ only in the atmosphere (up to 19 per configuration in Level 2)."""
    rounded = np.array([[float(f"{v:.{decimals}e}") for v in row] for row in aux])
    _, keys = np.unique(rounded, axis=0, return_inverse=True)
    return keys.reshape(-1).astype(np.int64)


def file_inventory(root: str) -> List[Dict[str, object]]:
    """SHA-256 and size of every raw file (missing files raise FormatError)."""
    out = []
    for rel in RAW_FILES:
        p = os.path.join(root, rel)
        if not os.path.isfile(p):
            raise FormatError(f"missing file {rel} under {root}")
        out.append({"path": rel, "bytes": os.path.getsize(p), "sha256": sha256_file(p)})
    return out
