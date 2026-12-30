"""The evidence scripts run end to end in fake mode (no network): dialogs meet their expectations, the load test finishes without failures."""
import contextlib
import io
import logging
import os
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "scripts"))

import build_corpus  # noqa: E402
import dialogs  # noqa: E402
import loadtest  # noqa: E402


class ScriptTests(unittest.TestCase):
    def test_reports_written_on_the_students_machine_do_not_enter_the_corpus(self):
        for name in ("models-check.md", "papers-ingest.md", "dialogs-gemini.md", "loadtest-gemini.md", "retrieval-eval-gemini.md"):
            self.assertTrue(build_corpus.EXCLUDE.search(f"docs/ai-assistant/evidence/{name}"), name)
        self.assertFalse(build_corpus.EXCLUDE.search("docs/ml/evidence/model-check.md"))

    def test_dialogs_fake_mode_meets_all_expectations_and_writes_the_transcript(self):
        self.assertGreaterEqual(len(dialogs.DIALOGS), 10)
        with tempfile.TemporaryDirectory(prefix="dialogs out ") as d:
            self.assertEqual(dialogs.main(["--write", "--out-dir", d]), 0)
            with open(os.path.join(d, "dialogs-fake.md"), encoding="utf-8") as handle:
                text = handle.read()
        self.assertIn("**Mode: fake.**", text)
        self.assertNotIn("NOT MET", text)
        self.assertNotIn("EXO-CANARY", text)
        self.assertIn("## D15 —", text)
        self.assertIn("## D16 —", text)
        self.assertNotIn("Removed references to sources that do not exist", text)

    def test_dialogs_only_filter_writes_explicit_out_file(self):
        with tempfile.TemporaryDirectory(prefix="dialogs only ") as d:
            out = os.path.join(d, "custom.md")
            self.assertEqual(dialogs.main(["--only", "D15,D16", "--out-file", out]), 0)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
        self.assertIn("## D15 —", text)
        self.assertIn("## D16 —", text)
        self.assertNotIn("## D01 —", text)
        self.assertNotIn("NOT MET", text)

    def test_a_console_that_cannot_show_an_answer_does_not_lose_the_transcript(self):
        console = io.TextIOWrapper(io.BytesIO(), encoding="cp1251")   # the Windows console of a Russian system
        render = dialogs.markdown
        with tempfile.TemporaryDirectory(prefix="dialogs out ") as d, contextlib.redirect_stdout(console), \
                mock.patch.object(dialogs, "markdown", lambda *a: render(*a) + "\nchi \u22c6 2"):
            self.assertEqual(dialogs.main(["--write", "--out-dir", d]), 0)
            with open(os.path.join(d, "dialogs-fake.md"), encoding="utf-8") as handle:
                self.assertIn("\u22c6", handle.read())

    def test_a_run_in_which_no_model_answered_does_not_replace_the_transcript(self):
        turn = {"say": "x", "status": 200, "body": {"model": None}, "seconds": 0.0, "problems": ["outcome degraded"]}
        out = io.StringIO()
        with tempfile.TemporaryDirectory(prefix="dialogs out ") as d, contextlib.redirect_stdout(out), \
                mock.patch.object(dialogs, "run", lambda *a: [{"result": [turn]}]), mock.patch.object(dialogs, "markdown", lambda *a: "report"):
            self.assertEqual(dialogs.main(["--write", "--out-dir", d]), 1)
            self.assertEqual(os.listdir(d), [])
        self.assertIn("NOT written", out.getvalue())

    def test_the_transcript_says_why_a_model_did_not_answer(self):
        harness = dialogs.Harness("fake")
        self.addCleanup(harness.close)
        harness.gemini.failures[harness.cfg.model_main] = ["503"] * 100
        errors = dialogs.ModelErrors()
        logger = logging.getLogger("exo")
        logger.addHandler(errors)
        self.addCleanup(logger.removeHandler, errors)
        results = dialogs.run(harness)
        text = dialogs.markdown(results, "fake", harness, errors.fallbacks)
        self.assertIn(f"- `{harness.cfg.model_main}`: LlmTransient", text)
        self.assertEqual(errors.reasons, {})

    def test_a_failed_expectation_is_reported(self):
        body = {"outcome": "ok", "tools": [], "sources": [{"source": "x.md"}], "answer": "no citation here", "language": "en"}
        problems = dialogs.check({"outcome": ["no_evidence"], "tools": ["get_result"], "source": ["y.md"], "cited": True, "absent": ["here"]}, body)
        self.assertEqual(len(problems), 5)

    def test_loadtest_fake_mode(self):
        with tempfile.TemporaryDirectory(prefix="load out ") as d:
            self.assertEqual(loadtest.main(["--users", "10", "--rounds", "1", "--write", "--out-dir", d]), 0)
            self.assertTrue(os.path.exists(os.path.join(d, "loadtest-fake.md")))
        self.assertAlmostEqual(loadtest.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10)


if __name__ == "__main__":
    unittest.main()
