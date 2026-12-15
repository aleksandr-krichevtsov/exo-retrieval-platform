"""Patch 3 (15 Dec 2026): answers cut off by the output limit, the optional thinking level, waiting on the embedding quota."""
import asyncio
import os
import sqlite3
import sys
import tempfile
import unittest
import warnings

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
warnings.filterwarnings("ignore")

import numpy as np

from config import Config
from llm import LlmRateLimited, LlmRequest, build_body, parse_response
from retrieval import GeminiEmbedder
from tests.test_api import QUESTION, ApiCase, auth


class TestRequestBody(unittest.TestCase):
    def test_thinking_level_is_sent_only_when_set(self):
        request = LlmRequest("sys", [("user", "q")], max_output_tokens=320)
        self.assertNotIn("thinkingConfig", build_body(request)["generationConfig"])
        self.assertEqual(build_body(request, "low")["generationConfig"]["thinkingConfig"], {"thinkingLevel": "low"})
        self.assertEqual(build_body(request, "low")["generationConfig"]["maxOutputTokens"], 320)

    def test_config_accepts_only_known_levels(self):
        self.assertEqual(Config.from_env({"LLM_THINKING_LEVEL": " Low "}).thinking_level, "low")
        self.assertEqual(Config.from_env({"LLM_THINKING_LEVEL": "maximum"}).thinking_level, "")
        self.assertEqual(Config.from_env({}).thinking_level, "")

    def test_thinking_tokens_and_finish_reason_are_read_from_the_answer(self):
        data = {"candidates": [{"content": {"parts": [{"text": "The dataset is"}]}, "finishReason": "MAX_TOKENS"}],
                "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 4, "thoughtsTokenCount": 316}}
        response = parse_response("m", data)
        self.assertEqual((response.finish_reason, response.thought_tokens, response.output_tokens), ("MAX_TOKENS", 316, 4))
        self.assertEqual(parse_response("m", {"candidates": [{"content": {"parts": [{"text": "x"}]}}]}).thought_tokens, 0)


class TestCutOffAnswer(ApiCase):
    def test_a_cut_off_answer_is_labelled_and_a_complete_one_is_not(self):
        r = self.chat(QUESTION).json()
        self.assertFalse([w for w in r["warnings"] if "cut off" in w])
        self.stack.gemini.finish_reason = "MAX_TOKENS"
        r = self.chat(QUESTION + " (again)").json()
        self.assertEqual(r["outcome"], "ok")
        self.assertTrue([w for w in r["warnings"] if "cut off" in w], r["warnings"])


class FakeEmbeddingClient:
    def __init__(self, failures):
        self.failures, self.calls = list(failures), 0

    async def embed(self, model, texts, task, dim):
        self.calls += 1
        if self.failures:
            raise self.failures.pop(0)
        return [[1.0] + [0.0] * (dim - 1) for _ in texts]


class TestEmbeddingQuota(unittest.TestCase):
    def embedder(self, client, patience, waits, progress=None, path=None):
        async def sleep(seconds):
            waits.append(seconds)
        return GeminiEmbedder(client, "m", 4, path or os.path.join(tempfile.mkdtemp(prefix="emb "), "c.sqlite"), batch=2, patience_s=patience, progress=progress, sleep=sleep)

    def test_a_batch_is_retried_after_the_quota_answer_and_the_wait_follows_retry_after(self):
        waits, client = [], FakeEmbeddingClient([LlmRateLimited("RESOURCE_EXHAUSTED", 30.0), LlmRateLimited("RESOURCE_EXHAUSTED", None)])
        notes: list = []
        vectors = asyncio.run(self.embedder(client, 600.0, waits, notes.append).embed_documents(["a", "b", "c"]))
        self.assertEqual(vectors.shape, (3, 4))
        self.assertEqual(waits, [30.0, 30.0])                 # retry-after of the API, then the second step of the growing wait (15 s x 2)
        self.assertTrue(any("quota" in n for n in notes))
        self.assertEqual(client.calls, 4)                       # batch 1: 3 calls, batch 2: 1 call

    def test_without_patience_the_error_is_raised_at_once_as_for_a_user_request(self):
        waits, client = [], FakeEmbeddingClient([LlmRateLimited("RESOURCE_EXHAUSTED", 5.0)])
        with self.assertRaises(LlmRateLimited):
            asyncio.run(self.embedder(client, 0.0, waits).embed_query("a"))
        self.assertEqual(waits, [])

    def test_patience_runs_out(self):
        waits, client = [], FakeEmbeddingClient([LlmRateLimited("RESOURCE_EXHAUSTED", 40.0)] * 5)
        with self.assertRaises(LlmRateLimited):
            asyncio.run(self.embedder(client, 100.0, waits).embed_documents(["a"]))
        self.assertEqual(waits, [40.0, 40.0])                   # a third wait would pass 100 s

    def test_vectors_computed_before_a_stop_are_kept_for_the_next_run(self):
        path = os.path.join(tempfile.mkdtemp(prefix="emb "), "c.sqlite")
        waits, client = [], FakeEmbeddingClient([])
        first = self.embedder(client, 0.0, waits, path=path)
        asyncio.run(first.embed_documents(["a", "b"]))           # batch of 2: stored
        second_client = FakeEmbeddingClient([LlmRateLimited("RESOURCE_EXHAUSTED", 1.0)])
        second = self.embedder(second_client, 0.0, waits, path=path)
        with self.assertRaises(LlmRateLimited):
            asyncio.run(second.embed_documents(["a", "b", "c", "d"]))   # a, b come from the cache; c, d hit the quota
        self.assertEqual(second.hits, 2)
        rows = sqlite3.connect(path).execute("SELECT COUNT(*) FROM embeddings").fetchone()[0]
        self.assertEqual(rows, 2)
        third = self.embedder(FakeEmbeddingClient([]), 0.0, waits, path=path)
        self.assertEqual(asyncio.run(third.embed_documents(["a", "b", "c", "d"])).shape, (4, 4))
        self.assertEqual(third.hits, 2)
        self.assertTrue(np.allclose(asyncio.run(third.embed_query("a"))[0], 1.0))


if __name__ == "__main__":
    unittest.main()


class TestOutputLimitAndDiagnosis(ApiCase):
    """Patch 4 (15 Dec 2026): the diagnosis showed 305 of 320 tokens spent on hidden thinking; the limit is now 2048 and the length is set by words."""

    def test_every_answer_request_carries_the_configured_limit_not_a_short_one(self):
        self.assertEqual(Config.from_env({}).max_output_tokens, 2048)
        self.client.put("/v1/profile", json={"settings": {"length": "short"}}, headers=auth())
        self.chat(QUESTION)
        self.assertEqual(self.stack.gemini.calls[-1]["config"]["maxOutputTokens"], 2048)
        self.assertIn("under about 80 words", self.stack.gemini.calls[-1]["system"])

    def test_the_diagnosis_waits_for_the_quota_and_reports_the_wait(self):
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
        import diagnose_generation as diag

        class Client:
            base = "http://x"

            def __init__(self, failures):
                self.failures = failures

            async def _post(self, url, body):
                if self.failures:
                    self.failures -= 1
                    raise LlmRateLimited("RESOURCE_EXHAUSTED", 7.0)
                return {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": "ok [END]"}]}}],
                        "usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 3, "thoughtsTokenCount": 40}}

        slept = []

        async def sleep(seconds):
            slept.append(seconds)

        row = asyncio.run(diag.probe(Client(2), "m", "label", 320, "", patience=300.0, sleep=sleep))
        self.assertEqual((row["finish"], row["thought"], row["ended"]), ("STOP", 40, "yes"))
        self.assertEqual(slept, [20.0, 40.0])
        self.assertIn("waiting 60 s", row["note"])
        gave_up = asyncio.run(diag.probe(Client(5), "m", "label", 320, "", patience=30.0, sleep=sleep))
        self.assertEqual(gave_up["finish"], "-")
        self.assertIn("gave up after waiting 20 s", gave_up["note"])
