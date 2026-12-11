"""Runs the exo_ml and services/inference test suites with branch coverage and saves the output as evidence
(docs/ml/evidence/coverage-ml.txt, coverage-inference.txt) for ml/scripts/write_ml_docs.py.

    python ml/scripts/write_coverage_evidence.py [--inference-python <python with services/inference requirements>]

Each file starts with the command, the date and the Python/platform used, followed by the unittest summary
("Ran N tests ... OK") and the `coverage report` table. The script fails (exit 1) when a suite fails or a coverage
gate (.coveragerc fail_under) is not met, so no failing run is saved as evidence.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EV = os.path.join(ROOT, "docs", "ml", "evidence")


def run_suite(python: str, cwd: str, unittest_args: list) -> tuple[int, str, str]:
    env = dict(os.environ, MLFLOW_DISABLE_TELEMETRY="true", PYTHONHASHSEED="0")
    for f in (".coverage",):
        p = os.path.join(cwd, f)
        if os.path.exists(p):
            os.remove(p)
    t = subprocess.run([python, "-m", "coverage", "run", "-m", "unittest", *unittest_args], cwd=cwd, env=env,
                       capture_output=True, text=True)
    tests = "\n".join(line for line in t.stderr.splitlines() if line.startswith(("Ran ", "OK", "FAILED")))
    r = subprocess.run([python, "-m", "coverage", "report"], cwd=cwd, env=env, capture_output=True, text=True)
    version = subprocess.run([python, "-c", "import platform,sys;print(sys.version.split()[0], platform.platform())"],
                             capture_output=True, text=True).stdout.strip()
    code = t.returncode or r.returncode
    return code, f"{tests}\n\n{r.stdout.strip()}\n", version


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ml-python", default=sys.executable)
    ap.add_argument("--inference-python", default=sys.executable)
    a = ap.parse_args(argv)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    suites = [("coverage-ml.txt", a.ml_python, os.path.join(ROOT, "ml"), ["discover", "-s", "tests"],
               "cd ml && python -m coverage run -m unittest discover -s tests && python -m coverage report"),
              ("coverage-inference.txt", a.inference_python, os.path.join(ROOT, "services", "inference"), [],
               "cd services/inference && python -m coverage run -m unittest && python -m coverage report")]
    status = 0
    for name, python, cwd, args, command in suites:
        code, body, version = run_suite(python, cwd, args)
        if code:
            print(f"FAIL {name}: tests or coverage gate failed (exit {code}); evidence not written")
            print(body)
            status = 1
            continue
        os.makedirs(EV, exist_ok=True)
        with open(os.path.join(EV, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(f"# Command: {command}\n# Run: {stamp}, Python {version}\n\n{body}")
        print(f"PASS {name}: " + " | ".join(line for line in body.splitlines() if line.startswith(("Ran ", "TOTAL"))))
    return status


if __name__ == "__main__":
    sys.exit(main())
