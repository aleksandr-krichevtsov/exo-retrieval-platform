"""Concurrency and latency check: N users ask at the same time, in several rounds, against the real application (in process, ASGI).

    python scripts/loadtest.py                          mode fake (no network): measures the service's own overhead (retrieval, tools, checks, storage)
    GEMINI_API_KEY=... python scripts/loadtest.py --mode gemini --users 12 --rounds 2 --write      live API (the student runs this)
    python scripts/loadtest.py --write                  also write docs/ai-assistant/evidence/loadtest-<mode>.md

The criterion asks for at least 10 simultaneous users and answers in under 10 seconds. In mode fake the model answers instantly, so the numbers
are the overhead of everything around the model; in mode gemini they include the API and are limited by the quota of the key (the service's own
per-model limit MODEL_RPM makes a burst of users use the fallback models or wait: that is reported, not hidden). Exit code 1 when a request fails
or the 95th percentile is above --limit seconds.
"""
from __future__ import annotations

import argparse
import asyncio
import datetime
import os
import statistics
import sys
import time
from typing import List, Optional

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
from harness import Harness  # noqa: E402
from tests.fakes import JOB_ID, auth  # noqa: E402

REPORT_DIR = os.path.abspath(os.path.join(HERE, "..", "..", "..", "docs", "ai-assistant", "evidence"))
QUESTIONS = [
    "How was the dataset split to avoid leakage between train and test?",
    "What should a client do after it receives a 429 answer?",
    "What is the out-of-distribution threshold of the surrogate model?",
    f"What is the status of job {JOB_ID}?",
    "Which datasets and licences does the platform have, and which model versions are usable?",
    "Какой алгоритм подписи используется для опубликованных результатов?",
    "Why was Ed25519 chosen instead of RSA-PSS?",
    "How fast is the surrogate on one CPU core?",
]


def percentile(values: List[float], p: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(round(p * (len(ordered) - 1))))]


async def run(harness: Harness, users: int, rounds: int) -> dict:
    latencies: List[float] = []
    outcomes: dict = {}
    failures: List[str] = []
    degraded: dict = {}
    models: dict = {}
    cut_off = [0]
    transport = httpx.ASGITransport(app=harness.app)

    async def one(client: httpx.AsyncClient, user: int, round_: int):
        # a suffix makes every request different, so the answer cache does not hide the work (retrieval, tools, checks still run on the whole text)
        question = f"{QUESTIONS[(user + round_) % len(QUESTIONS)]} (user {user}, round {round_})"
        started = time.monotonic()
        response = await client.post("/v1/chat", json={"message": question}, headers=auth("user-1" if user == 0 else f"user-{user + 1}"), timeout=90)  # user 0 owns the job of the platform double
        latencies.append(time.monotonic() - started)
        if response.status_code != 200:
            failures.append(f"user {user}: HTTP {response.status_code} {response.text[:120]}")
            return
        body = response.json()
        outcome = body["outcome"]
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
        if body.get("degraded"):
            degraded[body["degraded"]] = degraded.get(body["degraded"], 0) + 1
        if body.get("model"):
            models[body["model"]] = models.get(body["model"], 0) + 1
        if any("cut off" in w for w in body.get("warnings", [])):
            cut_off[0] += 1

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # the application's lifespan is not run by ASGITransport: start it the way the server does
        async with harness.app.router.lifespan_context(harness.app):
            wall = time.monotonic()
            for r in range(rounds):
                await asyncio.gather(*(one(client, u, r) for u in range(users)))
            wall = time.monotonic() - wall
    return {"requests": len(latencies), "failures": failures, "outcomes": outcomes, "wall": wall, "latencies": latencies, "degraded": degraded, "models": models, "cut_off": cut_off[0]}


def markdown(result: dict, mode: str, users: int, rounds: int, limit: float, harness: Harness) -> str:
    lat = result["latencies"]
    p95 = percentile(lat, 0.95)
    lines = ["# Load test (scripts/loadtest.py)", ""]
    if mode == "fake":
        lines += ["**Mode: fake.** The model is a scripted stand-in that answers instantly, so these numbers are the overhead of the service around the model "
                  "(retrieval, tool calls, checks, storage), measured in process on a 2-core cloud workspace. They are not the latency a user sees with the live API: "
                  "see `loadtest-gemini.md` once the student has run it.", ""]
    else:
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
        lines += [f"**Mode: gemini** (live API, run at {stamp} UTC; the key is not recorded). Models: {', '.join(f'`{m}`' for m in harness.models_used())}; "
                  f"client-side limit MODEL_RPM = {harness.cfg.model_rpm} per model.", ""]
    lines += [f"{users} users asked at the same time, {rounds} round(s), {result['requests']} requests in {result['wall']:.1f} s. "
              f"Questions rotate over {len(QUESTIONS)} different ones (documentation, a job lookup with a tool, a catalogue listing, Russian).", "",
              "| Measure | Value |", "|---|---|",
              f"| requests answered (HTTP 200) | {result['requests'] - len(result['failures'])} of {result['requests']} |",
              f"| outcomes | {', '.join(f'{k}: {v}' for k, v in sorted(result['outcomes'].items()))} |",
              f"| answered by | {', '.join(f'{k}: {v}' for k, v in sorted(result['models'].items())) or 'no model'} |",
              f"| degraded answers (reason) | {', '.join(f'{k}: {v}' for k, v in sorted(result['degraded'].items())) or 'none'} |",
              f"| answers cut off by the output limit | {result['cut_off']} |",
              f"| latency p50 | {statistics.median(lat):.2f} s |", f"| latency p95 | {p95:.2f} s |", f"| latency max | {max(lat):.2f} s |",
              f"| limit for p95 | {limit:.0f} s — {'met' if p95 <= limit else '**NOT MET**'} |", ""]
    if result["failures"]:
        lines += ["Failures:", ""] + [f"- {f}" for f in result["failures"][:10]] + [""]
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--mode", choices=("fake", "gemini"), default="fake")
    parser.add_argument("--users", type=int, default=12)
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--limit", type=float, default=10.0)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--out-dir", default=REPORT_DIR)
    args = parser.parse_args(argv)
    # the per-user limit must not be what is measured: every simulated user has its own identity, and the limit is far above one request per round
    harness = Harness(args.mode, max_concurrent=max(16, args.users + 4))
    try:
        result = asyncio.run(run(harness, args.users, args.rounds))
        text = markdown(result, args.mode, args.users, args.rounds, args.limit, harness)
    finally:
        harness.close()
    print(text)
    if args.write:
        os.makedirs(args.out_dir, exist_ok=True)
        with open(os.path.join(args.out_dir, f"loadtest-{args.mode}.md"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    bad = result["failures"] or percentile(result["latencies"], 0.95) > args.limit
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
