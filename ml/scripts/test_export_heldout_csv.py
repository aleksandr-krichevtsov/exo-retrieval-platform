"""Unit tests for `ml/scripts/export_heldout_csv.py` (the input of the K1 / K4 benchmark)."""
from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import os
import tarfile
import tempfile
import time
import unittest

import numpy as np

from exo_ml.features import add_noise_realisation

_SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "export_heldout_csv.py")
_spec = importlib.util.spec_from_file_location("export_heldout_csv", _SCRIPT)
X = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
_spec.loader.exec_module(X)

NOISE_SEED = 3
BINS = 5


def make_processed(root: str, n: int = 60) -> None:
    """A tiny processed folder with the arrays prepare_abc.py writes; the split pattern is known."""
    rng = np.random.default_rng(1)
    ids = np.arange(1000, 1000 + n, dtype=np.int64)
    source = np.zeros(n, np.int8)
    source[-5:] = 1                                   # Level-1-only rows: never selected
    split = np.tile(np.array([0, 1, 2, 2], np.int8), n // 4 + 1)[:n]
    keep = np.ones(n, bool)
    keep[2::10] = False                               # cleaned away
    has_trace = np.ones(n, bool)
    has_trace[3::7] = False                           # no nested-sampling posterior
    np.savez(os.path.join(root, "dataset.npz"), ids=ids, source=source, split=split, keep=keep,
             spectrum=0.01 + 0.001 * rng.random((n, BINS)), noise=1e-5 + 1e-6 * rng.random((n, BINS)))
    np.savez(os.path.join(root, "ns_summary.npz"), has_trace=has_trace)
    # descending, as in ABC: the exporter must sort the rows
    np.savez(os.path.join(root, "grid.npz"), wavelength=np.linspace(7.28, 0.55, BINS), width=np.ones(BINS))
    with open(os.path.join(root, "protocol.json"), "w", encoding="utf-8") as f:
        json.dump({"seeds": {"heldout_noisy_realisation": NOISE_SEED}}, f)


class TestExportHeldoutCsv(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.processed = os.path.join(self.tmp.name, "processed")
        os.makedirs(self.processed)
        make_processed(self.processed)
        self.protocol = os.path.join(self.processed, "protocol.json")

    def run_export(self, name: str, n: int, seed: int, archive: bool = False) -> dict:
        return X.export(self.processed, os.path.join(self.tmp.name, name), n, seed, archive, self.protocol)

    def expected(self) -> dict:
        """The noisy held-out inputs computed the way run_experiments.py does it, independently of the exporter."""
        ds = np.load(os.path.join(self.processed, "dataset.npz"))
        has_trace = np.load(os.path.join(self.processed, "ns_summary.npz"))["has_trace"]
        sel = (ds["source"] == 0) & ds["keep"] & (ds["split"] == 2)
        noisy = add_noise_realisation(ds["spectrum"][sel], ds["noise"][sel], np.random.default_rng(NOISE_SEED))
        keep = has_trace[sel]
        return {int(i): (s, e) for i, s, e in zip(ds["ids"][sel][keep], noisy[keep], ds["noise"][sel][keep])}

    def test_files_hold_the_noisy_heldout_inputs_of_the_evaluation(self) -> None:
        m = self.run_export("out", 8, 5)
        expected = self.expected()
        self.assertEqual(m["count"], 8)
        self.assertIn(f"seed {NOISE_SEED}", m["inputs"])
        for entry in m["files"]:
            self.assertIn(entry["abcId"], expected, "only held-out, Level 2, kept rows with a posterior")
            with open(os.path.join(self.tmp.name, "out", "spectra", entry["file"]), newline="") as f:
                rows = list(csv.reader(f))
            self.assertEqual(rows[0], ["wavelength_um", "depth", "depth_err"])
            self.assertEqual(len(rows), 1 + BINS)
            wavelengths = [float(r[0]) for r in rows[1:]]
            self.assertEqual(wavelengths, sorted(wavelengths), "rows from short to long wavelength")
            depth, err = expected[entry["abcId"]]
            np.testing.assert_allclose([float(r[1]) for r in rows[1:]], depth[::-1], atol=1e-8)
            np.testing.assert_allclose([float(r[2]) for r in rows[1:]], err[::-1], atol=1e-8)

    def test_manifest_carries_checksums_and_the_attribution(self) -> None:
        m = self.run_export("out", 6, 2)
        with open(os.path.join(self.tmp.name, "out", "manifest.json"), encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertEqual(manifest["files"], m["files"])
        self.assertEqual(manifest["licence"]["name"], "CC BY 4.0")
        self.assertIn("10.5281/zenodo.6770103", manifest["licence"]["attribution"])
        self.assertEqual(manifest["grid"], {"bins": BINS, "firstUm": 0.55, "lastUm": 7.28})
        for entry in manifest["files"]:
            with open(os.path.join(self.tmp.name, "out", "spectra", entry["file"]), "rb") as f:
                self.assertEqual(hashlib.sha256(f.read()).hexdigest(), entry["sha256"])

    def test_same_seed_same_files_other_seed_other_files(self) -> None:
        a = self.run_export("a", 6, 11)
        b = self.run_export("b", 6, 11)
        c = self.run_export("c", 6, 12)
        self.assertEqual(a["files"], b["files"])
        self.assertNotEqual([e["abcId"] for e in a["files"]], [e["abcId"] for e in c["files"]])

    def test_archive_is_byte_identical_across_runs_and_holds_every_file(self) -> None:
        a = self.run_export("a", 6, 3, archive=True)
        time.sleep(1.1)  # a gzip header with the current time would differ now
        b = self.run_export("b", 6, 3, archive=True)
        self.assertEqual(a["archiveSha256"], b["archiveSha256"])
        with tarfile.open(os.path.join(self.tmp.name, "a", "abc-heldout-6.tar.gz")) as tar:
            names = tar.getnames()
        self.assertIn("manifest.json", names)
        self.assertEqual(len([n for n in names if n.startswith("spectra/")]), 6)

    def test_too_many_requested_is_an_error_and_writes_nothing(self) -> None:
        with self.assertRaises(SystemExit) as ctx:
            self.run_export("out", 10_000, 1)
        self.assertIn("only", str(ctx.exception))
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, "out", "manifest.json")))


if __name__ == "__main__":
    unittest.main()
