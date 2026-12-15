"""Builds corpus/papers.jsonl: the open-access methods papers of papers/manifest.json, as the assistant's knowledge.

    python scripts/ingest_papers.py                       download the PDFs (cached in papers/cache/), check, write the snapshot
    python scripts/ingest_papers.py --offline FOLDER      use FOLDER/<id>.pdf instead of downloading (PDFs saved by hand)
    python scripts/ingest_papers.py --check               exit 1 when corpus/papers.jsonl is missing or does not match the manifest

What is checked, for every paper, before its text goes in:
  1. the file is a PDF and can be read;
  2. the licence phrase of the manifest ("Creative Commons Attribution License") stands on its first pages: the licence is read in the
     file that is redistributed, not only on the publisher's page;
  3. the number of pages is counted (the manifest states the publisher's number; a difference is reported, not hidden).
A paper that fails a check is left out and listed; the snapshot is written only when the papers that passed have at least --min-pages pages
(the criterion asks for 100). Text of an open-access paper may be reused with attribution (CC BY): the title of every passage carries
authors, year and venue, and the source field the DOI. The output is deterministic (sorted by id, no dates).

The PDFs are not committed (papers/cache/ is ignored by Git); corpus/papers.jsonl and docs/ai-assistant/evidence/papers-ingest.md are.
This script needs the network. The cloud workspace in which the assistant was written has no access to publishers' servers, so the student
runs it on his computer.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.request
from typing import Callable, List, Optional, Tuple

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
sys.path.insert(0, SERVICE)
from retrieval import DocumentRejected, extract_text  # noqa: E402

MANIFEST = os.path.join(SERVICE, "papers", "manifest.json")
OUT = os.path.join(SERVICE, "corpus", "papers.jsonl")
CACHE = os.path.join(SERVICE, "papers", "cache")
REPORT = os.path.abspath(os.path.join(SERVICE, "..", "..", "docs", "ai-assistant", "evidence", "papers-ingest.md"))
MIN_PAGES = 100
LICENCE_PAGES = 3          # the licence statement stands on the first pages of a journal article
USER_AGENT = "exo-retrieval-platform-ingest/1.0 (diploma project; open-access papers only)"


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/pdf"})
    with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 — https URLs of the manifest only
        return response.read()


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def title_of(entry: dict) -> str:
    return f'{entry["authors"]} ({entry["year"]}). {entry["title"]}. {entry["venue"]}'


def process(entry: dict, fetch: Callable[[dict], Tuple[bytes, str]]) -> Tuple[Optional[dict], dict]:
    """Returns (corpus record or None, report row)."""
    row = {"id": entry["id"], "stated": entry.get("pages_stated"), "pages": None, "chars": None, "sha256": None, "licence": "not checked", "status": "", "url": ""}
    try:
        data, url = fetch(entry)
    except Exception as exc:  # noqa: BLE001 — a network error of any kind: the paper is left out and reported
        row["status"] = f"not downloaded ({type(exc).__name__}: {str(exc)[:80]})"
        return None, row
    row["url"] = url
    row["sha256"] = hashlib.sha256(data).hexdigest()
    if data[:5] != b"%PDF-":
        row["status"] = "not a PDF (an HTML page or a login form?)"
        return None, row
    try:
        segments, pages = extract_text(entry["id"] + ".pdf", data)
    except DocumentRejected as exc:
        row["status"] = f"cannot be read: {exc}"
        return None, row
    row["pages"], row["chars"] = pages, sum(len(t) for _, t in segments)
    head = _norm(" ".join(t for p, t in segments if p is not None and p <= LICENCE_PAGES))
    if _norm(entry["licence_phrase"]) not in head:
        row["licence"] = "phrase NOT found"
        row["status"] = "left out: the licence phrase is not on the first pages of the file"
        return None, row
    row["licence"] = f'"{entry["licence_phrase"]}" found'
    row["status"] = "ok" if pages == entry.get("pages_stated") else f"ok (publisher states {entry.get('pages_stated')} pages, the file has {pages})"
    record = {"id": entry["id"], "title": title_of(entry), "source": f'https://doi.org/{entry["doi"]}', "kind": "paper", "licence": entry["licence"],
              "pages": pages, "sha256": row["sha256"], "segments": [{"page": p, "text": t} for p, t in segments]}
    return record, row


def make_fetcher(offline: Optional[str], cache: str) -> Callable[[dict], Tuple[bytes, str]]:
    def fetch(entry: dict) -> Tuple[bytes, str]:
        if offline:
            path = os.path.join(offline, entry["id"] + ".pdf")
            with open(path, "rb") as handle:
                return handle.read(), path
        cached = os.path.join(cache, entry["id"] + ".pdf")
        if os.path.exists(cached):
            with open(cached, "rb") as handle:
                return handle.read(), cached
        last: Optional[Exception] = None
        for url in entry["pdf_urls"]:
            try:
                data = download(url)
            except Exception as exc:  # noqa: BLE001 — try the next address
                last = exc
                continue
            if data[:5] == b"%PDF-":
                os.makedirs(cache, exist_ok=True)
                with open(cached, "wb") as handle:
                    handle.write(data)
                return data, url
            last = ValueError("the answer is not a PDF")
        raise last or ValueError("no address in the manifest")
    return fetch


def render_report(rows: List[dict], total_pages: int, min_pages: int) -> str:
    lines = ["# Papers ingest (scripts/ingest_papers.py)", "",
             "Open-access papers of `papers/manifest.json`: downloaded, the licence phrase searched on the first pages of each file, pages counted.", "",
             "| Paper | Pages (publisher / file) | Characters | SHA-256 of the file | Licence phrase | Result |", "|---|---|---|---|---|---|"]
    for r in rows:
        lines.append(f'| {r["id"]} | {r["stated"]} / {r["pages"] if r["pages"] is not None else "-"} | {r["chars"] if r["chars"] is not None else "-"} | '
                     f'`{(r["sha256"] or "-")[:16]}` | {r["licence"]} | {r["status"]} |')
    lines += ["", f"Pages of the papers that passed: **{total_pages}** (the criterion asks for at least {min_pages}). Hashes are shortened to 16 characters here; "
                  "the full values are in `corpus/papers.jsonl`.", ""]
    return "\n".join(lines)


def build(manifest: dict, fetch: Callable[[dict], Tuple[bytes, str]], min_pages: int = MIN_PAGES) -> Tuple[List[dict], List[dict], int]:
    records, rows = [], []
    for entry in sorted(manifest["papers"], key=lambda e: e["id"]):
        record, row = process(entry, fetch)
        rows.append(row)
        if record:
            records.append(record)
    return records, rows, sum(r["pages"] for r in records)


def serialise(records: List[dict]) -> str:
    return "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in records)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--manifest", default=MANIFEST)
    parser.add_argument("--out", default=OUT)
    parser.add_argument("--cache", default=CACHE)
    parser.add_argument("--report", default=REPORT)
    parser.add_argument("--offline", help="folder with <id>.pdf files, used instead of downloading")
    parser.add_argument("--min-pages", type=int, default=MIN_PAGES)
    parser.add_argument("--check", action="store_true", help="verify the committed snapshot against the manifest, without the network")
    args = parser.parse_args(argv)
    with open(args.manifest, encoding="utf-8") as handle:
        manifest = json.load(handle)

    if args.check:
        if not os.path.exists(args.out):
            print(f"FAIL: {args.out} does not exist: run scripts/ingest_papers.py on a computer that can reach the publishers, and commit the result")
            return 1
        with open(args.out, encoding="utf-8") as handle:
            records = [json.loads(line) for line in handle if line.strip()]
        ids = {r["id"] for r in records}
        wanted = {e["id"] for e in manifest["papers"]}
        pages = sum(r["pages"] or 0 for r in records)
        problems = []
        if ids - wanted:
            problems.append(f"in the snapshot but not in the manifest: {sorted(ids - wanted)}")
        if any(r["licence"] != next(e["licence"] for e in manifest["papers"] if e["id"] == r["id"]) for r in records if r["id"] in wanted):
            problems.append("a licence in the snapshot differs from the manifest")
        if pages < args.min_pages:
            problems.append(f"{pages} pages in the snapshot, at least {args.min_pages} are required")
        print(f"{len(records)} papers, {pages} pages" + ("" if not problems else "; " + "; ".join(problems)))
        return 1 if problems else 0

    records, rows, total = build(manifest, make_fetcher(args.offline, args.cache), args.min_pages)
    for r in rows:
        print(f'{r["id"]:<34} {r["status"]}')
    print(f"{len(records)} of {len(rows)} papers passed, {total} pages")
    if total < args.min_pages:
        print(f"FAIL: {total} pages are fewer than the {args.min_pages} the criterion asks for; nothing was written")
        return 1
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(serialise(records))
    os.makedirs(os.path.dirname(args.report), exist_ok=True)
    with open(args.report, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(render_report(rows, total, args.min_pages))
    print(f"wrote {args.out} and {args.report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
