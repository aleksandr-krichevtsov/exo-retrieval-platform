"""Empirical birthday experiment on SHA-256 truncated to k bits, against the theory.

For a random function with N = 2^k outputs the expected number of evaluations until the first collision is
sqrt(pi*N/2) + 2/3 (Ramanujan Q-function approximation); the 2^(k/2) rule of thumb is the order of magnitude.
Full SHA-256 (k = 256) needs about 2^128 evaluations: out of reach, which is the point of the measured trend.
Writes docs/cryptography/evidence/birthday.json.
"""
import argparse
import hashlib
import math
import statistics

from _common import REPO, environment, write_json

PLAN = {16: 300, 20: 200, 24: 100, 28: 60, 32: 30, 36: 16, 40: 8}


def first_collision(k: int, salt: bytes) -> int:
    shift = 256 - k
    seen = set()
    i = 0
    sha = hashlib.sha256
    while True:
        v = int.from_bytes(sha(salt + i.to_bytes(8, "big")).digest(), "big") >> shift
        i += 1
        if v in seen:
            return i
        seen.add(v)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(REPO / "docs/cryptography/evidence/birthday.json"))
    ap.add_argument("--max-bits", type=int, default=40)
    a = ap.parse_args()
    rows = []
    for k, trials in PLAN.items():
        if k > a.max_bits:
            continue
        draws = [first_collision(k, f"exo-birthday/{k}/{t}/".encode()) for t in range(trials)]
        mean = statistics.mean(draws)
        sem = statistics.stdev(draws) / math.sqrt(len(draws))
        theory = math.sqrt(math.pi * 2**k / 2) + 2 / 3
        rows.append({"bits": k, "trials": trials, "meanDraws": round(mean, 1), "semDraws": round(sem, 1),
                     "theoryMean": round(theory, 1), "ratioMeasuredToTheory": round(mean / theory, 3),
                     "theoryWithinTwoSem": abs(mean - theory) <= 2 * sem, "log2MeanDraws": round(math.log2(mean), 2)})
        print(rows[-1], flush=True)
    write_json(a.out, {"environment": environment(), "generatedBy": "integrity/scripts/birthday.py", "rows": rows,
                       "note": "inputs are SHA-256(salt || counter); the k leading bits of the digest are compared"})


if __name__ == "__main__":
    main()
