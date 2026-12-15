"""Checks the configured Gemini model identifiers against the live API (the student runs this with his key; it needs the network).

    GEMINI_API_KEY=... python scripts/check_models.py                 ListModels: is every configured model (and the embedding model) offered to this key?
    GEMINI_API_KEY=... python scripts/check_models.py --call          also one tiny generation per configured model (a few tokens each)
    GEMINI_API_KEY=... python scripts/check_models.py --write         also write docs/ai-assistant/evidence/models-check.md (dated)

The default model identifiers in config.py were NOT verified against the live API when they were written (the workspace in which the
assistant was written cannot reach Google). This script is how they are verified: run it once, then put the identifiers that the key
really offers into .env (LLM_MODEL_FAST, LLM_MODEL_MAIN, LLM_MODEL_STRONG, LLM_MODEL_FALLBACKS). Quotas and prices are not in the
ListModels answer: read them for your project at https://ai.google.dev/gemini-api/docs/rate-limits and note the date. The key is read from
GEMINI_API_KEY or GEMINI_API_KEY_FILE and is never printed or written.
"""
from __future__ import annotations

import argparse
import asyncio
import datetime
import os
import sys
from typing import Callable, Dict, List, Optional

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
sys.path.insert(0, SERVICE)
from config import Config  # noqa: E402
from llm import GeminiClient, LlmError, LlmRequest  # noqa: E402
from secret_env import load_secret_env  # noqa: E402

REPORT = os.path.abspath(os.path.join(SERVICE, "..", "..", "docs", "ai-assistant", "evidence", "models-check.md"))


def configured(cfg: Config) -> Dict[str, str]:
    """model id -> the role it has in the configuration."""
    roles: Dict[str, str] = {}
    pairs = [("fast", cfg.model_fast), ("main", cfg.model_main), ("strong", cfg.model_strong)]
    pairs += [("fallback", model) for model in cfg.model_fallbacks] + [("embedding", cfg.embedding_model)]
    for role, model in pairs:
        roles[model] = f"{roles[model]} + {role}" if model in roles else role   # one model may serve several roles; the report names all of them
    return roles


def suggestions(offered: List[str], missing: str) -> List[str]:
    """Identifiers of the same family that the key does offer (the first words of the name), to help the student choose."""
    stem = "-".join(missing.split("-")[:2])
    return sorted(m for m in offered if m.startswith(stem))[:6]


async def check(client: GeminiClient, cfg: Config, call: bool = False) -> List[dict]:
    offered = await client.list_models()
    rows = []
    for model, role in configured(cfg).items():
        row = {"model": model, "role": role, "offered": model in offered, "call": "not run", "call_failed": False, "alternatives": [] if model in offered else suggestions(offered, model)}
        if call and row["offered"] and role != "embedding":
            try:
                response = await client.generate(model, LlmRequest(system="Answer with one word.", turns=[("user", "Say ok.")], max_output_tokens=8, temperature=0.0))
                row["call"] = f"ok ({response.input_tokens} in / {response.output_tokens} out tokens)"
            except LlmError as exc:
                row["call"] = f"failed: {type(exc).__name__}: {str(exc)[:100]}"
                row["call_failed"] = True
        rows.append(row)
    return rows


def render(rows: List[dict], total_offered: int, stamp: str, called: bool) -> str:
    lines = ["# Gemini model check (scripts/check_models.py)", "",
             f"Run at {stamp} (UTC) against the live API with the student's key (the key is not recorded). ListModels returned {total_offered} models for this key.", "",
             "| Role | Identifier | Offered to this key | Generation call |", "|---|---|---|---|"]
    for r in rows:
        extra = "" if r["offered"] or not r["alternatives"] else f" (same family offered: {', '.join(r['alternatives'])})"
        lines.append(f'| {r["role"]} | `{r["model"]}` | {"yes" if r["offered"] else "**NO**"}{extra} | {r["call"] if called else "not run"} |')
    missing = [r for r in rows if not r["offered"]]
    failed = [r for r in rows if r.get("call_failed")]
    if missing:
        verdict = f"{len(missing)} configured identifier(s) are not offered: put identifiers from the list above into `.env` and run this check again."
    elif failed:
        verdict = (f"All configured identifiers are offered to this key, but {len(failed)} generation call(s) failed. "
                   "`LlmModelUnavailable` (NOT_FOUND) means the model cannot be used with this key: replace it. "
                   "`UNAVAILABLE` (high demand) and `timeout` are overload: repeat the check later before changing anything.")
    elif called:
        verdict = "All configured identifiers are offered to this key and every generation model answered the test call."
    else:
        verdict = "All configured identifiers are offered to this key (no generation call was made; use `--call`)."
    lines += ["", verdict,
              "", "Quotas (requests per minute / per day) are not part of this answer: they are read for the project on https://ai.google.dev/gemini-api/docs/rate-limits "
                  "and `MODEL_RPM` is set to a value below them.", ""]
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None, make_client: Optional[Callable[[Config], GeminiClient]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--call", action="store_true", help="one tiny generation per configured model")
    parser.add_argument("--write", action="store_true", help="write docs/ai-assistant/evidence/models-check.md")
    parser.add_argument("--report", default=REPORT)
    args = parser.parse_args(argv)
    load_secret_env()
    cfg = Config.from_env()
    if not cfg.gemini_api_key:
        print("GEMINI_API_KEY (or GEMINI_API_KEY_FILE) is not set: create a key in Google AI Studio and put it into .env, never into the repository")
        return 2
    client = make_client(cfg) if make_client else GeminiClient(cfg.gemini_api_key, cfg.gemini_base_url, 30.0)

    async def run():
        try:
            return await check(client, cfg, args.call), len(await client.list_models())
        finally:
            await client.aclose()

    try:
        rows, total = asyncio.run(run())
    except LlmError as exc:
        print(f"ListModels failed: {type(exc).__name__}: {str(exc)[:150]}")
        return 2
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
    text = render(rows, total, stamp, args.call)
    print(text)
    if args.write:
        os.makedirs(os.path.dirname(args.report), exist_ok=True)
        with open(args.report, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    return 0 if all(r["offered"] and not r.get("call_failed") for r in rows) else 1


if __name__ == "__main__":
    sys.exit(main())
