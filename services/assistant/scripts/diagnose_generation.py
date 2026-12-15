"""Why are live answers cut off? One question, several request settings, and what the API reports for each.

    GEMINI_API_KEY=... python scripts/diagnose_generation.py            print the table
    GEMINI_API_KEY=... python scripts/diagnose_generation.py --write    also write docs/ai-assistant/evidence/generation-diagnosis.md

For every variant the script sends the same question to the main model and prints the finish reason (STOP = finished, MAX_TOKENS = cut off by
the output limit), the tokens of the prompt, of the visible answer and of the hidden thinking (usageMetadata.thoughtsTokenCount), and the length
of the answer. A request setting that the API does not accept is reported with the API's own message; nothing is guessed. The calls are few
(one per variant, with a pause between them). When the API answers 429 (quota) the script waits and repeats the call, up to --patience seconds
per variant, and the report says how long it waited. It needs the network and a key, so the student runs it.
"""
from __future__ import annotations

import argparse
import asyncio
import datetime
import os
import sys
from typing import List, Optional

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
sys.path.insert(0, SERVICE)

from config import Config  # noqa: E402
from llm import GeminiClient, LlmError, LlmRateLimited, LlmRequest, build_body  # noqa: E402

REPORT = os.path.abspath(os.path.join(SERVICE, "..", "..", "docs", "ai-assistant", "evidence", "generation-diagnosis.md"))
SYSTEM = "You are a concise assistant for researchers who work with exoplanet transit spectra. Answer in plain sentences."
QUESTION = ("How was the dataset split to avoid leakage between train and test? Answer in about four sentences and finish with the "
            "marker [END].")
# (label, maxOutputTokens, thinking level or "")
VARIANTS = [("as the service sends it (short answers)", 320, ""),
            ("as the service sends it (medium answers)", 640, ""),
            ("output limit 1024", 1024, ""),
            ("a larger output limit", 2048, ""),
            ("thinking level low, limit 320", 320, "low"),
            ("thinking level minimal, limit 320", 320, "minimal")]


async def probe(client: GeminiClient, model: str, label: str, limit: int, level: str, patience: float = 0.0, sleep=asyncio.sleep) -> dict:
    request = LlmRequest(SYSTEM, [("user", QUESTION)], max_output_tokens=limit, temperature=0.2)
    row = {"label": label, "limit": limit, "level": level or "model default", "finish": "-", "prompt": "-", "answer_tokens": "-", "thought": "-", "chars": "-",
           "ended": "-", "note": ""}
    waited = 0.0
    attempt = 0
    while True:
        attempt += 1
        try:
            data = await client._post(f"{client.base}/models/{model}:generateContent", build_body(request, level))
            break
        except LlmRateLimited as exc:
            pause = min(max(exc.retry_after or 0.0, 20.0 * attempt), 90.0)
            if waited + pause > patience:
                row["note"] = f"{type(exc).__name__}: {str(exc)[:160]} (gave up after waiting {waited:.0f} s)"
                return row
            print(f"  quota reached, waiting {pause:.0f} s before the next attempt")
            await sleep(pause)
            waited += pause
        except LlmError as exc:
            row["note"] = f"{type(exc).__name__}: {str(exc)[:160]}"
            return row
    candidate = (data.get("candidates") or [{}])[0]
    usage = data.get("usageMetadata") or {}
    text = "".join(part.get("text", "") for part in (candidate.get("content") or {}).get("parts", []))
    row.update(finish=candidate.get("finishReason", "-"), prompt=usage.get("promptTokenCount", "-"), answer_tokens=usage.get("candidatesTokenCount", "-"),
               thought=usage.get("thoughtsTokenCount", 0), chars=len(text), ended="yes" if "[END]" in text else "no")
    if waited:
        row["note"] = f"answered after waiting {waited:.0f} s for the quota"
    return row


def markdown(rows: List[dict], model: str) -> str:
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
    lines = ["# Generation diagnosis (scripts/diagnose_generation.py)", "",
             f"Run at {stamp} (UTC) against the live API with the student's key (the key is not recorded), model `{model}`. One question, the same text each time; "
             "`[END]` is the marker the answer was asked to finish with, so `answer reached the marker = no` means the text stops early.", "",
             "| Variant | Output limit | Thinking level | Finish reason | Prompt tokens | Answer tokens | Thinking tokens | Characters | Reached the marker |", "|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        lines.append(f"| {r['label']} | {r['limit']} | {r['level']} | {r['finish']} | {r['prompt']} | {r['answer_tokens']} | {r['thought']} | {r['chars']} | {r['ended']} |")
        if r["note"]:
            lines.append(f"| ↳ note | | | | | | | | {r['note']} |")
    lines.append("")
    return "\n".join(lines)


async def run(cfg: Config, pause: float, patience: float) -> List[dict]:
    client = GeminiClient(cfg.gemini_api_key, cfg.gemini_base_url, 60.0)
    rows = []
    try:
        for i, (label, limit, level) in enumerate(VARIANTS):
            if i:
                await asyncio.sleep(pause)
            rows.append(await probe(client, cfg.model_main, label, limit, level, patience))
            print(f"{label}: {rows[-1]['finish']} {rows[-1]['note']}")
    finally:
        await client.aclose()
    return rows


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pause", type=float, default=8.0, help="seconds between calls (default 8)")
    parser.add_argument("--patience", type=float, default=300.0, help="seconds to wait for the quota per variant (default 300)")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args(argv)
    cfg = Config.from_env()
    if not cfg.gemini_api_key:
        print("GEMINI_API_KEY is not set (export it in this shell; the script does not read .env)", file=sys.stderr)
        return 2
    rows = asyncio.run(run(cfg, args.pause, args.patience))
    text = markdown(rows, cfg.model_main)
    print(text)
    if args.write:
        os.makedirs(os.path.dirname(REPORT), exist_ok=True)
        with open(REPORT, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        print(f"written: {REPORT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
