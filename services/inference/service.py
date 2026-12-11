"""Business layer of the inference service: runs one request through the loaded model backend.

Used by both entry points — the RabbitMQ worker (worker.py, the platform's path) and the HTTP API (api.py, direct
calls and checks) — so the rules live in one place: one model run at a time (BA K1: one CPU core), timing and
outcome metrics, the output rules of model_backend.check_prediction, and one structured log line per model run with
the input fingerprint (SHA-256 of the spectrum), the model version, the reliability score and the medians returned.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time

from prometheus_client import Counter, Histogram

from model_backend import ModelBackend, ModelInfo, run_backend
from observability import log

DURATION = Histogram("exo_inference_duration_seconds", "Duration of one model run",
                     buckets=(0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10))
MODEL_RUNS = Counter("exo_model_runs_total", "Model runs by entry point (worker, http) and outcome (ok, error)", ["entry", "outcome"])


class ModelNotReady(Exception):
    """The backend has not finished loading."""


class InferenceService:
    def __init__(self, backend: ModelBackend):
        self.backend = backend
        self._lock = threading.Lock()

    @property
    def ready(self) -> bool:
        return self.backend.loaded

    def load(self) -> None:
        self.backend.load()

    def info(self) -> ModelInfo:
        return self.backend.info()

    @staticmethod
    def input_sha256(body: dict) -> str:
        """Fingerprint of the input spectrum (canonical JSON of the points), logged instead of the data itself."""
        points = body.get("spectrum") if isinstance(body, dict) else None
        return hashlib.sha256(json.dumps(points, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()

    def infer(self, body: dict, entry: str = "worker") -> dict:
        """{parameters, spectrum} → {parameters, oodScore, oodThreshold, softwareVersion}."""
        if not self.ready:
            raise ModelNotReady("the model is still loading")
        fields = {"entry": entry, "inputSha256": self.input_sha256(body),
                  "points": len(body.get("spectrum") or []) if isinstance(body, dict) else 0,
                  "parameters": list(body.get("parameters") or []) if isinstance(body, dict) else [],
                  "softwareVersion": self.backend.software_version}
        started = None
        try:
            with self._lock:
                started = time.perf_counter()  # the model run only, not the wait for the lock
                answer = run_backend(self.backend, body)
                DURATION.observe(time.perf_counter() - started)
        except Exception as e:
            MODEL_RUNS.labels(entry, "error").inc()
            log("warn", "model run failed", **fields, reason=str(e) or type(e).__name__,
                durationMs=round((time.perf_counter() - started) * 1000, 2) if started else None)
            raise
        MODEL_RUNS.labels(entry, "ok").inc()
        log("info", "model run", **fields, durationMs=round((time.perf_counter() - started) * 1000, 2),
            oodScore=answer.get("oodScore"), oodThreshold=answer.get("oodThreshold"),
            inDistribution=answer.get("oodScore") is not None and answer["oodScore"] <= answer.get("oodThreshold", 0),
            medians={p["code"]: p["median"] for p in answer.get("parameters", [])})
        return answer
