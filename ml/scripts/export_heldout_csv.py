#!/usr/bin/env python3
"""Exports in-distribution held-out ABC spectra as platform CSV files: the input of the K1 / K4 benchmark.

BA Table 2.2 defines K1 as the wall-clock time of a batch of 1,000 in-distribution held-out spectra on the deployed
instance, and K4 as the share of the same batch that ends as a publishable record. The held-out split is the one the
model never saw (`split == heldout`) and that has nested-sampling posteriors (the 2,202-spectrum set of K2), taken
with the same mask as `ml/scripts/run_experiments.py` (`source == 0 & keep & split == heldout & has_trace`). The files hold
the noisy realisations of that evaluation (seed `heldout_noisy_realisation` of ml/configs/protocol.json), so they are the
inputs whose results K2 reports; docs/ml/examples/abc_heldout_planet_4.csv is one of them, byte for byte.

Reads  <processed>/dataset.npz, ns_summary.npz, grid.npz   (written by ml/scripts/prepare_abc.py)
Writes <out>/spectra/abc_heldout_<ABC id>.csv   wavelength_um,depth,depth_err   (the platform's upload format)
       <out>/manifest.json                     ids, SHA-256 of every file, selection rule, seed, source licence
       <out>/abc-heldout-<N>.tar.gz            (with --archive) the CSV files and the manifest, for Blob Storage

The files are derived from the ABC database (Changeat & Yip 2023, Zenodo 6770103, CC BY 4.0). Redistribution with
attribution is allowed by that licence; the manifest carries the attribution. Kaggle ADC data are never used here.

    python ml/scripts/export_heldout_csv.py --processed <dir with dataset.npz> --out <dir> --n 1000 --archive
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import sys
import tarfile
from typing import Dict, List

import numpy as np

SPLIT_HELDOUT = 2  # ml/exo_ml/splits.py: SPLIT_CODES["heldout"]
DEFAULT_SEED = 20261212
DEFAULT_PROTOCOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "configs", "protocol.json")
LICENCE = {
    "name": "CC BY 4.0",
    "url": "https://creativecommons.org/licenses/by/4.0/",
    "attribution": "Derived from the Atmospheric Big Challenge (ABC) database: Q. Changeat and K. H. Yip, RAS Techniques and "
                   "Instruments 2(1), 45-61 (2023), doi:10.1093/rasti/rzad001; data: Zenodo record 6770103, "
                   "doi:10.5281/zenodo.6770103. Changes: spectra of the held-out split re-exported as CSV files.",
}


def choose(rows: np.ndarray, n: int, seed: int) -> np.ndarray:
    if n > len(rows):
        raise SystemExit(f"only {len(rows)} held-out spectra are available, {n} requested")
    rng = np.random.default_rng(seed)
    return np.sort(rng.choice(rows, size=n, replace=False))


def csv_text(wavelength: np.ndarray, depth: np.ndarray, err: np.ndarray) -> str:
    lines = ["wavelength_um,depth,depth_err"]
    lines += [f"{w:.6f},{d:.8f},{e:.8f}" for w, d, e in zip(wavelength, depth, err)]
    return "\n".join(lines) + "\n"


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def heldout_inputs(ds: Dict[str, np.ndarray], has_trace: np.ndarray, noise_seed: int) -> Dict[str, np.ndarray]:
    """The held-out inputs exactly as the noisy K2 evaluation builds them (ml/scripts/run_experiments.py, load_splits):
    d + N(0, sigma^2) over ALL held-out rows in file order with one generator, then the rows with a posterior."""
    src, keep, split = ds["source"], ds["keep"].astype(bool), ds["split"]
    sel_ho = (src == 0) & keep & (split == SPLIT_HELDOUT)
    s = np.asarray(ds["spectrum"][sel_ho], dtype=np.float64)
    sigma = np.asarray(ds["noise"][sel_ho], dtype=np.float64)
    noisy = s + np.random.default_rng(noise_seed).normal(0.0, sigma, size=s.shape)  # exo_ml.features.add_noise_realisation
    with_ns = has_trace.astype(bool)[sel_ho]
    return {"ids": ds["ids"][sel_ho][with_ns], "spectrum": noisy[with_ns], "noise": sigma[with_ns]}


def export(processed: str, out: str, n: int, seed: int, archive: bool, protocol: str = DEFAULT_PROTOCOL) -> Dict[str, object]:
    with open(protocol, encoding="utf-8") as f:
        noise_seed = int(json.load(f)["seeds"]["heldout_noisy_realisation"])
    ds = np.load(os.path.join(processed, "dataset.npz"), allow_pickle=False)
    ns = np.load(os.path.join(processed, "ns_summary.npz"), allow_pickle=False)
    grid = np.load(os.path.join(processed, "grid.npz"), allow_pickle=False)
    wl = np.asarray(grid["wavelength"], dtype=np.float64)
    order = np.argsort(wl)  # grid.npz keeps the ABC order (long to short wavelength); the files list rows from short to long,
    wl = wl[order]          # like docs/ml/examples/abc_heldout_planet_4.csv (the platform accepts rows in any order)
    # Each item access of an .npz file reads and decompresses the whole array again: read every array once.
    arrays = {k: ds[k] for k in ("ids", "source", "keep", "split", "spectrum", "noise")}
    ho = heldout_inputs(arrays, ns["has_trace"], noise_seed)
    picked = choose(np.arange(len(ho["ids"])), n, seed)
    spectra_dir = os.path.join(out, "spectra")
    os.makedirs(spectra_dir, exist_ok=True)
    files: List[Dict[str, object]] = []
    seen = set()
    for i in picked:
        data = csv_text(wl, ho["spectrum"][i][order], ho["noise"][i][order]).encode("ascii")
        digest = sha256_bytes(data)
        if digest in seen:  # the platform refuses the same file twice for one user (409)
            raise SystemExit(f"two selected spectra give identical files (ABC id {int(ho['ids'][i])}); choose another seed")
        seen.add(digest)
        name = f"abc_heldout_{int(ho['ids'][i])}.csv"
        with open(os.path.join(spectra_dir, name), "wb") as f:
            f.write(data)
        files.append({"file": name, "abcId": int(ho["ids"][i]), "sha256": digest})
    manifest = {
        "dataset": "abc-heldout", "count": len(files), "seed": seed,
        "selection": "source == 0 (Level 2) & keep (cleaning mask) & split == heldout & has nested-sampling posterior "
                     f"(the K2 set, {len(ho['ids'])} spectra), then a seeded random choice",
        "inputs": f"noisy realisation d + N(0, sigma^2), generator seed {noise_seed} (ml/configs/protocol.json, "
                  "seeds.heldout_noisy_realisation): the same held-out inputs as the noisy K2 evaluation of "
                  "ml/scripts/run_experiments.py; depth_err = sigma",
        "grid": {"bins": int(len(wl)), "firstUm": float(wl[0]), "lastUm": float(wl[-1])},
        "sourceDatasetSha256": sha256_file(os.path.join(processed, "dataset.npz")),
        "licence": LICENCE, "files": files,
    }
    text = json.dumps(manifest, indent=2) + "\n"
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    if archive:
        path = os.path.join(out, f"abc-heldout-{len(files)}.tar.gz")
        # gzip header with time 0 and no file name: the same files always give the same archive (and SHA-256)
        with open(path, "wb") as raw_out, gzip.GzipFile(filename="", mode="wb", fileobj=raw_out, mtime=0) as gz, \
                tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as tar:
            for entry in files:
                tar.add(os.path.join(spectra_dir, entry["file"]), arcname=f"spectra/{entry['file']}", filter=_normalise)
            info = tarfile.TarInfo("manifest.json")
            raw = text.encode("utf-8")
            info.size, info.mtime, info.mode = len(raw), 0, 0o644
            tar.addfile(info, io.BytesIO(raw))
        manifest["archiveSha256"] = sha256_file(path)
        print(f"archive: {path}  sha256 {manifest['archiveSha256']}")
    return manifest


def _normalise(info: tarfile.TarInfo) -> tarfile.TarInfo:
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    info.mtime = 0
    info.mode = 0o644
    return info


def main(argv: List[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--processed", required=True, help="folder with dataset.npz, ns_summary.npz and grid.npz")
    ap.add_argument("--out", required=True, help="output folder (created)")
    ap.add_argument("--n", type=int, default=1000, help="number of spectra (the K1 batch has 1,000)")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--archive", action="store_true", help="also write abc-heldout-<n>.tar.gz")
    ap.add_argument("--protocol", default=DEFAULT_PROTOCOL, help="protocol.json with seeds.heldout_noisy_realisation")
    a = ap.parse_args(argv)
    m = export(a.processed, a.out, a.n, a.seed, a.archive, a.protocol)
    print(f"{m['count']} spectra written to {os.path.join(a.out, 'spectra')} (manifest.json next to it)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
