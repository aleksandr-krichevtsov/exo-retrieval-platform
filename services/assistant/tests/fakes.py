"""Test doubles: a fake Gemini API and a fake platform (gateway), both as httpx MockTransport handlers (no network, no real key).

The Gemini fake follows the shape of the documented REST API (candidates[].content.parts[].text, usageMetadata, SSE for streaming,
error bodies {"error": {"status", "message"}}); it is a stand-in for tests, not a claim about the live service: live behaviour is
checked by scripts/check_models.py and scripts/dialogs.py on a machine that can reach the API.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
import time
from typing import Callable, Dict, List, Optional

import httpx
import jwt

import prompts
from api import create_app
from config import Config
from llm import GeminiClient, ModelRouter
from orchestrator import Orchestrator
from retrieval import KnowledgeBase, LocalEmbedder, VectorStore
from sessions import SessionStore
from tools import PlatformClient

SECRET = "test-secret-" + "x" * 30
HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(os.path.dirname(HERE), "corpus", "knowledge.jsonl")
JOB_ID = "11111111-2222-4333-8444-555555555555"
RESULT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

# The platform's answers, in the shapes of docs/api/schemas (a test compares the field names); the values are invented test data.
MODEL_ID, DATASET_ID, SPECTRUM_ID = "00000000-0000-4000-8000-000000000211", "00000000-0000-4000-8000-000000000101", "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff"
JOB = {"id": JOB_ID, "spectrumId": SPECTRUM_ID, "modelVersionId": MODEL_ID, "status": "succeeded",
       "submittedAt": "2026-12-20T10:00:00.000Z", "startedAt": "2026-12-20T10:00:00.100Z", "finishedAt": "2026-12-20T10:00:01.280Z"}
PARAMETERS = [{"id": 1, "code": "temperature", "name": "Atmospheric temperature", "unit": "K"},
              {"id": 2, "code": "log_h2o", "name": "Water abundance", "unit": "log10 mixing ratio"}]
RESULT = {"id": RESULT_ID, "jobId": JOB_ID, "modelVersionId": MODEL_ID, "isInDistribution": True, "oodScore": 8.68, "oodThreshold": 11.65,
          "visibility": "private", "createdAt": "2026-12-20T10:00:01.300Z",
          "parameters": [{"parameterId": 2, "median": -4.01, "ci68Low": -4.11, "ci68High": -3.92, "ci95Low": -4.21, "ci95High": -3.82}],
          "provenance": {"spectrumSha256": "ab" * 32, "spectrumSource": "Simulation", "reductionPipeline": "none", "modelArtifactSha256": "cd" * 32, "softwareVersion": "surrogate-maf5-0.1.0",
                         "datasetVersionId": "00000000-0000-4000-8000-000000000111", "activityStartedAt": "2026-12-20T10:00:00.100Z",
                         "activityEndedAt": "2026-12-20T10:00:01.280Z", "agentService": "retrieval-service"}}
DATASET = {"id": DATASET_ID, "code": "abc", "name": "Atmospheric Big Challenge (ABC) database", "sourceUrl": "https://doi.org/10.5281/zenodo.6770103",
           "licence": {"code": "CC-BY-4.0", "name": "Creative Commons Attribution 4.0 International",
                       "url": "https://creativecommons.org/licenses/by/4.0/", "commercialUseAllowed": True},
           "redistributionAllowed": True, "derivedExportAllowed": True}
MODEL_VERSION = {"id": MODEL_ID, "model": "surrogate", "stage": 2, "version": "maf5-0.1.0", "status": "active", "calibrationPassed": True,
                 "artifactSha256": "cd" * 32, "trainedOn": DATASET, "trainedOnDatasetVersionId": "00000000-0000-4000-8000-000000000111",
                 "trainedOnDatasetVersionLabel": "test-1", "parameters": PARAMETERS}


def token(sub="user-1", roles=("researcher",), expires=600, secret=SECRET, issuer="exo-identity") -> str:
    return jwt.encode({"sub": sub, "roles": list(roles), "iss": issuer, "exp": int(time.time()) + expires}, secret, algorithm="HS256")


def auth(sub="user-1", roles=("researcher",)) -> Dict[str, str]:
    return {"Authorization": "Bearer " + token(sub, roles)}


class FakeGemini:
    """Scripted behaviour per model: queue of failures ('429', '500', '404', 'timeout', 'blocked', 'empty', '401') before success."""

    def __init__(self):
        self.calls: List[dict] = []
        self.failures: Dict[str, List[str]] = {}
        self.answer: Optional[Callable[[str, str, str], str]] = None   # (model, system, last user turn) -> text
        self.plan: Optional[dict] = None                                # what the planner returns; None = no tools
        self.planner_text: Optional[str] = None                         # raw planner output (to test garbage)
        self.input_tokens, self.output_tokens = 120, 40
        self.finish_reason = "STOP"                                     # what a successful answer reports ("MAX_TOKENS": cut off by the output limit)
        self.thought_tokens = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        match = re.search(r"/models/([^:/]+):(\w+)", request.url.path)
        if not match:
            return httpx.Response(404, json={"error": {"status": "NOT_FOUND", "message": "no such method"}})
        model, method = match.groups()
        assert request.headers.get("x-goog-api-key") == "test-key"
        assert "key=" not in str(request.url)
        body = json.loads(request.content)
        system = body["systemInstruction"]["parts"][0]["text"]
        last_parts = body["contents"][-1]["parts"]
        user = last_parts[0]["text"]
        images = [p["inlineData"] for p in last_parts if "inlineData" in p]
        self.calls.append({"model": model, "method": method, "system": system, "user": user, "images": images, "config": body.get("generationConfig", {}),
                           "history": [c["parts"][0]["text"] for c in body["contents"]]})
        queue = self.failures.get(model, [])
        if queue:
            failure = queue.pop(0)
            if failure == "timeout":
                raise httpx.ReadTimeout("slow", request=request)
            if failure == "blocked":
                return httpx.Response(200, json={"promptFeedback": {"blockReason": "SAFETY"}})
            if failure == "empty":
                return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": ""}]}, "finishReason": "STOP"}]})
            status = int(failure)
            headers = {"retry-after": "1"} if status == 429 else {}
            return httpx.Response(status, headers=headers, json={"error": {"status": {429: "RESOURCE_EXHAUSTED", 500: "INTERNAL", 503: "UNAVAILABLE", 404: "NOT_FOUND", 401: "UNAUTHENTICATED"}.get(status, "ERROR"),
                                                                           "message": f"scripted failure {status}"}})
        text = self._text(model, system, user, bool(images))
        usage = {"promptTokenCount": self.input_tokens, "candidatesTokenCount": self.output_tokens}
        if self.thought_tokens:
            usage["thoughtsTokenCount"] = self.thought_tokens
        if method == "streamGenerateContent":
            words = text.split(" ")
            chunks = [" ".join(words[i:i + 3]) + (" " if i + 3 < len(words) else "") for i in range(0, len(words), 3)]
            lines = [f"data: {json.dumps({'candidates': [{'content': {'parts': [{'text': c}]}}]})}\n\n" for c in chunks]
            lines.append(f"data: {json.dumps({'candidates': [{'content': {'parts': [{'text': ''}]}, 'finishReason': self.finish_reason}], 'usageMetadata': usage})}\n\n")
            return httpx.Response(200, content="".join(lines).encode(), headers={"content-type": "text/event-stream"})
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": self.finish_reason}], "usageMetadata": usage})

    def _text(self, model: str, system: str, user: str, has_image: bool = False) -> str:
        if system == prompts.PLANNER_SYSTEM:
            if self.planner_text is not None:
                return self.planner_text
            return json.dumps(self.plan if self.plan is not None else {"tools": [], "use_knowledge_base": True})
        if system == prompts.SUMMARY_SYSTEM:
            return "Notes: the user asked about calibration of the surrogate."
        if self.answer:
            return self.answer(model, system, user)
        blocks = "".join(re.findall(r"<(?:sources|tool_results)>(.*?)</(?:sources|tool_results)>", user, re.S))
        labels = re.findall(r"^\[(S\d+|T\d+)\]", blocks, re.M)
        if has_image:
            labels = ["I1", *labels]
        cites = " ".join(f"[{label}]" for label in dict.fromkeys(labels))
        return f"Answer from the evidence {cites}".strip()

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


class FakePlatform:
    """The gateway as the tools see it. Checks the bearer token and returns a job or result only to its owner."""

    def __init__(self):
        self.calls: List[dict] = []
        self.owner = "user-1"
        self.down = False
        self.hostile_note: Optional[str] = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append({"path": request.url.path, "query": dict(request.url.params), "auth": request.headers.get("authorization"), "cid": request.headers.get("x-correlation-id")})
        if self.down:
            raise httpx.ConnectError("refused", request=request)
        bearer = request.headers.get("authorization", "")
        if not bearer.startswith("Bearer "):
            return httpx.Response(401, json={"statusCode": 401})
        who = jwt.decode(bearer[7:], SECRET, algorithms=["HS256"], issuer="exo-identity")["sub"]
        path = request.url.path
        if path == f"/api/retrieval/jobs/{JOB_ID}":
            if who != self.owner:
                return httpx.Response(404, json={"statusCode": 404})
            # userId and email are not fields of the API: they are there so that the tests see the tools strip them; note carries the hostile text
            return httpx.Response(200, json={**JOB, "userId": who, "email": "owner@example.org", "note": self.hostile_note or ""})
        if path == f"/api/registry/results/{RESULT_ID}":
            if who != self.owner:
                return httpx.Response(404, json={"statusCode": 404})
            return httpx.Response(200, json=RESULT)
        if path == "/api/registry/results":
            return httpx.Response(200, json={"items": [RESULT], "total": 1})
        if path == "/api/catalog/parameters":
            return httpx.Response(200, json=PARAMETERS)
        if path == "/api/catalog/datasets":
            return httpx.Response(200, json=[DATASET])
        if path == "/api/catalog/model-versions":
            return httpx.Response(200, json=[MODEL_VERSION])
        return httpx.Response(404, json={"statusCode": 404})

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


class Stack:
    """The whole service with fakes: app, orchestrator, knowledge base, sessions, the two fake servers."""

    def __init__(self, llm: bool = True, corpus: Optional[str] = CORPUS, **overrides):
        self.dir = tempfile.TemporaryDirectory(prefix="assistant test ")        # a space in the path on purpose
        base = dict(jwt_secret=SECRET, data_dir=self.dir.name, corpus_path=corpus or "/nonexistent.jsonl", gemini_api_key="test-key" if llm else "",
                    llm_attempts=2, rate_per_minute=1000, model_rpm=1000,
                    min_relevance=0.29)   # the tests use a small subset of the corpus, whose relevance scale differs; the production threshold is chosen by scripts/eval_retrieval.py
        base.update(overrides)
        self.cfg = Config(**base)
        self.gemini, self.platform = FakeGemini(), FakePlatform()
        self.sleeps: List[float] = []

        async def no_sleep(seconds: float):
            self.sleeps.append(seconds)

        client = GeminiClient("test-key", "https://gemini.test/v1beta", 5, httpx.AsyncClient(transport=self.gemini.transport())) if llm else None
        self.router = ModelRouter(client, self.cfg, sleep=no_sleep) if client else None
        self.kb = KnowledgeBase(os.path.join(self.dir.name, "kb.sqlite"), VectorStore(None), LocalEmbedder(), self.cfg.min_relevance)
        self.sessions = SessionStore(os.path.join(self.dir.name, "s.sqlite"))
        self.platform_client = PlatformClient("http://gateway.test", 3, httpx.AsyncClient(transport=self.platform.transport()))
        self.orchestrator = Orchestrator(self.cfg, self.kb, self.sessions, self.router, self.platform_client)

        async def startup():
            await self.kb.load_corpus(self.cfg.corpus_path)

        self.app = create_app(self.cfg, self.orchestrator, self.kb, self.sessions, self.router, startup)

    def close(self):
        self.kb.close()
        self.sessions.close()
        self.dir.cleanup()


SUBSET = ("docs/ml/model-card.md", "docs/ml/data.md", "docs/api/guides/errors.md", "docs/api/guides/rate-limits.md", "docs/ml/evidence/platform-surrogate-check.txt",
          "docs/api/guides/getting-started.md", "docs/ml/evidence/latency_optimization.json")
_subset_path: Optional[str] = None


def subset_corpus() -> str:
    """A small part of the real snapshot (a few documents), so that each test builds its index in a fraction of a second."""
    global _subset_path
    if _subset_path is None:
        handle, _subset_path = tempfile.mkstemp(prefix="corpus subset ", suffix=".jsonl")
        with os.fdopen(handle, "w", encoding="utf-8") as out, open(CORPUS, encoding="utf-8") as src:
            for line in src:
                if json.loads(line)["source"] in SUBSET:
                    out.write(line)
    return _subset_path
