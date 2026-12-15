"""The evidence scripts run end to end in fake mode (no network): dialogs meet their expectations, the load test finishes without failures."""
import os
import sys
import tempfile
import unittest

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
