import os
import sys
import tempfile
import unittest
import warnings

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
warnings.filterwarnings("ignore")

from starlette.testclient import TestClient

import main
from config import Config
from tests.fakes import SECRET, auth, subset_corpus


class TestMain(unittest.TestCase):
    def test_build_app_without_a_key_serves_and_answers_from_the_knowledge_base(self):
        with tempfile.TemporaryDirectory(prefix="main test ") as d:
            cfg = Config(jwt_secret=SECRET, data_dir=d, corpus_path=subset_corpus())
            app = main.build_app(cfg)
            with TestClient(app) as client:
                self.assertEqual(client.get("/health/ready").json()["llm"], "not_configured")
                r = client.post("/v1/chat", json={"message": "What is the out of distribution threshold of the surrogate model?"}, headers=auth())
                self.assertEqual(r.json()["degraded"], "llm_not_configured")
            # a second start with the same data directory reuses the stored index
            with TestClient(main.build_app(cfg)) as client:
                self.assertEqual(client.get("/health/ready").status_code, 200)

    def test_missing_jwt_secret_stops_the_service(self):
        with tempfile.TemporaryDirectory(prefix="main test ") as d:
            with self.assertRaises(SystemExit):
                main.build_app(Config(data_dir=d))

    def test_gemini_embeddings_need_a_key(self):
        with tempfile.TemporaryDirectory(prefix="main test ") as d:
            with self.assertRaises(SystemExit):
                main.build_app(Config(jwt_secret=SECRET, data_dir=d, embedding_backend="gemini"))


if __name__ == "__main__":
    unittest.main()
