#!/usr/bin/env python3
"""Time of one surrogate prediction with 1 and 2 OpenBLAS threads, optionally under a Linux CPU quota.

Why: a container with a CPU limit still sees every core of its host, so OpenBLAS starts several threads that wait busily for
each other and use up the quota. services/inference/Dockerfile therefore pins the libraries to one thread.

    python scripts/bench-inference-threads.py                    # no quota
    sudo python scripts/bench-inference-threads.py --quota 0.25  # quota in CPUs; needs root and cgroup v1 (cpu controller)
Needs: numpy (the version of services/inference/requirements.txt) and the model file in services/inference/models/.
Prints one line per thread count. Without --quota it runs on any system, Windows included.
"""
import argparse
import csv
import os
import platform
import subprocess
import sys
import time

import numpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECTRUM = os.path.join(ROOT, "docs", "ml", "examples", "abc_heldout_planet_4.csv")
CGROUP = "/sys/fs/cgroup/cpu/exo-bench"


def child(runs: int) -> None:
    sys.path.insert(0, os.path.join(ROOT, "services", "inference"))
    from model_backend import SpectrumPoint
    from surrogate_backend import SurrogateBackend
    with open(SPECTRUM, newline="", encoding="utf-8") as handle:
        rows = list(csv.reader(handle))[1:]
    points = [SpectrumPoint(float(w), float(d), float(e)) for w, d, e, *_ in rows]
    backend = SurrogateBackend()
    backend.load()
    names = backend.supported_parameters()
    for _ in range(3):
        backend.predict(points, names)
    before, start = time.process_time(), time.perf_counter()  # process_time: CPU of all threads
    for _ in range(runs):
        backend.predict(points, names)
    wall = (time.perf_counter() - start) / runs
    cpu = (time.process_time() - before) / runs
    print(f"wall {wall:.2f} s per spectrum, CPU {cpu:.2f} s per spectrum")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--quota", type=float, help="CPU limit in CPUs, e.g. 0.25")
    parser.add_argument("--runs", type=int, default=40)
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.child:
        child(args.runs)
        return 0
    enter = None
    if args.quota:
        if not os.path.isfile("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"):
            sys.exit("--quota needs the cgroup v1 cpu controller (/sys/fs/cgroup/cpu); this system does not have it")
        os.makedirs(CGROUP, exist_ok=True)
        with open(f"{CGROUP}/cpu.cfs_period_us", "w") as handle:
            handle.write("100000")
        with open(f"{CGROUP}/cpu.cfs_quota_us", "w") as handle:
            handle.write(str(int(args.quota * 100000)))

        def enter() -> None:
            with open(f"{CGROUP}/cgroup.procs", "w") as handle:
                handle.write(str(os.getpid()))

    print(f"host CPUs {os.cpu_count()}, {platform.machine()}, numpy {numpy.__version__}, quota {args.quota or 'none'}, "
          f"{args.runs} predictions")
    try:
        for threads in (1, 2):
            env = {**os.environ, "OPENBLAS_NUM_THREADS": str(threads), "OMP_NUM_THREADS": str(threads)}
            done = subprocess.run([sys.executable, __file__, "--child", "--runs", str(args.runs)], env=env, preexec_fn=enter,
                                  capture_output=True, text=True)
            if done.returncode:
                sys.exit(f"the run with {threads} thread(s) failed:\n{done.stderr}")
            print(f"  {threads} thread(s): {done.stdout.strip()}")
    finally:
        if args.quota:
            os.rmdir(CGROUP)
    return 0


if __name__ == "__main__":
    sys.exit(main())
