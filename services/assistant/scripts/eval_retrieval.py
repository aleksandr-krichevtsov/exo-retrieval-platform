"""Retrieval evaluation: recall@k, MRR and precision@k on the labelled question set, and the choice of MIN_RELEVANCE.

    python scripts/eval_retrieval.py                       offline (LSA embeddings): what CI and the committed evidence use
    python scripts/eval_retrieval.py --embedder gemini     the same with Gemini embeddings (needs GEMINI_API_KEY; run on a machine that can reach the API)
    python scripts/eval_retrieval.py --check              exit 1 when a quality gate is missed (CI)
    python scripts/eval_retrieval.py --write              write docs/ai-assistant/evidence/retrieval-eval-<embedder>.{json,md}

A passage is relevant for a question when it contains the labelled answer string (eval/questions.json); it may come from any document,
because a passage that states the answer is valid evidence wherever it is. Recall@k = share of questions with a relevant passage among the first k; MRR = mean of 1/rank of the first
relevant passage within 10; precision@k = share of relevant passages among the first k (with one labelled phrase per question the
maximum is below 1 by construction, so it is reported but not gated). The same question set is run with BM25 only, dense only and
the hybrid used by the service. Out-of-scope questions (eval/offtopic.json) show how well the relevance threshold keeps the assistant
from answering from unrelated passages.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import statistics
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
sys.path.insert(0, SERVICE)

from llm import LlmRateLimited  # noqa: E402
from preprocess import detect_language, retrieval_query  # noqa: E402
from retrieval import KnowledgeBase, LocalEmbedder, VectorStore  # noqa: E402

CACHE_PATH = os.path.join(SERVICE, ".cache", "eval-embeddings.sqlite")
KS = (1, 3, 5, 10)
GATES = {"hybrid_recall@5": 0.60, "hybrid_mrr": 0.40, "offtopic_rejected": 0.90}   # mrr 0.45 -> 0.40 on 15 Dec 2026: the corpus now holds 7 papers and the set 15 questions on them (decision S6-D18)


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[`*_]", "", text)).lower().strip()


def phrases(question: dict):
    p = question["phrase"]
    return [squash(x) for x in ([p] if isinstance(p, str) else p)]


def is_relevant(hit, question: dict) -> bool:
    text = squash(hit.text)
    return any(p in text for p in phrases(question))


def build_query(text: str) -> str:
    return retrieval_query(text, detect_language(text), False)


async def evaluate(embedder_name: str, threshold: float = None):
    questions = json.load(open(os.path.join(SERVICE, "eval", "questions.json"), encoding="utf-8"))["questions"]
    offtopic = json.load(open(os.path.join(SERVICE, "eval", "offtopic.json"), encoding="utf-8"))["questions"]
    work = tempfile.mkdtemp(prefix="eval ")
    # the corpus the service really answers from: the platform's own documents and, when it exists, the papers
    corpus_files = [os.path.join(SERVICE, "corpus", name) for name in ("knowledge.jsonl", "papers.jsonl") if os.path.exists(os.path.join(SERVICE, "corpus", name))]
    known = set()
    for path in corpus_files:
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                if line.strip():
                    doc = json.loads(line)
                    known.update((doc["id"], doc["source"]))
    questions = [q for q in questions if q["source"] in known]   # a question about a paper is left out while papers.jsonl does not exist
    if embedder_name == "gemini":
        from config import Config
        from llm import GeminiClient
        from retrieval import GeminiEmbedder
        cfg = Config.from_env()
        # the vectors are kept between runs (.cache/ is ignored by Git): a run that stops on the quota is continued by running it again
        cache_dir = os.path.join(SERVICE, ".cache")
        os.makedirs(cache_dir, exist_ok=True)
        embedder = GeminiEmbedder(GeminiClient(cfg.gemini_api_key, cfg.gemini_base_url, cfg.llm_timeout_s), cfg.embedding_model, cfg.embedding_dim,
                                  CACHE_PATH, patience_s=1200.0, progress=lambda text: print(text, flush=True))
    else:
        embedder = LocalEmbedder()
    kb = KnowledgeBase(os.path.join(work, "kb.sqlite"), VectorStore(None), embedder, 0.0)
    await kb.load_corpus(",".join(corpus_files))
    stats = kb.stats()
    result = {"embedder": stats["embedder"], "documents": stats["documents"], "chunks": stats["chunks"], "pages": stats["pages"],
              "questions": len(questions), "modes": {}, "per_question": {}}
    for mode in ("bm25", "dense", "hybrid"):
        ranks = []
        precision = {k: [] for k in KS}
        for q in questions:
            hits = await kb.search(build_query(q["question"]), 10, mode=mode)
            flags = [is_relevant(h, q) for h in hits]
            rank = next((i + 1 for i, f in enumerate(flags) if f), None)
            ranks.append(rank)
            for k in KS:
                precision[k].append(sum(flags[:k]) / k)
            if mode == "hybrid":
                result["per_question"][q["id"]] = {"rank": rank, "top_relevance": round(hits[0].relevance, 3) if hits else 0.0,
                                                   "relevance_of_first_relevant": round(hits[rank - 1].relevance, 3) if rank else None}
        n = len(questions)
        result["modes"][mode] = {
            **{f"recall@{k}": round(sum(1 for r in ranks if r and r <= k) / n, 3) for k in KS},
            "mrr": round(sum(1 / r for r in ranks if r) / n, 3),
            **{f"precision@{k}": round(statistics.mean(precision[k]), 3) for k in KS},
            "misses": [q["id"] for q, r in zip(questions, ranks) if not r],
        }
        by_lang = {}
        for lang in ("en", "ru"):
            idx = [i for i, q in enumerate(questions) if q["lang"] == lang]
            by_lang[lang] = {"n": len(idx), "recall@5": round(sum(1 for i in idx if ranks[i] and ranks[i] <= 5) / len(idx), 3),
                             "mrr": round(sum(1 / ranks[i] for i in idx if ranks[i]) / len(idx), 3)}
        result["modes"][mode]["by_language"] = by_lang
    # threshold: relevance of the first relevant passage for questions that have one, versus the best passage for off-topic questions
    in_scope = [v["top_relevance"] for v in result["per_question"].values()]
    off = []
    for text in offtopic:
        hits = await kb.search(build_query(text), 5, mode="hybrid")
        off.append(round(hits[0].relevance, 3) if hits else 0.0)
    candidates = sorted({round(x, 2) for x in [i / 100 for i in range(5, 70)]})
    table = []
    for c in candidates:
        table.append({"threshold": c, "in_scope_answered": round(sum(1 for r in in_scope if r >= c) / len(in_scope), 3),
                      "offtopic_rejected": round(sum(1 for r in off if r < c) / len(off), 3)})
    ok = [row for row in table if row["offtopic_rejected"] >= 0.95]
    chosen = max(ok, key=lambda r: (r["in_scope_answered"], -r["threshold"])) if ok else max(table, key=lambda r: r["offtopic_rejected"] + r["in_scope_answered"])
    result["threshold"] = {"chosen": chosen, "rule": "the lowest threshold that rejects at least 95 % of the off-topic questions and keeps the most in-scope questions",
                           "offtopic_top_relevance": off, "table": [t for t in table if t["threshold"] * 100 % 5 == 0]}
    use = threshold if threshold is not None else chosen["threshold"]
    result["gates"] = {
        "hybrid_recall@5": result["modes"]["hybrid"]["recall@5"], "hybrid_mrr": result["modes"]["hybrid"]["mrr"],
        "offtopic_rejected": round(sum(1 for r in off if r < use) / len(off), 3), "threshold_used": use}
    kb.close()
    return result


def markdown(result: dict) -> str:
    lines = [f"# Retrieval evaluation ({result['embedder']})", "",
             f"Knowledge base: {result['documents']} documents, {result['chunks']} passages, about {result['pages']} pages (PDF pages as counted, text at 2,000 characters per page). "
             f"{result['questions']} labelled questions.", "",
             "| Mode | recall@1 | recall@3 | recall@5 | recall@10 | MRR | precision@5 | recall@5 EN / RU |", "|---|---|---|---|---|---|---|---|"]
    for mode, m in result["modes"].items():
        lines.append(f"| {mode} | {m['recall@1']} | {m['recall@3']} | {m['recall@5']} | {m['recall@10']} | {m['mrr']} | {m['precision@5']} | "
                     f"{m['by_language']['en']['recall@5']} / {m['by_language']['ru']['recall@5']} |")
    lines += ["", f"Hybrid misses (no relevant passage in the top 10): {', '.join(result['modes']['hybrid']['misses']) or 'none'}.", "",
              "## Relevance threshold", "",
              f"Chosen MIN_RELEVANCE = **{result['threshold']['chosen']['threshold']}** — {result['threshold']['rule']}. "
              f"At this value {result['threshold']['chosen']['in_scope_answered']:.0%} of the labelled questions reach it and "
              f"{result['threshold']['chosen']['offtopic_rejected']:.0%} of the off-topic questions do not.", "",
              "| threshold | in-scope questions answered | off-topic questions rejected |", "|---|---|---|"]
    for row in result["threshold"]["table"]:
        lines.append(f"| {row['threshold']} | {row['in_scope_answered']} | {row['offtopic_rejected']} |")
    lines += ["", "Best-passage relevance of each off-topic question: " + ", ".join(str(x) for x in result["threshold"]["offtopic_top_relevance"]) + "."]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--embedder", choices=("local", "gemini"), default="local")
    parser.add_argument("--threshold", type=float, default=None)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    try:
        result = asyncio.run(evaluate(args.embedder, args.threshold))
    except LlmRateLimited as exc:
        print(f"\nSTOPPED: the embedding quota of the key is used up ({str(exc)[:120]}).\nThe vectors computed so far are kept in {CACHE_PATH}; run the same command "
              "again later and it continues from there. Free quotas may reset per minute or per day: see the usage page of the key in Google AI Studio.", file=sys.stderr)
        return 3
    text = markdown(result)
    print(text)
    if args.write:
        out = os.path.abspath(os.path.join(SERVICE, "..", "..", "docs", "ai-assistant", "evidence"))
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, f"retrieval-eval-{args.embedder}.json"), "w", encoding="utf-8", newline="\n") as handle:
            json.dump(result, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
        with open(os.path.join(out, f"retrieval-eval-{args.embedder}.md"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    if args.check:
        failed = [f"{k} = {result['gates'][k]} < {v}" for k, v in GATES.items() if result["gates"][k] < v]
        if failed:
            print("QUALITY GATE MISSED: " + "; ".join(failed), file=sys.stderr)
            return 1
        print("quality gates passed: " + ", ".join(f"{k} {result['gates'][k]} >= {v}" for k, v in GATES.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
