"""Exploratory timing test of digest comparison (side-channel simulation).

Compares `hmac.compare_digest` with the plain `==` operator for hex digests that differ from the secret in the first
character versus the last character. A leak shows up as a difference between the two groups. The result is reported
as measured. Python-level timing has a resolution far coarser than a real network attacker would need to beat, so
this is NOT a proof of constant-time behaviour: a null result only says that no difference was seen at this resolution.
Writes docs/cryptography/evidence/timing.json.
"""
import argparse
import hmac
import random
import statistics
import time

from _common import REPO, environment, write_json


def sample(fn, secret, guess, inner):
    t = time.perf_counter_ns()
    for _ in range(inner):
        fn(secret, guess)
    return (time.perf_counter_ns() - t) / inner


def bootstrap_ci(diffs, rng, n=2000):
    meds = sorted(statistics.median(rng.choices(diffs, k=len(diffs))) for _ in range(n))
    return meds[int(0.025 * n)], meds[int(0.975 * n)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(REPO / "docs/cryptography/evidence/timing.json"))
    ap.add_argument("--rounds", type=int, default=3000)
    ap.add_argument("--inner", type=int, default=200)
    a = ap.parse_args()
    rng = random.Random(1)
    secret = "".join(rng.choice("0123456789abcdef") for _ in range(64))
    early = ("0" if secret[0] != "0" else "1") + secret[1:]      # differs in the first character
    late = secret[:-1] + ("0" if secret[-1] != "0" else "1")     # differs in the last character
    plain = lambda x, y: x == y
    safe = lambda x, y: hmac.compare_digest(x, y)
    out = {"environment": environment(), "generatedBy": "integrity/scripts/timing.py", "hexChars": 64,
           "rounds": a.rounds, "innerLoop": a.inner}
    for name, fn in (("operator_eq", plain), ("hmac_compare_digest", safe)):
        for _ in range(500):  # warm-up
            fn(secret, early)
        diffs = []
        e_all, l_all = [], []
        for _ in range(a.rounds):
            order = [("e", early), ("l", late)]
            rng.shuffle(order)  # interleaved and in random order, so drift affects both groups equally
            vals = {tag: sample(fn, secret, g, a.inner) for tag, g in order}
            e_all.append(vals["e"])
            l_all.append(vals["l"])
            diffs.append(vals["l"] - vals["e"])
        lo, hi = bootstrap_ci(diffs, rng)
        out[name] = {"medianNs_firstCharDiffers": round(statistics.median(e_all), 2), "medianNs_lastCharDiffers": round(statistics.median(l_all), 2),
                     "medianDifferenceNs_last_minus_first": round(statistics.median(diffs), 3), "ci95Ns": [round(lo, 3), round(hi, 3)],
                     "ciExcludesZero": not (lo <= 0 <= hi)}
        print(name, out[name], flush=True)
    write_json(a.out, out)


if __name__ == "__main__":
    main()
