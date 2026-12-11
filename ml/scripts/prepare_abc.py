"""Prepares the ABC release for training and evaluation (BA US-1.1, US-4.4).

    python ml/scripts/prepare_abc.py --root <folder with Level1Data/ and Level2Data/> --out <folder>
    python ml/scripts/prepare_abc.py ... --only spectra2     # one step (machines that limit the run time)

Reads the raw release, checks its format, matches Level 1 to Level 2, cleans, splits by planet configuration,
summarises the nested-sampling posteriors and writes:

  dataset.npz      ids, source (0 = Level 2, 1 = Level 1 only), spectrum and noise (float64), generation parameters,
                   auxiliary values (SI), configuration group, keep mask, split (-1 for Level 1 only)
  ns_summary.npz   has_trace, quantiles (2.5/16/50/84/97.5 %), mean, std of every nested-sampling posterior
  ns_samples.npz   500 equally weighted draws for each instance with a retrieval in heldout and level1_only
  grid.npz         wavelength and bin width (52 bins)
  manifest.json    SHA-256 and size of every raw and output file, counts, checks, cleaning, split sizes

The expensive reads are cached in <out>/cache/ (steps spectra2, spectra1, traces2, traces1, draws, hash), so the
script can be run step by step and resumed; the final step `assemble` writes the files above. Needs numpy and h5py.
The raw data are never copied into the repository.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml import abc_data as A  # noqa: E402
from exo_ml import splits as S  # noqa: E402

N_DRAWS = 500
SEED = 20261205
STEPS = ["spectra2", "spectra1", "traces2", "split", "traces1", "draws", "hash", "assemble"]


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


class Prep:
    def __init__(self, root: str, out: str, seed: int, heldout_traced: int, val_fraction: float):
        self.root, self.out, self.seed = root, out, seed
        self.heldout_traced, self.val_fraction = heldout_traced, val_fraction
        self.cache = os.path.join(out, "cache")
        os.makedirs(self.cache, exist_ok=True)

    def path(self, name: str) -> str:
        return os.path.join(self.cache, name + ".npz")

    def have(self, name: str) -> bool:
        return os.path.exists(self.path(name))

    def load(self, name: str):
        return np.load(self.path(name), allow_pickle=False)

    def save(self, name: str, **arrays) -> None:
        tmp = self.path(name) + ".tmp.npz"
        np.savez(tmp, **arrays)
        os.replace(tmp, self.path(name))

    # --- steps -------------------------------------------------------------------------------------------------
    def spectra2(self) -> None:
        s = A.read_spectra(os.path.join(self.root, A.LEVEL2_SPECTRA))
        self.save("spectra2", ids=s.ids, spectrum=s.spectrum, noise=s.noise, wavelength=s.wavelength, width=s.width)

    def spectra1(self) -> None:
        s = A.read_spectra(os.path.join(self.root, A.LEVEL1_SPECTRA))
        self.save("spectra1", ids=s.ids, spectrum=s.spectrum, noise=s.noise, wavelength=s.wavelength, width=s.width)

    def traces2(self) -> None:
        ids = self.load("spectra2")["ids"]
        has, q, m, sd, _ = A.read_traces(os.path.join(self.root, A.LEVEL2_TRACES), ids)
        self.save("traces2", has=has, quantiles=q, mean=m, std=sd)

    def tables(self):
        _, fm = A.read_table(os.path.join(self.root, A.LEVEL2_FM), A.FM_COLUMNS)
        _, aux = A.read_table(os.path.join(self.root, A.LEVEL2_AUX), A.AUX_COLUMNS)
        _, quart = A.read_table(os.path.join(self.root, A.LEVEL2_QUARTILES), A.QUARTILE_COLUMNS)
        h1, t1 = A.read_table(os.path.join(self.root, A.LEVEL1_TABLE))
        for need in ("planet_temp_model", "planet_mass", "planet_radius", *[f"{m}_model" for m in A.LEVEL1_MOLECULES]):
            if need not in h1:
                raise A.FormatError(f"all_data.csv has no column {need}")
        return fm, aux, quart, h1, t1

    def split(self) -> None:
        """Matching, checks, configuration groups, cleaning and the split (cheap; cached for the later steps)."""
        s2, s1 = self.load("spectra2"), self.load("spectra1")
        if not (np.array_equal(s1["wavelength"], s2["wavelength"]) and np.array_equal(s1["width"], s2["width"])):
            raise A.FormatError("Level 1 and Level 2 wavelength grids differ")
        ids2, ids1 = s2["ids"], s1["ids"]
        fm, aux, quart, h1, t1 = self.tables()
        if set(fm) != set(ids2.tolist()) or set(aux) != set(ids2.tolist()) or set(quart) != set(ids2.tolist()):
            raise A.FormatError("Level 2 tables and spectra have different planet IDs")
        if set(t1) != set(ids1.tolist()):
            raise A.FormatError("Level 1 table and spectra have different planet IDs")
        spec2, spec1 = s2["spectrum"], s1["spectrum"]
        key2 = {s.tobytes(): k for k, s in enumerate(spec2)}
        match = np.array([key2.get(s.tobytes(), -1) for s in spec1])          # row in Level 2, -1 = Level 1 only
        l1_only = match < 0
        k2 = match[~l1_only]
        p1 = A.level1_parameters(t1, h1, ids1)
        fm_mat = A.table_matrix(fm, ids2)
        diff = float(np.nanmax(np.abs(p1[~l1_only] - fm_mat[k2])))
        if diff > 1e-9:
            raise A.FormatError("generation parameters of matched instances differ between Level 1 and Level 2")
        noise_same = bool(np.array_equal(s1["noise"][~l1_only], s2["noise"][k2]))

        aux1 = A.level1_aux(t1, h1, ids1)
        keys1 = A.configuration_keys(aux1)
        group2 = np.full(len(ids2), -1, dtype=np.int64)
        group2[k2] = keys1[~l1_only]
        missing = group2 < 0
        if missing.any():
            group2[missing] = A.configuration_keys(A.table_matrix(aux, ids2[missing])) + keys1.max() + 1
        aux2 = A.table_matrix(aux, ids2)

        keep2, clean2 = A.cleaning_mask(spec2, s2["noise"], aux2)
        keep1, clean1 = A.cleaning_mask(spec1[l1_only], s1["noise"][l1_only], aux1[l1_only])

        t2 = self.load("traces2")
        has2, q2 = t2["has"], t2["quantiles"]
        qt = A.table_matrix(quart, ids2)
        med_table = qt[has2][:, [1, 4, 7, 10, 13, 16]]
        dq = np.abs(q2[has2][:, 2, :] - med_table)
        if np.any(np.nanmedian(dq, 0) > 0.05 * np.array([100, 1, 1, 1, 1, 1])):
            raise A.FormatError("trace columns do not follow the quartile table order")

        split2 = np.full(len(ids2), -9, dtype=np.int8)
        split2[keep2] = S.group_split(group2[keep2], has2[keep2], seed=self.seed, heldout_traced=self.heldout_traced,
                                      val_fraction=self.val_fraction)
        S.check_disjoint(group2[keep2], split2[keep2])
        train_groups = set(group2[split2 == S.SPLIT_CODES["train"]].tolist())
        l1_in_train = np.array([g in train_groups for g in keys1[l1_only]])
        checks = {
            "level2_instances": int(len(ids2)), "level1_instances": int(len(ids1)),
            "level1_matching_level2": int((~l1_only).sum()), "level1_only": int(l1_only.sum()),
            "level2_without_level1_match": int(len(ids2) - len(set(k2.tolist()))),
            "max_abs_diff_level1_vs_fm_on_matched": diff, "noise_identical_on_matched": noise_same,
            "level2_with_retrieval": int(has2.sum()), "quartiles_rows_nonempty": int(np.isfinite(qt[:, 0]).sum()),
            "median_abs_diff_trace_median_vs_quartiles": [float(x) for x in np.nanmedian(dq, 0)],
            "max_abs_diff_trace_median_vs_quartiles": [float(x) for x in np.nanmax(dq, 0)],
            "level2_configurations": int(len(np.unique(group2))),
        }
        self.save("split", match=match, l1_only=l1_only, fm=fm_mat, p1=p1, aux2=aux2, aux1=aux1, group2=group2,
                  group1=keys1, keep2=keep2, keep1=keep1, split2=split2, l1_in_train=l1_in_train,
                  checks=np.array(json.dumps({"checks": checks, "cleaning": {"level2": clean2, "level1_only": clean1}})))

    def traces1(self) -> None:
        sp = self.load("split")
        ids1 = self.load("spectra1")["ids"][sp["l1_only"]]
        has, q, m, sd, _ = A.read_traces(os.path.join(self.root, A.LEVEL1_TRACES), ids1)
        self.save("traces1", has=has, quantiles=q, mean=m, std=sd)

    def draws(self) -> None:
        sp = self.load("split")
        ids2 = self.load("spectra2")["ids"]
        has2 = self.load("traces2")["has"]
        ids1 = self.load("spectra1")["ids"][sp["l1_only"]]
        has1 = self.load("traces1")["has"]
        held = ids2[(sp["split2"] == S.SPLIT_CODES["heldout"]) & has2]
        d2 = A.read_traces(os.path.join(self.root, A.LEVEL2_TRACES), held, N_DRAWS, set(held.tolist()), self.seed)[4]
        sel1 = ids1[has1 & sp["keep1"]]
        d1 = A.read_traces(os.path.join(self.root, A.LEVEL1_TRACES), sel1, N_DRAWS, set(sel1.tolist()), self.seed + 1)[4]
        order = [(0, i) for i in sorted(d2)] + [(1, i) for i in sorted(d1)]
        self.save("draws", ids=np.array([i for _, i in order], np.int64), source=np.array([s for s, _ in order], np.int8),
                  samples=np.stack([(d2 if s == 0 else d1)[i] for s, i in order]))

    def hash(self) -> None:
        inv = A.file_inventory(self.root)
        self.save("hash", inventory=np.array(json.dumps(inv)))

    def assemble(self) -> None:
        s2, s1, sp = self.load("spectra2"), self.load("spectra1"), self.load("split")
        t2, t1, dr = self.load("traces2"), self.load("traces1"), self.load("draws")
        info = json.loads(str(sp["checks"]))
        l1_only = sp["l1_only"]
        n2, n1 = len(s2["ids"]), int(l1_only.sum())
        dataset = {
            "ids": np.concatenate([s2["ids"], s1["ids"][l1_only]]),
            "source": np.concatenate([np.zeros(n2, np.int8), np.ones(n1, np.int8)]),
            "spectrum": np.concatenate([s2["spectrum"], s1["spectrum"][l1_only]]),
            "noise": np.concatenate([s2["noise"], s1["noise"][l1_only]]),
            "params": np.concatenate([sp["fm"], sp["p1"][l1_only]]),
            "aux": np.concatenate([sp["aux2"], sp["aux1"][l1_only]]),
            "group": np.concatenate([sp["group2"], sp["group1"][l1_only]]),
            "keep": np.concatenate([sp["keep2"], sp["keep1"]]),
            "split": np.concatenate([sp["split2"], np.full(n1, -1, np.int8)]),
            "level1_config_in_train": np.concatenate([np.zeros(n2, bool), sp["l1_in_train"]]),
        }
        np.savez_compressed(os.path.join(self.out, "dataset.npz"), **dataset)
        has = np.concatenate([t2["has"], t1["has"]])
        np.savez_compressed(os.path.join(self.out, "ns_summary.npz"), has_trace=has,
                            quantiles=np.concatenate([t2["quantiles"], t1["quantiles"]]),
                            mean=np.concatenate([t2["mean"], t1["mean"]]), std=np.concatenate([t2["std"], t1["std"]]),
                            levels=np.array(A.NS_QUANTILES))
        np.savez_compressed(os.path.join(self.out, "ns_samples.npz"), ids=dr["ids"], source=dr["source"],
                            samples=dr["samples"])
        np.savez_compressed(os.path.join(self.out, "grid.npz"), wavelength=s2["wavelength"], width=s2["width"])

        src, kp, spl = dataset["source"], dataset["keep"], dataset["split"]
        sizes = {}
        for name, code in S.SPLIT_CODES.items():
            sel = (src == 0) & kp & (spl == code)
            sizes[name] = {"instances": int(sel.sum()), "with_retrieval": int((sel & has).sum()),
                           "configurations": int(len(np.unique(dataset["group"][sel])))}
        sel = (src == 1) & kp
        sizes["level1_only"] = {"instances": int(sel.sum()), "with_retrieval": int((sel & has).sum()),
                                "with_retrieval_config_not_in_train":
                                    int((sel & has & ~dataset["level1_config_in_train"]).sum())}
        sizes["excluded_by_cleaning"] = {"level2": int(((src == 0) & ~kp).sum()), "level1_only": int(((src == 1) & ~kp).sum()),
                                         "level2_with_retrieval": int(((src == 0) & ~kp & has).sum())}
        info["checks"]["level1_only_with_retrieval"] = int(t1["has"].sum())
        raw = json.loads(str(self.load("hash")["inventory"])) if self.have("hash") else []
        outputs = []
        for f in ("dataset.npz", "ns_summary.npz", "ns_samples.npz", "grid.npz"):
            p = os.path.join(self.out, f)
            outputs.append({"path": f, "bytes": os.path.getsize(p), "sha256": A.sha256_file(p)})
        manifest = {
            "dataset": "ABC (Atmospheric Big Challenge) database, Zenodo record 6770103 version 1",
            "doi": "10.5281/zenodo.6770103", "licence": "CC BY 4.0",
            "attribution": "Changeat, Q. & Yip, K. H. (2023), RAS Techniques and Instruments 2(1), 45-61",
            "prepared": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "script": "ml/scripts/prepare_abc.py", "seed": self.seed, "heldout_traced_target": self.heldout_traced,
            "val_fraction": self.val_fraction, "ns_draws_per_instance": N_DRAWS,
            "raw_files": raw, "outputs": outputs, "checks": info["checks"],
            "cleaning": {**info["cleaning"], "rules": {"max_depth": A.MAX_DEPTH,
                                                       "max_depth_to_geometric": A.MAX_DEPTH_TO_GEOMETRIC}},
            "splits": sizes,
        }
        with open(os.path.join(self.out, "manifest.json"), "w") as f:
            json.dump(manifest, f, indent=2)
        print(json.dumps({k: manifest[k] for k in ("checks", "cleaning", "splits")}, indent=2))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", choices=STEPS, help="run one step (its inputs must be cached)")
    ap.add_argument("--no-hash", action="store_true", help="skip SHA-256 of the raw files (development only)")
    ap.add_argument("--heldout-traced", type=int, default=2200)
    ap.add_argument("--val-fraction", type=float, default=0.1)
    ap.add_argument("--seed", type=int, default=SEED)
    a = ap.parse_args(argv)
    p = Prep(a.root, a.out, a.seed, a.heldout_traced, a.val_fraction)
    steps = [a.only] if a.only else [s for s in STEPS if not (s == "hash" and a.no_hash)]
    for s in steps:
        if s != "assemble" and p.have(s) and not a.only:
            log(f"{s}: cached")
            continue
        t = time.time()
        log(f"{s}: running")
        getattr(p, s)()
        log(f"{s}: done in {time.time() - t:.1f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
