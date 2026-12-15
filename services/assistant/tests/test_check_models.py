"""scripts/check_models.py against a scripted Gemini (no network): offered / not offered identifiers, the optional call, the key never in the report."""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "scripts"))

import check_models as cm  # noqa: E402
from llm import GeminiClient  # noqa: E402

KEY = "AIza-test-key-0000"


def transport(offered, calls, failing=()):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["x-goog-api-key"] == KEY and "key=" not in str(request.url)
        if request.method == "GET" and request.url.path.endswith("/models"):
            return httpx.Response(200, json={"models": [{"name": f"models/{m}"} for m in offered]})
        calls.append(request.url.path)
        if any(f"/{m}:" in request.url.path for m in failing):
            return httpx.Response(404, json={"error": {"status": "NOT_FOUND", "message": "no longer available to new users"}})
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}], "usageMetadata": {"promptTokenCount": 9, "candidatesTokenCount": 1}})
    return httpx.MockTransport(handler)


class CheckModelsTests(unittest.TestCase):
    def run_main(self, offered, extra=(), env=None, failing=()):
        calls = []
        with tempfile.TemporaryDirectory(prefix="models check ") as d:
            report = os.path.join(d, "models-check.md")
            environment = {"GEMINI_API_KEY": KEY, "LLM_MODEL_FAST": "m-fast", "LLM_MODEL_MAIN": "m-main", "LLM_MODEL_STRONG": "m-strong",
                           "LLM_MODEL_FALLBACKS": "m-old", "JWT_SECRET": "x" * 40}
            environment.update(env or {})
            make = lambda cfg: GeminiClient(cfg.gemini_api_key, cfg.gemini_base_url, 5, httpx.AsyncClient(transport=transport(offered, calls, failing)))  # noqa: E731
            with mock.patch.dict(os.environ, environment, clear=True):
                code = cm.main(["--report", report, *extra], make_client=make)
            text = None
            if os.path.exists(report):
                with open(report, encoding="utf-8") as handle:
                    text = handle.read()
        return code, text, calls

    def test_all_offered_returns_zero_and_writes_a_dated_report_without_the_key(self):
        code, text, calls = self.run_main(["m-fast", "m-main", "m-strong", "m-old", "gemini-embedding-001"], ["--call", "--write"])
        self.assertEqual(code, 0)
        self.assertIn("All configured identifiers are offered", text)
        self.assertIn("ok (9 in / 1 out tokens)", text)
        self.assertNotIn(KEY, text)
        self.assertRegex(text, r"Run at \d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)")
        self.assertEqual(len(calls), 4)                    # four generation models, the embedding model is not called

    def test_a_missing_identifier_is_reported_with_the_same_family(self):
        code, text, calls = self.run_main(["m-fast", "m-main", "m-old", "m-strong-2", "gemini-embedding-001"], ["--call", "--write"])
        self.assertEqual(code, 1)
        self.assertIn("**NO**", text)
        self.assertIn("m-strong-2", text)
        self.assertEqual(len(calls), 3)                    # no call for a model that is not offered

    def test_an_offered_model_that_fails_the_call_is_not_reported_as_fine(self):
        code, text, calls = self.run_main(["m-fast", "m-main", "m-strong", "m-old", "gemini-embedding-001"], ["--call", "--write"], failing=["m-old"])
        self.assertEqual(code, 1)
        self.assertIn("1 generation call(s) failed", text)
        self.assertIn("LlmModelUnavailable", text)
        self.assertNotIn("every generation model answered", text)

    def test_no_key_is_a_clear_error_and_no_network_use(self):
        with mock.patch.dict(os.environ, {"JWT_SECRET": "x" * 40}, clear=True):
            self.assertEqual(cm.main([]), 2)

    def test_suggestions_and_roles(self):
        self.assertEqual(cm.suggestions(["gemini-3-a", "gemini-3-b", "other"], "gemini-3-z"), ["gemini-3-a", "gemini-3-b"])
        cfg = cm.Config.from_env({"JWT_SECRET": "x" * 40, "LLM_MODEL_FAST": "a", "LLM_MODEL_MAIN": "a", "LLM_MODEL_STRONG": "b", "LLM_MODEL_FALLBACKS": "c"})
        self.assertEqual(cm.configured(cfg)["a"], "fast + main")      # one model in two roles is reported with both
        self.assertEqual(json.dumps(sorted(cm.configured(cfg))), json.dumps(sorted(["a", "b", "c", cfg.embedding_model])))


if __name__ == "__main__":
    unittest.main()
