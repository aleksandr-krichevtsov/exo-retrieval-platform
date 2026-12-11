"""Shared helpers of the measurement scripts: environment record and JSON output."""
import json
import os
import platform
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
REPO = ROOT.parent
sys.path.insert(0, str(ROOT))


def environment() -> dict:
    cpu = "unknown"
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except OSError:
        pass
    import cryptography
    return {"python": platform.python_version(), "platform": platform.platform(), "cpu": cpu, "cpuCount": os.cpu_count(),
            "cryptography": cryptography.__version__}


def stats(samples_s: list) -> dict:
    """Summary of per-operation times in microseconds."""
    us = sorted(x * 1e6 for x in samples_s)
    return {"n": len(us), "medianUs": round(statistics.median(us), 2), "p95Us": round(us[int(0.95 * (len(us) - 1))], 2),
            "minUs": round(us[0], 2)}


def timed(fn, n: int) -> list:
    out = []
    for _ in range(n):
        t = time.perf_counter()
        fn()
        out.append(time.perf_counter() - t)
    return out


def write_json(path, obj) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(obj, indent=2, sort_keys=True) + "\n")
