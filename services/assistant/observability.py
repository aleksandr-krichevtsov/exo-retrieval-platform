"""Structured logs of the assistant service: one JSON object per line on stdout and, when LOKI_URL is set, pushed to
Grafana Loki. The same fields as the Node services (services/common/src/logger.ts): time, level, service, traceId and
spanId of the current span, correlationId, message, extra fields.

Every Python logger (ours, uvicorn's, httpx's) goes through the JSON formatter, so no plain-text line reaches
the log store.
"""
from __future__ import annotations

import contextvars
import json
import logging
import os
import sys
import threading
import time
import urllib.request
from typing import Optional

SERVICE = "assistant"
correlation_id: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("correlation_id", default=None)
LEVELS = {logging.DEBUG: "debug", logging.INFO: "info", logging.WARNING: "warn", logging.ERROR: "error", logging.CRITICAL: "error"}


def _trace_fields() -> dict:
    try:
        from opentelemetry import trace
    except ImportError:  # the tests run without the tracing packages
        return {}
    ctx = trace.get_current_span().get_span_context()
    if ctx.is_valid and ctx.trace_flags.sampled:
        return {"traceId": format(ctx.trace_id, "032x"), "spanId": format(ctx.span_id, "016x")}
    return {}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {"time": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)) + f".{int(record.msecs):03d}Z",
                 "level": LEVELS.get(record.levelno, "info"), "service": SERVICE, **_trace_fields()}
        cid = correlation_id.get()
        if cid:
            entry["correlationId"] = cid
        entry["message"] = record.getMessage()
        if record.name != "exo":
            entry["logger"] = record.name
        entry.update(getattr(record, "exo_fields", {}) or {})
        if record.exc_info:
            entry["stack"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


class LokiHandler(logging.Handler):
    """Buffers formatted lines and pushes them to Loki once a second; drops them if Loki cannot be reached
    (logging must never stop the service)."""

    MAX_BUFFER = 5000

    def __init__(self, url: str):
        super().__init__()
        self.url = url.rstrip("/") + "/loki/api/v1/push"
        self.buffer: list = []
        self._buffer_lock = threading.Lock()  # not "lock": logging.Handler uses that name for its own lock
        self.dropped = 0
        threading.Thread(target=self._ship_forever, daemon=True, name="loki-shipper").start()

    def emit(self, record: logging.LogRecord) -> None:
        line = self.format(record)
        with self._buffer_lock:
            if len(self.buffer) < self.MAX_BUFFER:
                self.buffer.append((LEVELS.get(record.levelno, "info"), str(time.time_ns()), line))
            else:
                self.dropped += 1

    def ship(self) -> None:
        with self._buffer_lock:
            batch, self.buffer = self.buffer, []
        if not batch:
            return
        streams: dict = {}
        for level, ts, line in batch:
            streams.setdefault(level, []).append([ts, line])
        payload = {"streams": [{"stream": {"app": "exo-retrieval", "service": SERVICE, "level": lvl}, "values": v}
                               for lvl, v in streams.items()]}
        try:
            req = urllib.request.Request(self.url, data=json.dumps(payload).encode(),
                                         headers={"content-type": "application/json"}, method="POST")
            urllib.request.urlopen(req, timeout=2).close()
        except Exception:  # noqa: BLE001 — Loki down or slow: the lines are still on stdout
            self.dropped += len(batch)

    def _ship_forever(self) -> None:
        while True:
            time.sleep(1)
            self.ship()


def setup_logging() -> None:
    """Root logger → JSON on stdout (+ Loki). Idempotent."""
    root = logging.getLogger()
    if getattr(root, "_exo_configured", False):
        return
    root.handlers.clear()
    formatter = JsonFormatter()
    stdout = logging.StreamHandler(sys.stdout)
    stdout.setFormatter(formatter)
    root.addHandler(stdout)
    if os.environ.get("LOKI_URL"):
        loki = LokiHandler(os.environ["LOKI_URL"])
        loki.setFormatter(formatter)
        root.addHandler(loki)
    root.setLevel(os.environ.get("LOG_LEVEL", "INFO").upper())
    logging.getLogger("httpx").setLevel(logging.WARNING)  # httpx logs every request URL at INFO
    root._exo_configured = True  # type: ignore[attr-defined]


_logger = logging.getLogger("exo")


def log(level: str, message: str, **fields) -> None:
    """log("info", "chat completed", intent=...) — the structured log call used across the service."""
    lvl = {"debug": logging.DEBUG, "info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR}[level]
    _logger.log(lvl, message, extra={"exo_fields": fields})


def setup_tracing() -> None:
    """OTLP/HTTP export to Jaeger when OTEL_EXPORTER_OTLP_ENDPOINT is set; otherwise the no-op tracer of the API."""
    if not os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT"):
        return
    from opentelemetry import trace
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor
    provider = TracerProvider(resource=Resource.create({"service.name": os.environ.get("OTEL_SERVICE_NAME", SERVICE)}))
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(provider)
