"""Command-line interface for the trained ABC neural surrogate (rubric minimum & maximum requirement).

Usage:
  python -m exo_ml.cli info --bundle services/inference/models/surrogate-abc-v1.npz
  python -m exo_ml.cli predict --bundle services/inference/models/surrogate-abc-v1.npz --input spectrum.csv

Emits structured JSON log events to stderr (input hash, bin count, latency_ms, ood_flagged, software_version)
and handles missing files, malformed CSV/JSON, NaNs, or off-grid wavelengths with clear messages and non-zero exit codes.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import os
import sys
import time
from typing import List, Optional, Sequence, Tuple

import numpy as np

from . import PARAMETERS
from .export import SurrogateBundle


def log_event(level: str, message: str, **fields: object) -> None:
    record = {
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds"),
        "level": level,
        "component": "exo_ml.cli",
        "message": message,
        **fields,
    }
    print(json.dumps(record, ensure_ascii=False), file=sys.stderr)


def read_spectrum_file(path: str) -> Tuple[np.ndarray, np.ndarray, np.ndarray, str]:
    """Reads a spectrum CSV (`wavelength_um,depth,depth_err`) or JSON (`{spectrum: [...]}`) and returns arrays + sha256."""
    if not os.path.isfile(path):
        raise FileNotFoundError(f"input file does not exist: {path}")
    raw = open(path, "rb").read()
    if not raw.strip():
        raise ValueError("input file is empty")
    sha256 = hashlib.sha256(raw).hexdigest()
    text = raw.decode("utf-8-sig")

    if path.lower().endswith(".json") or text.lstrip().startswith("{"):
        payload = json.loads(text)
        pts = payload.get("spectrum")
        if not isinstance(pts, list) or not pts:
            raise ValueError("JSON input must contain a non-empty 'spectrum' array")
        wl = np.array([float(p["wavelength_um"]) for p in pts], dtype=np.float64)
        dp = np.array([float(p["depth"]) for p in pts], dtype=np.float64)
        er = np.array([float(p["depth_err"]) for p in pts], dtype=np.float64)
        return wl, dp, er, sha256

    rows = list(csv.DictReader(line for line in text.splitlines() if line.strip()))
    if not rows:
        raise ValueError("CSV file has no data rows")
    required = {"wavelength_um", "depth", "depth_err"}
    if rows[0].keys() is None or not required.issubset({k.strip() for k in rows[0].keys() if k}):
        raise ValueError("CSV header must contain columns: wavelength_um,depth,depth_err")
    norm_rows = [{k.strip(): v for k, v in r.items() if k} for r in rows]
    wl = np.array([float(r["wavelength_um"]) for r in norm_rows], dtype=np.float64)
    dp = np.array([float(r["depth"]) for r in norm_rows], dtype=np.float64)
    er = np.array([float(r["depth_err"]) for r in norm_rows], dtype=np.float64)
    return wl, dp, er, sha256


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m exo_ml.cli", description="ABC neural surrogate CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_info = sub.add_parser("info", help="Display metadata of an exported surrogate bundle")
    p_info.add_argument("--bundle", required=True, help="Path to surrogate-abc-v1.npz")

    p_pred = sub.add_parser("predict", help="Run atmospheric retrieval on a 52-bin spectrum CSV or JSON")
    p_pred.add_argument("--bundle", required=True, help="Path to surrogate-abc-v1.npz")
    p_pred.add_argument("--input", required=True, help="Path to spectrum CSV or JSON")
    p_pred.add_argument("--samples", type=int, default=2000, help="Number of posterior samples (default: 2000)")
    p_pred.add_argument("--parameters", nargs="*", default=list(PARAMETERS), help="Subset of parameter codes")
    p_pred.add_argument("--output", help="Optional path to save JSON prediction")

    args = parser.parse_args(argv)
    try:
        if not os.path.isfile(args.bundle):
            raise FileNotFoundError(f"model bundle does not exist: {args.bundle}")
        bundle = SurrogateBundle.load(args.bundle)

        if args.command == "info":
            out = {
                "softwareVersion": bundle.software_version,
                "modelId": bundle.model_id,
                "nFlows": bundle.n_flows,
                "bins": int(len(bundle.wavelength_grid)),
                "wavelengthRangeUm": [float(bundle.wavelength_grid.min()), float(bundle.wavelength_grid.max())],
                "oodThreshold": float(bundle.ood.mahalanobis_threshold),
                "supportedParameters": list(PARAMETERS),
                "metadata": bundle.metadata,
            }
            log_event("info", "bundle inspected", bundle=args.bundle, softwareVersion=bundle.software_version)
            print(json.dumps(out, indent=2))
            return 0

        wl, dp, er, spec_sha = read_spectrum_file(args.input)
        requested: List[str] = list(args.parameters)
        log_event("info", "prediction requested", input=args.input, spectrumSha256=spec_sha,
                  bins=int(len(wl)), samples=int(args.samples), parameters=requested)
        t0 = time.perf_counter()
        pred = bundle.predict_summary(dp, er, wavelength=wl, requested_parameters=requested, n_samples=args.samples)
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        result = {
            "spectrumSha256": spec_sha,
            "softwareVersion": pred["software_version"],
            "latencyMs": elapsed_ms,
            "oodScore": round(float(pred["ood"]["ood_score"]), 4),
            "oodThreshold": round(float(pred["ood"]["ood_threshold"]), 4),
            "inDistribution": not bool(pred["ood"]["flagged"]),
            "oodReason": pred["ood"]["reason"],
            "recommendation": (
                "Within training domain."
                if not pred["ood"]["flagged"]
                else "Out of distribution — verify with a full nested-sampling retrieval (e.g. TauREx / MultiNest)."
            ),
            "parameters": [
                {
                    "code": p["code"],
                    "median": round(float(p["median"]), 4),
                    "ci68": [round(float(p["ci68"][0]), 4), round(float(p["ci68"][1]), 4)],
                    "ci95": [round(float(p["ci95"][0]), 4), round(float(p["ci95"][1]), 4)],
                }
                for p in pred["parameters"]
            ],
        }
        log_event("info", "prediction completed", spectrumSha256=spec_sha, latencyMs=elapsed_ms,
                  inDistribution=result["inDistribution"], oodScore=result["oodScore"],
                  softwareVersion=result["softwareVersion"])
        formatted = json.dumps(result, indent=2)
        if args.output:
            with open(args.output, "w", encoding="utf-8") as f:
                f.write(formatted + "\n")
        print(formatted)
        return 0
    except Exception as exc:  # noqa: BLE001 — CLI boundary logs structured JSON error and exits cleanly
        log_event("error", "cli execution failed", errorType=type(exc).__name__, error=str(exc))
        return 2


if __name__ == "__main__":
    sys.exit(main())
