"""CI gate verifying that the exported surrogate bundle, ML evidence, DB seed, generated reports and inference service
stay synchronised: bundle SHA-256 = evidence = SQL seed; offline bundle and service backend give the same medians;
db/seeds/01_abc_surrogate.sql, docs/ml/README.md and docs/ml/model-card.md equal the text regenerated from the
evidence (write_db_seed.py --check, write_ml_docs.py --check)."""
from __future__ import annotations

import glob
import hashlib
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "ml"))
sys.path.insert(0, os.path.join(ROOT, "services", "inference"))

from exo_ml import PARAMETERS  # noqa: E402
from exo_ml.cli import main as cli_main, read_spectrum_file  # noqa: E402
from exo_ml.export import SurrogateBundle  # noqa: E402
from model_backend import create_backend, run_backend  # noqa: E402


def sha256_of(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    bundle_path = os.path.join(ROOT, "services", "inference", "models", "surrogate-abc-v1.npz")
    val_json = os.path.join(ROOT, "docs", "ml", "evidence", "validation_and_selection.json")
    seed_sql = os.path.join(ROOT, "db", "seeds", "01_abc_surrogate.sql")

    if not os.path.isfile(bundle_path):
        raise SystemExit(f"FAIL: missing exported model bundle {bundle_path}")
    actual_sha = sha256_of(bundle_path)

    with open(val_json, encoding="utf-8") as f:
        val_data = json.load(f)
    recorded_sha = val_data["exported_bundle"]["sha256"]
    recorded_ver = val_data["exported_bundle"]["software_version"]
    if actual_sha != recorded_sha:
        raise SystemExit(f"FAIL: bundle SHA-256 {actual_sha} != evidence SHA-256 {recorded_sha}")

    if os.path.isfile(seed_sql):
        sql_text = open(seed_sql, encoding="utf-8").read()
        if actual_sha not in sql_text:
            raise SystemExit("FAIL: db/seeds/01_abc_surrogate.sql does not carry the current bundle artifact_sha256")

    bundle = SurrogateBundle.load(bundle_path)
    backend = create_backend("surrogate", bundle_path)
    backend.load()
    if bundle.software_version != recorded_ver or backend.software_version != recorded_ver:
        raise SystemExit(f"FAIL: software_version mismatch ({bundle.software_version}, {backend.software_version}, {recorded_ver})")

    examples = sorted(glob.glob(os.path.join(ROOT, "docs", "ml", "examples", "*.csv")))
    if not examples:
        raise SystemExit("FAIL: no example 52-bin CSV found in docs/ml/examples/")
    wl, dp, er, _ = read_spectrum_file(examples[0])

    offline = bundle.predict_summary(dp, er, wavelength=wl, requested_parameters=PARAMETERS)
    online = run_backend(backend, {
        "parameters": list(PARAMETERS),
        "spectrum": [{"wavelength_um": float(w), "depth": float(d), "depth_err": float(e)} for w, d, e in zip(wl, dp, er)],
    })
    for p_off, p_on in zip(offline["parameters"], online["parameters"]):
        if abs(float(p_off["median"]) - float(p_on["median"])) > 1e-3:
            raise SystemExit(f"FAIL: offline vs service median mismatch on {p_off['code']}: {p_off} vs {p_on}")

    rc = cli_main(["info", "--bundle", bundle_path])
    if rc != 0:
        raise SystemExit(f"FAIL: exo_ml.cli info returned {rc}")

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import write_db_seed
    import write_ml_docs
    if write_db_seed.main(["--check"]) != 0:
        raise SystemExit("FAIL: db/seeds/01_abc_surrogate.sql differs from the seed regenerated from the bundle")
    if write_ml_docs.main(["--check"]) != 0:
        raise SystemExit("FAIL: docs/ml/README.md or docs/ml/model-card.md differ from the text regenerated from the evidence")

    print(f"PASS  model-code sync verified: version={recorded_ver}, sha256={actual_sha[:16]}..., 6 parameters matched")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
