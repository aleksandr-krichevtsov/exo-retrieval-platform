"""Builds corpus/knowledge.jsonl: the platform's own documentation and run logs, as the assistant's built-in knowledge.

    python scripts/build_corpus.py            write the snapshot
    python scripts/build_corpus.py --check    exit 1 when the committed snapshot differs from what the repository now produces (CI)

Only the repository's own text goes in (MIT, "own work"). Published methods papers are NOT in this file: they are added with
scripts/ingest_papers.py from papers/manifest.json, one licence per paper, so that nothing is redistributed without a checked licence.
JSON evidence files are turned into "path: value" lines (numbers rounded to 4 significant digits, long arrays summarised by their length):
the numbers are copied, never recomputed. The output is deterministic (sorted, no timestamps).
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import re
import sys
from typing import Any, Dict, List

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
REPO = os.path.abspath(os.path.join(SERVICE, "..", ".."))
OUT = os.path.join(SERVICE, "corpus", "knowledge.jsonl")
LICENCE = "MIT (own work of the repository)"
CHARS_PER_PAGE = 2000   # must equal retrieval.CHARS_PER_PAGE

# (glob relative to the repository, kind)
INCLUDE = [
    ("README.md", "platform-doc"), ("THIRD_PARTY_NOTICES.md", "platform-doc"), ("db/README.md", "platform-doc"), ("db/docs/*.md", "platform-doc"),
    ("integrity/README.md", "platform-doc"), ("services/README.md", "platform-doc"), ("web/README.md", "platform-doc"),
    ("docs/*/README.md", "platform-doc"), ("docs/ml/*.md", "platform-doc"), ("docs/api/CHANGELOG.md", "platform-doc"), ("docs/api/guides/*.md", "platform-doc"),
    ("docs/cryptography/*.md", "platform-doc"), ("docs/ai-assistant/*.md", "platform-doc"),
    ("docs/*/evidence/*.md", "run-log"), ("docs/*/evidence/*.txt", "run-log"),
    ("docs/ml/evidence/*.json", "run-log"), ("docs/ml/data-manifest.json", "run-log"), ("docs/containerization/evidence/*.json", "run-log"),
    ("docs/cryptography/evidence/attacks.json", "run-log"), ("docs/cryptography/evidence/benchmark.json", "run-log"),
    ("docs/frontend/lighthouse/summary.json", "run-log"),
]
# The retrieval evaluation reports describe this corpus (document and passage counts); including them would make the snapshot depend on itself.
# Transcripts of dialogs (a scripted stand-in model answers in mode fake), load-test reports, the model check and the paper-ingest report
# would only add noise to the answers, and the reports written on the student's machine must not change the snapshot.
# The raw KPI result of 24 December 2026 is kept as measured, but its K4 line (100 %) counts schema-valid records only; the reading note
# beside it applies the definition of the Business Analysis (95.5 %), so only the note goes into the knowledge base.
# Trivy scan logs are excluded too: `exo/assistant` embeds knowledge.jsonl, so indexing scan logs would create a cycle,
# and their repeated per-image scanner headers add noise; docs/containerization/README.md summarizes the scan result.
EXCLUDE = re.compile(r"(^|/)(node_modules|dist|\.venv)/|(^|/)docs/(ai-assistant|testing|realtime-analytics)/evidence/"
                     r"|(^|/)docs/cloud/evidence/kpi-k1-k4-2026-12-24T10-25-45-326Z\.md$"
                     r"|(^|/)docs/containerization/evidence/trivy-scan-.*\.md$")
MAX_JSON_LINES = 400


def sig(x: float) -> str:
    return f"{x:.4g}"


def flatten(value: Any, path: str, out: List[str], depth: int = 0) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            flatten(item, f"{path}.{key}" if path else str(key), out, depth + 1)
    elif isinstance(value, list):
        if value and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value):
            if len(value) <= 6:
                out.append(f"{path}: [{', '.join(sig(v) for v in value)}]")
            else:
                out.append(f"{path}: list of {len(value)} numbers (first {sig(value[0])}, last {sig(value[-1])})")
        elif len(value) <= 12 and all(not isinstance(v, (dict, list)) for v in value):
            out.append(f"{path}: {json.dumps(value, ensure_ascii=False)}")
        else:
            out.append(f"{path}: list of {len(value)} items")
            for i, item in enumerate(value[:12]):
                if isinstance(item, dict):
                    flatten(item, f"{path}[{i}]", out, depth + 1)
    elif isinstance(value, bool) or value is None:
        out.append(f"{path}: {json.dumps(value)}")
    elif isinstance(value, float):
        out.append(f"{path}: {sig(value)}")
    else:
        out.append(f"{path}: {value}")


def json_to_text(name: str, data: Any) -> str:
    sections: List[str] = []
    if isinstance(data, dict):
        for key, item in data.items():
            lines: List[str] = []
            flatten(item, key, lines)
            sections.append(f"## {key}\n" + "\n".join(lines[:MAX_JSON_LINES]))
    else:
        lines = []
        flatten(data, "value", lines)
        sections.append("\n".join(lines[:MAX_JSON_LINES]))
    return f"# {name}\n\nMachine-written evidence file; values rounded to 4 significant digits.\n\n" + "\n\n".join(sections)


def jsonl_log_to_text(name: str, raw: str) -> str:
    lines = []
    for line in raw.splitlines():
        if not line.strip():
            continue
        entry = json.loads(line)
        data = json.dumps(entry.get("data", {}), ensure_ascii=False, sort_keys=True)
        lines.append(f"seq {entry.get('seq')} | {entry.get('time')} | {entry.get('type')} | {data}")
    return f"# {name}\n\nHash-chained experiment log; one event per line (seq, time, type, data).\n\n" + "\n".join(lines)


def slug(path: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", path.lower()).strip("-")


def title_of(path: str, text: str) -> str:
    match = re.search(r"^#\s+(.+)$", text, re.M)
    return f"{match.group(1).strip()} ({path})" if match else path


def collect() -> List[Dict[str, Any]]:
    seen, files = set(), []
    for pattern, kind in INCLUDE:
        for full in sorted(glob.glob(os.path.join(REPO, pattern))):
            rel = os.path.relpath(full, REPO).replace(os.sep, "/")
            if rel in seen or EXCLUDE.search(rel) or not os.path.isfile(full):
                continue
            seen.add(rel)
            files.append((rel, full, kind))
    files.append(("integrity/log/experiment-log.jsonl", os.path.join(REPO, "integrity/log/experiment-log.jsonl"), "run-log"))
    documents = []
    for rel, full, kind in sorted(files):
        if not os.path.exists(full):
            continue
        with open(full, "r", encoding="utf-8") as handle:
            raw = handle.read()
        if rel.endswith(".jsonl"):
            text = jsonl_log_to_text(rel, raw)
        elif rel.endswith(".json"):
            text = json_to_text(rel, json.loads(raw))
        else:
            text = raw
        text = text.replace("\r\n", "\n").strip()
        if len(text) < 200:
            continue
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
        documents.append({"id": slug(rel), "title": title_of(rel, text), "source": rel, "kind": kind, "licence": LICENCE,
                          "sha256": digest, "pages": max(1, round(len(text) / CHARS_PER_PAGE)), "segments": [{"page": None, "text": text}]})
    return documents


def render(documents: List[Dict[str, Any]]) -> str:
    return "".join(json.dumps(d, ensure_ascii=False, sort_keys=True) + "\n" for d in documents)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    documents = collect()
    text = render(documents)
    chars = sum(len(s["text"]) for d in documents for s in d["segments"])
    if args.check:
        current = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if current != text:
            print("corpus/knowledge.jsonl is out of date: run `python scripts/build_corpus.py` and commit the result", file=sys.stderr)
            return 1
        print(f"corpus snapshot is up to date ({len(documents)} documents)")
        return 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    by_kind: Dict[str, int] = {}
    for d in documents:
        by_kind[d["kind"]] = by_kind.get(d["kind"], 0) + 1
    print(f"{len(documents)} documents, {chars} characters (~{chars // CHARS_PER_PAGE} pages at {CHARS_PER_PAGE} characters per page), by kind: {by_kind}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
