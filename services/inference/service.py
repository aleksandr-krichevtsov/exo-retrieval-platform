"""Business layer of the inference service: runs one request through the loaded model backend.

Used by both entry points — the RabbitMQ worker (worker.py, the platform's path) and the HTTP API (api.py, direct
calls and checks) — so the rules live in one place: one model run at a time (BA K1: one CPU core), timing and
outcome metrics, the output rules of model_backend.check_prediction.
"""
from __future__ import annotations

import threading
import time

from prometheus_client import Counter, Histogram

from model_backend import ModelBackend, ModelInfo, run_backend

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

    def infer(self, body: dict, entry: str = "worker") -> dict:
        """{parameters, spectrum} → {parameters, oodScore, oodThreshold, softwareVersion}."""
        if not self.ready:
            raise ModelNotReady("the model is still loading")
        try:
            with self._lock:
                started = time.perf_counter()  # the model run only, not the wait for the lock
                answer = run_backend(self.backend, body)
                DURATION.observe(time.perf_counter() - started)
        except Exception:
            MODEL_RUNS.labels(entry, "error").inc()
            raise
        MODEL_RUNS.labels(entry, "ok").inc()
        return answer
