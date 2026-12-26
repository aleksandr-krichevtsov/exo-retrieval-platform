#!/usr/bin/env python3
"""Writes the three spectrum files that the participants of the usability test receive (planet_a.csv, planet_b.csv, planet_c.csv).

planet_a.csv  the held-out ABC spectrum of docs/ml/examples/abc_heldout_planet_4.csv, unchanged: a normal input (task T1)
planet_b.csv  the same file without the column depth_err: an invalid file (task T2, step 1)
planet_c.csv  the same spectrum with error bars three times larger and Gaussian noise added to match them, the "noise x3" case
              of the out-of-distribution benchmark (ml/exo_ml/ood.py, B1): a valid file with an unusual input (task T2, step 2)

The input is already one noisy realisation (variance sigma^2), so noise of variance 8 sigma^2 is added to reach 9 sigma^2.
The names say nothing about the case, so that they give no hint. Python standard library only; the output is always the same.

    python docs/ux/research/materials/make_spectra.py            write the files next to this script
    python docs/ux/research/materials/make_spectra.py --check    compare the files with a fresh result, change nothing
"""
import csv
import math
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[2] / "ml" / "examples" / "abc_heldout_planet_4.csv"
SEED = 20261225
NOISE_FACTOR = 3.0


def build() -> dict:
    text = SOURCE.read_text(encoding="utf-8")
    rows = list(csv.DictReader(text.splitlines()))
    b = ["wavelength_um,depth"] + [f"{r['wavelength_um']},{r['depth']}" for r in rows]
    rng = random.Random(SEED)
    c = ["wavelength_um,depth,depth_err"]
    for r in rows:
        sigma = float(r["depth_err"])
        depth = float(r["depth"]) + rng.gauss(0.0, sigma * math.sqrt(NOISE_FACTOR**2 - 1))
        c.append(f"{r['wavelength_um']},{depth:.8f},{sigma * NOISE_FACTOR:.8f}")
    return {"planet_a.csv": text, "planet_b.csv": "\n".join(b) + "\n", "planet_c.csv": "\n".join(c) + "\n"}


def main() -> int:
    files = build()
    if "--check" in sys.argv[1:]:
        # read_text turns CR LF into LF, so a Windows checkout with autocrlf passes too
        bad = [n for n, t in files.items() if not (HERE / n).exists() or (HERE / n).read_text(encoding="utf-8") != t]
        print("files differ: " + ", ".join(bad) if bad else "3 files match")
        return 1 if bad else 0
    for name, text in files.items():
        (HERE / name).write_text(text, encoding="utf-8", newline="\n")
        print("wrote", name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
