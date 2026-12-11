"""Data facts quoted in docs/ml/data.md that are not in data-manifest.json, computed from the data
(writes docs/ml/evidence/data-checks.json). Needs numpy and h5py only.

    python ml/scripts/data_checks.py --data <prepared folder> [--root <raw ABC folder>]

  - generation-parameter ranges of the training split (min, max, median)          -> data.md section 4
  - median |second difference| / its expected white-noise sigma over the Level-2 spectra (0.67 would mean the
    spectra carry one noise realisation)                                            -> data.md finding 4, D5
  - coverage of the nested-sampling 68 / 95 % intervals on the validation split  -> data.md finding 4, D5
  - with --root: number of Level-1 instances with a nested-sampling retrieval (all_target.hdf5)
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml import PARAMETERS  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "docs", "ml", "evidence", "data-checks.json")
TRAIN, VAL = 0, 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True)
    ap.add_argument("--root", help="raw ABC folder with Level1Data/ (optional)")
    a = ap.parse_args(argv)
    d = np.load(os.path.join(a.data, "dataset.npz"))
    ns = np.load(os.path.join(a.data, "ns_summary.npz"))
    l2 = d["source"] == 0
    keep, split = d["keep"], d["split"]
    tr = l2 & keep & (split == TRAIN)
    va = l2 & keep & (split == VAL) & ns["has_trace"]
    p = d["params"][tr]
    ranges = {c: {"min": float(p[:, j].min()), "max": float(p[:, j].max()), "median": float(np.median(p[:, j]))}
              for j, c in enumerate(PARAMETERS)}
    s, n = d["spectrum"][l2], d["noise"][l2]
    d2 = s[:, :-2] - 2 * s[:, 1:-1] + s[:, 2:]
    sig = np.sqrt(n[:, :-2] ** 2 + 4 * n[:, 1:-1] ** 2 + n[:, 2:] ** 2)
    ratio = float(np.median(np.abs(d2) / sig))
    q, y = ns["quantiles"][va], d["params"][va]
    cov68 = ((y >= q[:, 1]) & (y <= q[:, 3])).mean(0)
    cov95 = ((y >= q[:, 0]) & (y <= q[:, 4])).mean(0)
    out = {"source": os.path.basename(os.path.normpath(a.data)), "train_parameter_ranges": ranges,
           "second_difference_ratio_median_level2": ratio,
           "second_difference_ratio_white_noise_expected": 0.6745,   # median of |N(0, 1)|
           "ns_coverage_validation": {"n": int(va.sum()), "cov68": dict(zip(PARAMETERS, map(float, cov68))),
                                      "cov95": dict(zip(PARAMETERS, map(float, cov95)))}}
    if a.root:
        import h5py
        with h5py.File(os.path.join(a.root, "Level1Data/Level1Data/all_target.hdf5"), "r") as h:
            out["level1_instances_with_retrieval"] = int(sum(1 for k in h if h[k]["tracedata"].ndim == 2
                                                             and h[k]["tracedata"].shape[0] > 0))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, indent=1)
    print(json.dumps(out, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
