"""The assistant service wired for scripts (dialogs, load test): the real application, with a chosen model backend.

    mode "fake"    the scripted Gemini stand-in of tests/fakes.py: no network, no key. It proves the pipeline (routing, tools, citations, refusals,
                   limits), NOT the quality of generated text: its answers are a fixed sentence with the citations of the evidence.
    mode "gemini"  the live Gemini API with the key of the environment (GEMINI_API_KEY or GEMINI_API_KEY_FILE) and the configured models.

In both modes the platform behind the tools is the scripted FakePlatform of the tests (one known job and one known result), because the
real platform needs the whole stack; the tools themselves (schemas, validation, token forwarding, sanitising) are the real ones.
"""
from __future__ import annotations

import dataclasses
import os
import sys
import tempfile
from typing import List, Optional

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
SERVICE = os.path.dirname(HERE)
if SERVICE not in sys.path:
    sys.path.insert(0, SERVICE)

from api import create_app  # noqa: E402
from config import Config  # noqa: E402
from llm import GeminiClient, ModelRouter  # noqa: E402
from metrics import MetricsHooks  # noqa: E402
from orchestrator import Orchestrator  # noqa: E402
from retrieval import GeminiEmbedder, KnowledgeBase, LocalEmbedder, VectorStore  # noqa: E402
from secret_env import load_secret_env  # noqa: E402
from sessions import SessionStore  # noqa: E402
from tests.fakes import SECRET, FakePlatform, Stack  # noqa: E402
from tools import PlatformClient  # noqa: E402

DEFAULT_CORPUS = "corpus/knowledge.jsonl,corpus/papers.jsonl"


def corpus_paths(spec: Optional[str] = None) -> str:
    return ",".join(os.path.join(SERVICE, p.strip()) if not os.path.isabs(p.strip()) else p.strip() for p in (spec or DEFAULT_CORPUS).split(","))


class Harness:
    """app, orchestrator, kb, platform double; close() releases the files."""

    def __init__(self, mode: str, corpus: Optional[str] = None, embedder: str = "local", **overrides):
        self.mode = mode
        if mode == "fake":
            self.stack = Stack(llm=True, corpus=corpus_paths(corpus), **overrides)
            self.app, self.orchestrator, self.kb, self.platform = self.stack.app, self.stack.orchestrator, self.stack.kb, self.stack.platform
            self.gemini = self.stack.gemini
            self.cfg = self.stack.cfg
            self.secret = SECRET
            self._client = None
            return
        if mode != "gemini":
            raise ValueError("mode must be fake or gemini")
        load_secret_env()
        base = Config.from_env({**os.environ, "JWT_SECRET": os.environ.get("JWT_SECRET") or SECRET})
        if not base.gemini_api_key:
            raise SystemExit("GEMINI_API_KEY (or GEMINI_API_KEY_FILE) is not set: create a key in Google AI Studio and put it into .env")
        self.dir = tempfile.TemporaryDirectory(prefix="assistant run ")
        self.cfg = dataclasses.replace(base, data_dir=self.dir.name, corpus_path=corpus_paths(corpus), jwt_secret=base.jwt_secret or SECRET, rate_per_minute=1000, **overrides)
        self.secret = self.cfg.jwt_secret
        self._client = GeminiClient(self.cfg.gemini_api_key, self.cfg.gemini_base_url, self.cfg.llm_timeout_s, thinking_level=self.cfg.thinking_level)
        router = ModelRouter(self._client, self.cfg, MetricsHooks(self.cfg.prices))
        emb = GeminiEmbedder(self._client, self.cfg.embedding_model, self.cfg.embedding_dim, os.path.join(self.dir.name, "emb.sqlite")) if embedder == "gemini" else LocalEmbedder()
        self.kb = KnowledgeBase(os.path.join(self.dir.name, "kb.sqlite"), VectorStore(None), emb, self.cfg.min_relevance)
        sessions = SessionStore(os.path.join(self.dir.name, "s.sqlite"))
        self.platform = FakePlatform()
        platform_client = PlatformClient("http://gateway.test", 3, httpx.AsyncClient(transport=self.platform.transport()))
        self.orchestrator = Orchestrator(self.cfg, self.kb, sessions, router, platform_client)

        async def startup():
            await self.kb.load_corpus(self.cfg.corpus_path)

        self.sessions = sessions
        self.app = create_app(self.cfg, self.orchestrator, self.kb, sessions, router, startup)
        self.gemini = None

    def close(self) -> None:
        if self.mode == "fake":
            self.stack.close()
        else:
            self.kb.close()
            self.sessions.close()
            self.dir.cleanup()

    def models_used(self) -> List[str]:
        cfg = self.cfg
        return [cfg.model_fast, cfg.model_main, cfg.model_strong, *cfg.model_fallbacks]
