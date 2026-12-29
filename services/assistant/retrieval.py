"""Knowledge base of the assistant: documents -> chunks -> hybrid search (BM25 + dense vectors in Qdrant) with citations.

    chunk_document()   splits a document into passages of about 900 characters along headings and paragraphs
    BM25               lexical ranking (own implementation, no dependency)
    LocalEmbedder      offline dense vectors: TF-IDF + truncated SVD (latent semantic analysis) fitted on the knowledge base;
                       deterministic, needs no network and no key
    GeminiEmbedder     dense vectors from the Gemini embedding API with a persistent cache (a text is embedded once)
    VectorStore        Qdrant (embedded mode in DATA_DIR, or a server at QDRANT_URL)
    KnowledgeBase      documents and chunks in SQLite, vectors in Qdrant, fusion of the two rankings (reciprocal rank fusion)

A document records its licence and origin. Text of a document can be uploaded by users with staff roles, so passages are treated as
untrusted when they reach a model (preprocess.sanitize_untrusted, prompts.py).

Relevance: a passage is used as evidence only when `relevance` >= MIN_RELEVANCE, where relevance = 0.7 * (idf-weighted share of the
query's content terms found in the passage) + 0.3 * (cosine similarity of the dense vectors, clipped to 0..1, times the share of the query
that the knowledge base has words for). A question made of words the knowledge base never saw scores 0. The threshold is chosen on the
labelled question set and on a set of out-of-scope questions (scripts/eval_retrieval.py, docs/ai-assistant/evaluation.md).
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import math
import os
import re
import sqlite3
import threading
import time
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from llm import LlmRateLimited

# ---- text -------------------------------------------------------------------------------------------------------

_WORD = re.compile(r"[a-zа-яё0-9]+(?:[.'][a-zа-яё0-9]+)*", re.I)
STOP = set("""a an the and or but if of to in on for with by at as is are was were be been being it its this that these those from into
about what which who how why when where does do did can could should would will may might must not no than then there their they them
you your we our i my me he she his her also such via per use used using one two more most any each other many much often give tell show explain describe
mean means get make work works happen happens kind name stay only still here whether between after before during while under over again""".split()) | set("""и в во не что он на я с со как а то все
она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни
быть был него до вас нибудь опять уж вам сказал ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была
сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы
нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая""".split())
_EN_SUFFIXES = ("ations", "ation", "ingly", "ings", "ing", "ized", "ised", "izes", "ises", "ies", "ied", "ed", "es", "ly", "s")
_RU_SUFFIXES = ("ениями", "ениям", "ениях", "ением", "ение", "ения", "ости", "ость", "ами", "ями", "ого", "его", "ому", "ему", "ыми", "ими",
                "ая", "яя", "ое", "ее", "ые", "ие", "ый", "ий", "ой", "ом", "ем", "ах", "ях", "ов", "ев", "ам", "ям", "ы", "и", "а", "я", "у", "ю", "е", "о")


def stem(word: str) -> str:
    if len(word) <= 4:
        return word
    suffixes = _RU_SUFFIXES if "Ѐ" <= word[0] <= "ӿ" else _EN_SUFFIXES
    for suffix in suffixes:
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            return word[: -len(suffix)]
    return word


def tokenize(text: str, keep_stop: bool = False) -> List[str]:
    out = []
    for match in _WORD.finditer(text.lower().replace("_", " ")):
        for word in re.split(r"[.']", match.group(0)):
            if word and (keep_stop or word not in STOP) and not word.isdigit() or (word.isdigit() and len(word) >= 3):
                out.append(stem(word))
    return out


# ---- chunking ---------------------------------------------------------------------------------------------------

@dataclass
class Chunk:
    doc_id: str
    idx: int
    section: str
    text: str
    page: Optional[int] = None
    id: int = 0          # database id, set when stored


_HEADING = re.compile(r"^(#{1,6})\s+(.*\S)\s*$")


def _split_long(paragraph: str, size: int) -> List[str]:
    if len(paragraph) <= size * 1.5:
        return [paragraph]
    pieces, current = [], ""
    for sentence in re.split(r"(?<=[.!?;])\s+", paragraph):
        while len(sentence) > size * 1.5:      # a table row or a log line without punctuation
            cut = sentence.rfind(" ", 0, size) or size
            cut = size if cut <= 0 else cut
            pieces.append(sentence[:cut]); sentence = sentence[cut:].lstrip()
        if current and len(current) + len(sentence) + 1 > size:
            pieces.append(current); current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def chunk_document(doc_id: str, segments: Sequence[Tuple[Optional[int], str]], size: int = 900, overlap: int = 120) -> List[Chunk]:
    """segments: [(page or None, text)]. Chunks follow Markdown headings (the heading path is kept in `section` and also written
    at the start of the passage, so a passage is understandable alone), fenced code blocks stay whole when they are not huge."""
    chunks: List[Chunk] = []
    path: List[Tuple[int, str]] = []

    def section() -> str:
        return " > ".join(title for _, title in path)

    for page, text in segments:
        buffer: List[str] = []
        length = 0

        def flush():
            nonlocal buffer, length
            body = "\n\n".join(buffer).strip()
            if len(body) >= 40:
                head = section()
                chunks.append(Chunk(doc_id, len(chunks), head, (f"[{head}]\n" if head else "") + body, page))
            tail = body[-overlap:] if overlap and body else ""
            buffer, length = ([tail.split(" ", 1)[-1]] if tail and " " in tail else []), len(tail)

        in_code, block = False, []
        paragraphs: List[str] = []
        for line in text.splitlines():
            if line.strip().startswith("```"):
                block.append(line)
                if in_code:
                    paragraphs.append("\n".join(block)); block = []
                in_code = not in_code
                continue
            if in_code:
                block.append(line)
                continue
            if not line.strip():
                if block:
                    paragraphs.append("\n".join(block)); block = []
                continue
            if _HEADING.match(line):
                if block:
                    paragraphs.append("\n".join(block)); block = []
                paragraphs.append(line)
                continue
            block.append(line)
        if block:
            paragraphs.append("\n".join(block))

        for paragraph in paragraphs:
            heading = _HEADING.match(paragraph)
            if heading:
                flush(); buffer, length = [], 0
                level = len(heading.group(1))
                path[:] = [(lv, t) for lv, t in path if lv < level] + [(level, heading.group(2).strip())]
                continue
            for piece in _split_long(paragraph, size):
                if length + len(piece) > size and buffer:
                    flush()
                buffer.append(piece)
                length += len(piece)
        flush()
        buffer, length = [], 0
    for i, c in enumerate(chunks):
        c.idx = i
    return chunks


# ---- lexical ranking --------------------------------------------------------------------------------------------

class BM25:
    def __init__(self, texts: Sequence[str], k1: float = 1.5, b: float = 0.75):
        self.k1, self.b = k1, b
        self.postings: Dict[str, List[Tuple[int, int]]] = {}
        self.lengths: List[int] = []
        for i, text in enumerate(texts):
            tokens = tokenize(text)
            self.lengths.append(len(tokens))
            counts: Dict[str, int] = {}
            for t in tokens:
                counts[t] = counts.get(t, 0) + 1
            for term, n in counts.items():
                self.postings.setdefault(term, []).append((i, n))
        self.n = len(texts)
        self.avg = (sum(self.lengths) / self.n) if self.n else 0.0

    def idf(self, term: str) -> float:
        """Inverse document frequency; a term that no chunk contains gets the largest value (it is as rare as a term can be)."""
        posting = self.postings.get(term)
        df = len(posting) if posting else 0
        return math.log(1 + (self.n - df + 0.5) / (df + 0.5))

    def search(self, query: str, limit: int) -> List[Tuple[int, float]]:
        scores: Dict[int, float] = {}
        for term in set(tokenize(query)):
            posting = self.postings.get(term)
            if not posting:
                continue
            idf = self.idf(term)
            for i, tf in posting:
                norm = tf + self.k1 * (1 - self.b + self.b * self.lengths[i] / (self.avg or 1))
                scores[i] = scores.get(i, 0.0) + idf * tf * (self.k1 + 1) / norm
        return sorted(scores.items(), key=lambda kv: -kv[1])[:limit]


# ---- embeddings -------------------------------------------------------------------------------------------------

class LocalEmbedder:
    """TF-IDF + truncated SVD. fit() must be called on the whole knowledge base (and again when it changes)."""
    name = "local-lsa"
    needs_fit = True

    def __init__(self, dim: int = 192, seed: int = 0):
        self.target_dim, self.seed = dim, seed
        self.vocab: Dict[str, int] = {}
        self.idf: Optional[np.ndarray] = None
        self.components: Optional[np.ndarray] = None   # (vocab, dim)
        self.dim = dim

    def _tfidf(self, texts: Sequence[str]):
        from scipy import sparse
        rows, cols, vals = [], [], []
        for r, text in enumerate(texts):
            counts: Dict[int, int] = {}
            for t in tokenize(text):
                j = self.vocab.get(t)
                if j is not None:
                    counts[j] = counts.get(j, 0) + 1
            for j, n in counts.items():
                rows.append(r); cols.append(j); vals.append((1 + math.log(n)) * self.idf[j])
        m = sparse.csr_matrix((vals, (rows, cols)), shape=(len(texts), len(self.vocab)), dtype=np.float64)
        norms = np.sqrt(m.multiply(m).sum(axis=1)).A1
        norms[norms == 0] = 1.0
        return sparse.diags(1.0 / norms) @ m

    def fit(self, texts: Sequence[str]) -> None:
        from scipy.sparse.linalg import svds
        df: Dict[str, int] = {}
        for text in texts:
            for t in set(tokenize(text)):
                df[t] = df.get(t, 0) + 1
        terms = sorted(t for t, n in df.items() if n >= 2)
        self.vocab = {t: i for i, t in enumerate(terms)}
        n = max(len(texts), 1)
        self.idf = np.array([math.log((1 + n) / (1 + df[t])) + 1.0 for t in terms]) if terms else np.zeros(0)
        k = min(self.target_dim, len(terms) - 1, len(texts) - 1)
        if k < 2:
            self.components, self.dim = np.zeros((len(terms), 1)), 1
            return
        matrix = self._tfidf(texts)
        v0 = np.random.RandomState(self.seed).uniform(-1, 1, min(matrix.shape))
        _, _, vt = svds(matrix, k=k, v0=v0)
        components = vt.T[:, ::-1]                       # largest singular values first
        # a sign convention makes the result independent of the solver's choice
        signs = np.sign(components[np.argmax(np.abs(components), axis=0), np.arange(components.shape[1])])
        signs[signs == 0] = 1
        self.components, self.dim = components * signs, k

    def _project(self, texts: Sequence[str]) -> np.ndarray:
        if self.components is None:
            raise RuntimeError("the embedder is not fitted")
        out = np.asarray(self._tfidf(texts) @ self.components)
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (out / norms).astype(np.float32)

    async def embed_documents(self, texts: Sequence[str]) -> np.ndarray:
        return await asyncio.to_thread(self._project, texts)

    async def embed_query(self, text: str) -> np.ndarray:
        return (await asyncio.to_thread(self._project, [text]))[0]


class GeminiEmbedder:
    needs_fit = False

    def __init__(self, client, model: str, dim: int, cache_path: str, batch: int = 50, patience_s: float = 0.0, progress=None, sleep=None):
        """patience_s: how long, in total per batch, to wait when the API answers 429 (the quota of the key); 0 = raise at once, as a
        user request must (the gateway gives it 60 s). Indexing a whole corpus (scripts/eval_retrieval.py) sets a long patience."""
        self.client, self.model, self.dim, self.batch = client, model, dim, batch
        self.patience_s, self.progress, self._sleep = patience_s, progress, sleep or asyncio.sleep
        self.name = f"gemini:{model}:{dim}"
        self.cache = sqlite3.connect(cache_path, check_same_thread=False)
        self.cache.execute("CREATE TABLE IF NOT EXISTS embeddings (key TEXT PRIMARY KEY, vector BLOB NOT NULL)")
        self.lock = threading.Lock()
        self.hits = self.misses = 0

    def fit(self, texts: Sequence[str]) -> None:  # nothing to learn: the vectors come from the API
        return None

    def _key(self, task: str, text: str) -> str:
        return hashlib.sha256(f"{self.model}|{self.dim}|{task}|{text}".encode()).hexdigest()

    def _lookup(self, key: str) -> Optional[np.ndarray]:
        with self.lock:
            row = self.cache.execute("SELECT vector FROM embeddings WHERE key=?", (key,)).fetchone()
        return np.frombuffer(row[0], dtype=np.float32) if row else None

    def _store(self, key: str, vector: Sequence[float]) -> None:
        with self.lock:
            self.cache.execute("INSERT OR REPLACE INTO embeddings VALUES (?, ?)", (key, np.asarray(vector, dtype=np.float32).tobytes()))
            self.cache.commit()

    async def _embed(self, texts: Sequence[str], task: str) -> np.ndarray:
        result: List[Optional[np.ndarray]] = [None] * len(texts)
        missing: List[int] = []
        for i, text in enumerate(texts):
            found = await asyncio.to_thread(self._lookup, self._key(task, text))
            if found is None:
                missing.append(i)
            else:
                result[i] = found
        self.hits += len(texts) - len(missing)
        self.misses += len(missing)
        for start in range(0, len(missing), self.batch):
            part = missing[start:start + self.batch]
            waited, attempt = 0.0, 0
            while True:
                try:
                    vectors = await self.client.embed(self.model, [texts[i] for i in part], task, self.dim)
                    break
                except LlmRateLimited as exc:
                    attempt += 1
                    delay = min(max(exc.retry_after or 0.0, 15.0 * attempt), 120.0)
                    if waited + delay > self.patience_s:
                        raise
                    if self.progress:
                        self.progress(f"embedding quota reached ({str(exc)[:70]}); waiting {delay:.0f} s, then the batch is retried "
                                      f"(vectors already computed are kept: {start} of {len(missing)} new passages done)")
                    await self._sleep(delay)
                    waited += delay
            for i, vector in zip(part, vectors):
                result[i] = np.asarray(vector, dtype=np.float32)
                await asyncio.to_thread(self._store, self._key(task, texts[i]), vector)
            if self.progress:
                self.progress(f"embedded {min(start + self.batch, len(missing))} of {len(missing)} new passages")
        return np.vstack(result) if result else np.zeros((0, self.dim), dtype=np.float32)

    async def embed_documents(self, texts: Sequence[str]) -> np.ndarray:
        return await self._embed(texts, "document")

    async def embed_query(self, text: str) -> np.ndarray:
        return (await self._embed([text], "query"))[0]


# ---- vector store -----------------------------------------------------------------------------------------------

class VectorStore:
    """Qdrant. With `url` a server is used; otherwise the embedded mode keeps the index in `path` (or in memory when path is None)."""
    COLLECTION = "exo_knowledge"

    def __init__(self, path: Optional[str] = None, url: str = ""):
        from qdrant_client import QdrantClient
        self.client = QdrantClient(url=url) if url else (QdrantClient(path=path) if path else QdrantClient(":memory:"))
        self.lock = threading.Lock()

    def recreate(self, dim: int) -> None:
        from qdrant_client.models import Distance, VectorParams
        with self.lock:
            if self.client.collection_exists(self.COLLECTION):
                self.client.delete_collection(self.COLLECTION)
            self.client.create_collection(self.COLLECTION, vectors_config=VectorParams(size=dim, distance=Distance.COSINE))

    def upsert(self, ids: Sequence[int], vectors: np.ndarray, payloads: Sequence[dict]) -> None:
        from qdrant_client.models import PointStruct
        points = [PointStruct(id=int(i), vector=v.tolist(), payload=p) for i, v, p in zip(ids, vectors, payloads)]
        with self.lock:
            for start in range(0, len(points), 256):
                self.client.upsert(self.COLLECTION, points=points[start:start + 256])

    def search(self, vector: np.ndarray, limit: int) -> List[Tuple[int, float]]:
        with self.lock:
            if not self.client.collection_exists(self.COLLECTION):
                return []
            found = self.client.query_points(self.COLLECTION, query=vector.tolist(), limit=limit, with_payload=False).points
        return [(int(p.id), float(p.score)) for p in found]

    def delete_ids(self, ids: Sequence[int]) -> None:
        from qdrant_client.models import PointIdsList
        with self.lock:
            if ids and self.client.collection_exists(self.COLLECTION):
                self.client.delete(self.COLLECTION, points_selector=PointIdsList(points=[int(i) for i in ids]))

    def count(self) -> int:
        with self.lock:
            return self.client.count(self.COLLECTION).count if self.client.collection_exists(self.COLLECTION) else 0

    def close(self) -> None:
        self.client.close()


# ---- knowledge base ---------------------------------------------------------------------------------------------

@dataclass
class Hit:
    chunk_id: int
    doc_id: str
    title: str
    kind: str
    licence: str
    source: str
    section: str
    page: Optional[int]
    text: str
    score: float              # fused rank score (ordering)
    relevance: float          # 0..1, compared with MIN_RELEVANCE
    lexical_rank: Optional[int] = None
    dense_rank: Optional[int] = None


class DocumentRejected(Exception):
    pass


SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, licence TEXT NOT NULL,
  sha256 TEXT NOT NULL, pages INTEGER, chars INTEGER NOT NULL, origin TEXT NOT NULL, added_at TEXT NOT NULL, added_by TEXT);
CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, section TEXT NOT NULL, page INTEGER, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
RERANK_WEIGHT = 0.7
CHARS_PER_PAGE = 2000   # A4 page equivalent of a text file: the ratio of the thesis guide (32,000-51,500 characters = 17-25 pages), rounded


def indexed(row) -> str:
    """What is indexed for a passage: its text, which starts with the heading path (document title and sections, see chunk_document),
    so that a question that names the topic of a section finds the passages under it."""
    return row["text"]


class KnowledgeBase:
    def __init__(self, db_path: str, store: VectorStore, embedder, min_relevance: float = 0.12):
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(SCHEMA)
        self.store, self.embedder, self.min_relevance = store, embedder, min_relevance
        self.lock = threading.RLock()
        self.write_lock = asyncio.Lock()
        self.rows: List[sqlite3.Row] = []
        self.index_of: Dict[int, int] = {}
        self.bm25 = BM25([])
        self.vectors: Dict[int, np.ndarray] = {}
        self.has_cyrillic = False

    # -- loading ---------------------------------------------------------------------------------------------------
    def _reload(self) -> None:
        with self.lock:
            self.rows = self.db.execute("SELECT c.id, c.doc_id, c.idx, c.section, c.page, c.text, d.title, d.kind, d.licence, d.source "
                                        "FROM chunks c JOIN documents d ON d.id=c.doc_id ORDER BY c.id").fetchall()
            self.index_of = {r["id"]: i for i, r in enumerate(self.rows)}
            self.bm25 = BM25([indexed(r) for r in self.rows])
            # "the knowledge base is (partly) Russian": a real share of the vocabulary, not a few Russian sentences inside English documents
            # (the assistant's own prompts document quotes its Russian refusal texts); otherwise Russian questions are searched by their English equivalents
            vocabulary = self.bm25.postings
            self.has_cyrillic = bool(vocabulary) and sum(1 for t in vocabulary if "а" <= t[0] <= "я") / len(vocabulary) >= 0.02

    async def _reindex(self, only_ids: Optional[Sequence[int]] = None) -> None:
        """Local embedder: refit on everything and rewrite all vectors. API embedder: embed only `only_ids` (new chunks)."""
        self._reload()
        if self.embedder.needs_fit:
            texts = [indexed(r) for r in self.rows]
            await asyncio.to_thread(self.embedder.fit, texts)
            self.store.recreate(self.embedder.dim)
            if texts:
                vectors = await self.embedder.embed_documents(texts)
                await asyncio.to_thread(self.store.upsert, [r["id"] for r in self.rows], vectors,
                                        [{"doc_id": r["doc_id"]} for r in self.rows])
        else:
            if not self.store.count() and not only_ids:
                self.store.recreate(self.embedder.dim)
            if only_ids is None:
                only_ids = [r["id"] for r in self.rows]
                self.store.recreate(self.embedder.dim)
            if only_ids:
                rows = [self.rows[self.index_of[i]] for i in only_ids]
                vectors = await self.embedder.embed_documents([indexed(r) for r in rows])
                await asyncio.to_thread(self.store.upsert, [r["id"] for r in rows], vectors, [{"doc_id": r["doc_id"]} for r in rows])
        self.db.execute("INSERT OR REPLACE INTO meta VALUES ('embedder', ?)", (self.embedder.name,))
        self.db.commit()

    def _meta(self, key: str) -> Optional[str]:
        row = self.db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else None

    async def load_corpus(self, jsonl_path: str) -> dict:
        """Brings the corpus documents (origin 'corpus') in line with the snapshot files; uploaded documents are kept.
        `jsonl_path` is one path or several separated by commas (the platform's own documents, then the papers); a file that does
        not exist is skipped. Returns what changed. Snapshots with the same content hash and the same embedder change nothing."""
        files = [p.strip() for p in jsonl_path.split(",") if p.strip() and os.path.exists(p.strip())]
        if not files:
            await self._reindex()
            return {"loaded": 0, "unchanged": True}
        parts = []
        for path in files:
            with open(path, "rb") as handle:
                parts.append(handle.read().rstrip(b"\n"))
        raw = b"\n".join(parts) + b"\n"
        digest = hashlib.sha256(raw).hexdigest()
        if self._meta("corpus_sha256") == digest and self._meta("embedder") == self.embedder.name and self.store.count() > 0:
            self._reload()
            if self.embedder.needs_fit and self.rows:
                await asyncio.to_thread(self.embedder.fit, [indexed(r) for r in self.rows])
            return {"loaded": 0, "unchanged": True}
        async with self.write_lock:
            with self.lock:
                self.db.execute("DELETE FROM documents WHERE origin='corpus'")
                count = 0
                for line in raw.decode("utf-8").splitlines():
                    if not line.strip():
                        continue
                    doc = json.loads(line)
                    segments = [(p.get("page"), p["text"]) for p in doc["segments"]]
                    self._insert(doc["id"], doc["title"], doc["source"], doc["kind"], doc["licence"], doc.get("sha256") or _sha(segments),
                                 doc.get("pages"), segments, "corpus", None)
                    count += 1
                self.db.execute("INSERT OR REPLACE INTO meta VALUES ('corpus_sha256', ?)", (digest,))
                self.db.commit()
            await self._reindex()
        return {"loaded": count, "unchanged": False}

    def _insert(self, doc_id, title, source, kind, licence, sha, pages, segments, origin, added_by) -> int:
        chars = sum(len(t) for _, t in segments)
        chunks = chunk_document(doc_id, segments)
        self.db.execute("DELETE FROM documents WHERE id=?", (doc_id,))
        self.db.execute("INSERT INTO documents VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        (doc_id, title, source, kind, licence, sha, pages, chars, origin, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), added_by))
        self.db.executemany("INSERT INTO chunks (doc_id, idx, section, page, text) VALUES (?,?,?,?,?)",
                            [(c.doc_id, c.idx, c.section, c.page, c.text) for c in chunks])
        return len(chunks)

    # -- changes by users with staff roles -----------------------------------------------------------------------------
    async def add_document(self, *, title: str, source: str, kind: str, licence: str, segments: Sequence[Tuple[Optional[int], str]],
                           pages: Optional[int], added_by: str) -> dict:
        if not licence.strip():
            raise DocumentRejected("A document needs its licence (for example CC BY 4.0, MIT, or 'own work').")
        total = sum(len(t) for _, t in segments)
        if total < 200:
            raise DocumentRejected("The document has too little text to index (a scanned PDF without a text layer?).")
        sha = _sha(segments)
        doc_id = "upload-" + sha[:16]
        async with self.write_lock:
            with self.lock:
                if self.db.execute("SELECT 1 FROM documents WHERE id=?", (doc_id,)).fetchone():
                    raise DocumentRejected("This document is already in the knowledge base.")
                n = self._insert(doc_id, title[:200], source[:300], kind, licence[:100], sha, pages, segments, "upload", added_by)
                self.db.commit()
            before = {r["id"] for r in self.rows}
            self._reload()
            await self._reindex([r["id"] for r in self.rows if r["id"] not in before])
        return {"id": doc_id, "chunks": n, "chars": total, "pages": pages or math.ceil(total / CHARS_PER_PAGE)}

    async def remove_document(self, doc_id: str) -> bool:
        async with self.write_lock:
            with self.lock:
                row = self.db.execute("SELECT origin FROM documents WHERE id=?", (doc_id,)).fetchone()
                if not row:
                    return False
                if row["origin"] != "upload":
                    raise DocumentRejected("Documents of the built-in corpus cannot be removed here; rebuild the corpus snapshot instead.")
                ids = [r["id"] for r in self.db.execute("SELECT id FROM chunks WHERE doc_id=?", (doc_id,))]
                self.db.execute("DELETE FROM documents WHERE id=?", (doc_id,))
                self.db.commit()
            if self.embedder.needs_fit:
                await self._reindex()
            else:
                self.store.delete_ids(ids)
                self._reload()
        return True

    # -- search -----------------------------------------------------------------------------------------------------
    async def search(self, query: str, k: int = 6, kinds: Optional[Sequence[str]] = None, mode: str = "hybrid") -> List[Hit]:
        with self.lock:
            rows, index_of, bm25 = self.rows, self.index_of, self.bm25
        if not rows:
            return []
        pool = max(30, k * 5)
        lexical = bm25.search(query, pool) if mode in ("hybrid", "bm25") else []
        dense: List[Tuple[int, float]] = []
        if mode in ("hybrid", "dense"):
            vector = await self.embedder.embed_query(query)
            found = await asyncio.to_thread(self.store.search, vector, pool)
            dense = [(index_of[i], s) for i, s in found if i in index_of]
        fused: Dict[int, float] = {}
        lex_rank = {i: r for r, (i, _) in enumerate(lexical, 1)}
        den_rank = {i: r for r, (i, _) in enumerate(dense, 1)}
        for ranking in (lex_rank, den_rank):
            for i, rank in ranking.items():
                fused[i] = fused.get(i, 0.0) + 1.0 / (60 + rank)
        cosine = dict(dense)
        query_terms = set(tokenize(query))
        weights = {t: bm25.idf(t) for t in query_terms}
        total = sum(weights.values()) or 1.0
        known = sum(w for t, w in weights.items() if t in bm25.postings) / total   # share of the question that the knowledge base has words for
        hits: List[Hit] = []
        for i, score in sorted(fused.items(), key=lambda kv: -kv[1]):
            r = rows[i]
            if kinds and r["kind"] not in kinds:
                continue
            present = set(tokenize(indexed(r)))
            coverage = sum(w for t, w in weights.items() if t in present) / total       # idf-weighted share of the question's terms found in the passage
            relevance = 0.7 * coverage + 0.3 * max(0.0, min(1.0, cosine.get(i, 0.0))) * known
            hits.append(Hit(r["id"], r["doc_id"], r["title"], r["kind"], r["licence"], r["source"], r["section"], r["page"], r["text"],
                            score, relevance, lex_rank.get(i), den_rank.get(i)))
            if len(hits) >= k:
                break
        return hits

    # -- information --------------------------------------------------------------------------------------------------
    def stats(self) -> dict:
        with self.lock:
            docs = self.db.execute("SELECT kind, COUNT(*) n, SUM(chars) chars, SUM(COALESCE(pages, 0)) pages FROM documents GROUP BY kind").fetchall()
            chunks = self.db.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        by_kind = {d["kind"]: {"documents": d["n"], "characters": d["chars"], "pages": d["pages"] or math.ceil(d["chars"] / CHARS_PER_PAGE)} for d in docs}
        # pages of PDFs are real; for text files a page is CHARS_PER_PAGE characters
        total_pages = sum(v["pages"] for v in by_kind.values())
        return {"documents": sum(v["documents"] for v in by_kind.values()), "chunks": chunks, "pages": total_pages, "byKind": by_kind,
                "embedder": self.embedder.name, "vectors": self.store.count()}

    def documents(self) -> List[dict]:
        with self.lock:
            rows = self.db.execute("SELECT d.*, (SELECT COUNT(*) FROM chunks c WHERE c.doc_id=d.id) chunks FROM documents d ORDER BY d.kind, d.title").fetchall()
        return [{"id": r["id"], "title": r["title"], "kind": r["kind"], "licence": r["licence"], "source": r["source"], "pages": r["pages"] or math.ceil(r["chars"] / CHARS_PER_PAGE),
                 "characters": r["chars"], "chunks": r["chunks"], "origin": r["origin"], "sha256": r["sha256"], "addedAt": r["added_at"]} for r in rows]

    def version(self) -> str:
        with self.lock:
            rows = self.db.execute("SELECT id, sha256 FROM documents ORDER BY id").fetchall()
        return hashlib.sha256("|".join(f"{r['id']}:{r['sha256']}" for r in rows).encode()).hexdigest()[:16]

    def vocabulary(self) -> Dict[str, int]:
        from preprocess import vocabulary_of
        with self.lock:
            return vocabulary_of(r["text"] for r in self.rows)

    def close(self) -> None:
        self.db.close()
        self.store.close()


def _sha(segments: Sequence[Tuple[Optional[int], str]]) -> str:
    h = hashlib.sha256()
    for page, text in segments:
        h.update(f"{page}\n{text}\n".encode())
    return h.hexdigest()


# ---- documents from files -----------------------------------------------------------------------------------------

def extract_text(filename: str, data: bytes, max_pages: int = 400) -> Tuple[List[Tuple[Optional[int], str]], Optional[int]]:
    """Returns ([(page, text)], number of pages or None). PDF, Markdown and plain text only; anything else is rejected."""
    name = filename.lower()
    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        from pypdf import PdfReader
        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise DocumentRejected("The PDF is encrypted.")
            if len(reader.pages) > max_pages:
                raise DocumentRejected(f"The PDF has {len(reader.pages)} pages; the limit is {max_pages}.")
            segments = [(i + 1, (page.extract_text() or "")) for i, page in enumerate(reader.pages)]
        except DocumentRejected:
            raise
        except Exception as exc:  # noqa: BLE001 — pypdf raises many types for damaged files
            raise DocumentRejected(f"The PDF cannot be read ({type(exc).__name__}).") from exc
        return [(p, t) for p, t in segments if t.strip()], len(segments)
    if name.endswith((".md", ".markdown", ".txt")):
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise DocumentRejected("The text file must be UTF-8.") from exc
        return [(None, text)], None
    raise DocumentRejected("Only PDF, Markdown (.md) and plain text (.txt) files are accepted.")
