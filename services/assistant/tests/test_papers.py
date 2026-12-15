"""scripts/ingest_papers.py with small PDFs made here (no network): the licence is read in the file, pages are counted, a failing paper is left out."""
import asyncio
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "scripts"))

import ingest_papers as ip  # noqa: E402
from retrieval import KnowledgeBase, LocalEmbedder, VectorStore  # noqa: E402


def make_pdf(pages: list) -> bytes:
    """A minimal PDF with one line of text per page (Helvetica), enough for pypdf to extract it."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""]
    kids = []
    font_id = 3 + 2 * len(pages)
    for i, text in enumerate(pages):
        page_id, content_id = 3 + 2 * i, 4 + 2 * i
        kids.append(f"{page_id} 0 R")
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 12 Tf 50 700 Td ({safe}) Tj ET"
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {content_id} 0 R /Resources << /Font << /F1 {font_id} 0 R >> >> >>")
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>"
    objects.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out


def entry(name: str, pages: int, stated=None) -> dict:
    return {"id": name, "title": f"Title of {name}", "authors": "A. Author", "year": 2024, "venue": "Journal 1, 1", "doi": f"10.1/{name}", "pages_stated": stated or pages,
            "pdf_urls": ["https://example.invalid/x.pdf"], "licence": "CC BY 4.0", "licence_phrase": "Creative Commons Attribution License"}


LICENSED = "Open Access article under the terms of the Creative Commons Attribution License"


class IngestTests(unittest.TestCase):
    def fetcher(self, files: dict):
        def fetch(e):
            if e["id"] not in files:
                raise OSError("no connection")
            return files[e["id"]], "memory"
        return fetch

    def test_licence_pages_and_failures_are_reported(self):
        files = {"good": make_pdf([LICENSED, "second page", "third page"]),
                 "nolicence": make_pdf(["All rights reserved", "second"]),
                 "html": b"<html>login</html>"}
        manifest = {"papers": [entry("good", 3), entry("nolicence", 2), entry("html", 1), entry("offline", 1)]}
        records, rows, total = ip.build(manifest, self.fetcher(files))
        self.assertEqual([r["id"] for r in records], ["good"])
        self.assertEqual(total, 3)
        status = {r["id"]: r["status"] for r in rows}
        self.assertEqual(status["good"], "ok")
        self.assertIn("licence phrase is not on the first pages", status["nolicence"])
        self.assertIn("not a PDF", status["html"])
        self.assertIn("not downloaded", status["offline"])
        self.assertEqual(records[0]["source"], "https://doi.org/10.1/good")
        self.assertEqual(records[0]["kind"], "paper")
        self.assertEqual(records[0]["segments"][0]["page"], 1)

    def test_licence_on_a_late_page_does_not_count(self):
        pdf = make_pdf(["intro", "two", "three", "four", LICENSED])
        records, rows, _ = ip.build({"papers": [entry("late", 5)]}, self.fetcher({"late": pdf}))
        self.assertEqual(records, [])
        self.assertEqual(rows[0]["licence"], "phrase NOT found")

    def test_a_different_page_count_is_reported_not_hidden(self):
        pdf = make_pdf([LICENSED, "b"])
        _, rows, _ = ip.build({"papers": [entry("p", 2, stated=10)]}, self.fetcher({"p": pdf}))
        self.assertIn("publisher states 10 pages, the file has 2", rows[0]["status"])

    def test_main_writes_nothing_below_the_page_minimum_and_is_deterministic_above(self):
        with tempfile.TemporaryDirectory(prefix="papers test ") as d:
            manifest = os.path.join(d, "manifest.json")
            with open(manifest, "w") as h:
                json.dump({"papers": [entry("a", 2), entry("b", 2)]}, h)
            folder = os.path.join(d, "pdfs")
            os.makedirs(folder)
            for n in "ab":
                with open(os.path.join(folder, n + ".pdf"), "wb") as h:
                    h.write(make_pdf([LICENSED, "text of " + n]))
            out, report = os.path.join(d, "papers.jsonl"), os.path.join(d, "report.md")
            common = ["--manifest", manifest, "--out", out, "--report", report, "--offline", folder]
            self.assertEqual(ip.main(common + ["--min-pages", "5"]), 1)
            self.assertFalse(os.path.exists(out))
            self.assertEqual(ip.main(common + ["--min-pages", "4"]), 0)
            with open(out, "rb") as h:
                first = h.read()
            self.assertEqual(ip.main(common + ["--min-pages", "4"]), 0)
            with open(out, "rb") as h:
                self.assertEqual(first, h.read())
            with open(report) as h:
                self.assertIn("**4**", h.read())
            self.assertEqual(ip.main(["--manifest", manifest, "--out", out, "--check", "--min-pages", "4"]), 0)
            self.assertEqual(ip.main(["--manifest", manifest, "--out", out, "--check", "--min-pages", "5"]), 1)
            self.assertEqual(ip.main(["--manifest", manifest, "--out", os.path.join(d, "none.jsonl"), "--check"]), 1)

    def test_manifest_is_complete_and_has_enough_pages(self):
        with open(ip.MANIFEST, encoding="utf-8") as h:
            papers = json.load(h)["papers"]
        self.assertEqual(len({p["id"] for p in papers}), len(papers))
        for p in papers:
            for key in ("title", "authors", "year", "venue", "doi", "pages_stated", "pdf_urls", "licence", "licence_phrase", "licence_evidence"):
                self.assertTrue(p.get(key), (p["id"], key))
            self.assertTrue(all(u.startswith("https://") for u in p["pdf_urls"]), p["id"])
            self.assertEqual(p["licence"], "CC BY")
        self.assertGreaterEqual(sum(p["pages_stated"] for p in papers), ip.MIN_PAGES)


class MultiFileCorpusTests(unittest.TestCase):
    def test_two_snapshot_files_are_loaded_together_and_a_missing_one_is_skipped(self):
        async def run():
            with tempfile.TemporaryDirectory(prefix="corpus parts ") as d:
                kb = KnowledgeBase(os.path.join(d, "k.sqlite"), VectorStore(None), LocalEmbedder(), 0.1)
                try:
                    def doc(i, text):
                        return json.dumps({"id": i, "title": i, "source": "s", "kind": "paper", "licence": "CC BY 4.0", "pages": 1, "segments": [{"page": 1, "text": text}]}) + "\n"
                    a, b = os.path.join(d, "a.jsonl"), os.path.join(d, "b.jsonl")
                    with open(a, "w") as h:
                        h.write(doc("one", "Nested sampling explores the prior volume."))
                    with open(b, "w") as h:
                        h.write(doc("two", "Normalizing flows estimate the posterior directly."))
                    result = await kb.load_corpus(f"{a},{os.path.join(d, 'missing.jsonl')},{b}")
                    self.assertEqual(result["loaded"], 2)
                    self.assertEqual({x["id"] for x in kb.documents()}, {"one", "two"})
                    self.assertTrue((await kb.load_corpus(f"{a},{b}"))["unchanged"])
                    self.assertEqual((await kb.load_corpus(a))["loaded"], 1)   # a changed set of files is a changed corpus
                finally:
                    kb.close()
        asyncio.run(run())

    def test_a_few_russian_sentences_do_not_make_the_knowledge_base_russian(self):
        async def run():
            with tempfile.TemporaryDirectory(prefix="corpus ru ") as d:
                kb = KnowledgeBase(os.path.join(d, "k.sqlite"), VectorStore(None), LocalEmbedder(), 0.1)
                try:
                    words = " ".join(f"term{i}" for i in range(400))
                    english = json.dumps({"id": "en", "title": "en", "source": "en", "kind": "platform-doc", "licence": "MIT", "segments": [{"text": words + " Это краткая фраза."}]})
                    russian = json.dumps({"id": "ru", "title": "ru", "source": "ru", "kind": "platform-doc", "licence": "MIT",
                                          "segments": [{"text": " ".join(f"слово{chr(1072 + i % 30)}{chr(1072 + i // 30)}" for i in range(400))}]})
                    path = os.path.join(d, "a.jsonl")
                    with open(path, "w", encoding="utf-8") as h:
                        h.write(english + "\n")
                    await kb.load_corpus(path)
                    self.assertFalse(kb.has_cyrillic)
                    with open(path, "w", encoding="utf-8") as h:
                        h.write(english + "\n" + russian + "\n")
                    await kb.load_corpus(path)
                    self.assertTrue(kb.has_cyrillic)
                finally:
                    kb.close()
        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
