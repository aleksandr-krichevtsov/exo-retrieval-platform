"""Inference model — STUB, and the HTTP endpoints of the inference worker (worker.py).

Stands in for the neural surrogate until the model is trained. It accepts the same request and returns
the same response shape as the real service will, so the other services and the interface can be built
and tested now. The numbers are NOT a retrieval: they are deterministic placeholders derived from the
spectrum, and every response says so (softwareVersion "stub-0.1.0").

Endpoints: GET /health/live, GET /health/ready (worker.py sets READY: connected to the message broker), GET /metrics
(Prometheus) and POST /infer (direct call for manual checks; the platform sends its work through RabbitMQ).
"""
import hashlib
import json
import logging
import os
import statistics
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SOFTWARE_VERSION = "stub-0.1.0"
OOD_THRESHOLD = 3.0
REFERENCE_NOISE = 5e-5  # typical 1-sigma depth uncertainty of the training spectra (placeholder)

logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(message)s")
logging.getLogger("pika").setLevel(logging.WARNING)  # only our JSON lines on stdout
READY = lambda: True  # noqa: E731 — replaced by worker.py with the broker connection state


def READY_CHECK():
    return READY()

_loki = {"url": os.environ.get("LOKI_URL", "").rstrip("/"), "buffer": [], "lock": threading.Lock(), "dropped": 0}


def _ship_logs():
    """Pushes buffered log lines to Grafana Loki once a second (LOKI_URL); drops them if Loki cannot be reached."""
    while True:
        time.sleep(1)
        with _loki["lock"]:
            batch, _loki["buffer"] = _loki["buffer"], []
        if not batch:
            continue
        streams = {}
        for level, ts, line in batch:
            streams.setdefault(level, []).append([ts, line])
        payload = {"streams": [{"stream": {"app": "exo-retrieval", "service": "inference", "level": lvl}, "values": v}
                               for lvl, v in streams.items()]}
        try:
            req = urllib.request.Request(_loki["url"] + "/loki/api/v1/push", data=json.dumps(payload).encode(),
                                         headers={"content-type": "application/json"}, method="POST")
            urllib.request.urlopen(req, timeout=2).close()
        except Exception:  # noqa: BLE001 — logging must never fail the worker
            _loki["dropped"] += len(batch)


if _loki["url"]:
    threading.Thread(target=_ship_logs, daemon=True).start()


def log(level, message, **fields):
    trace_fields = {}
    try:
        from opentelemetry import trace
        ctx = trace.get_current_span().get_span_context()
        if ctx.is_valid and ctx.trace_flags.sampled:
            trace_fields = {"traceId": format(ctx.trace_id, "032x"), "spanId": format(ctx.span_id, "016x")}
    except ImportError:
        pass
    line = json.dumps({"time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "level": level,
                       "service": "inference", **trace_fields, "message": message, **fields})
    logging.info(line)
    if _loki["url"]:
        with _loki["lock"]:
            if len(_loki["buffer"]) < 5000:
                _loki["buffer"].append((level, f"{time.time_ns()}", line))


PLACEHOLDER = {  # centre and half-width of the 68% interval for each known parameter
    "temperature": (1200.0, 90.0), "log_h2o": (-3.6, 0.4), "log_co2": (-6.1, 0.8),
    "log_ch4": (-7.9, 1.2), "log_co": (-5.2, 1.4), "log_nh3": (-8.8, 1.3),
}


def infer(body):
    spectrum = body["spectrum"]
    if not spectrum:
        raise ValueError("spectrum is empty")
    errors = [float(p["depth_err"]) for p in spectrum]
    seed = int(hashlib.sha256(json.dumps(spectrum, sort_keys=True).encode()).hexdigest()[:8], 16)
    ood_score = round(statistics.median(errors) / REFERENCE_NOISE, 2)
    widen = 1.0 if ood_score <= OOD_THRESHOLD else 2.5
    params = []
    for i, code in enumerate(body.get("parameters", [])):
        centre, half = PLACEHOLDER.get(code, (0.0, 1.0))
        shift = ((seed >> (i * 3)) % 100 - 50) / 100 * half
        m, h = centre + shift, half * widen
        params.append({"code": code, "median": round(m, 3), "ci68": [round(m - h, 3), round(m + h, 3)],
                       "ci95": [round(m - 2 * h, 3), round(m + 2 * h, 3)]})
    return {"parameters": params, "oodScore": ood_score, "oodThreshold": OOD_THRESHOLD, "softwareVersion": SOFTWARE_VERSION}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        cid = self.headers.get("x-correlation-id")
        if cid:
            self.send_header("x-correlation-id", cid)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health/live":
            return self._send(200, {"status": "ok"})
        if self.path == "/health/ready":
            ready = READY_CHECK()
            return self._send(200 if ready else 503, {"status": "ok" if ready else "unavailable", "messageBroker": "ok" if ready else "down"})
        if self.path == "/metrics":
            from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
            data = generate_latest()
            self.send_response(200)
            self.send_header("content-type", CONTENT_TYPE_LATEST)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            return self.wfile.write(data)
        self._send(404, {"statusCode": 404, "message": "Not found"})

    def do_POST(self):
        if self.path != "/infer":
            return self._send(404, {"statusCode": 404, "message": "Not found"})
        started = time.perf_counter()
        cid = self.headers.get("x-correlation-id")
        try:
            length = int(self.headers.get("content-length", "0"))
            if length > 1_000_000:
                return self._send(413, {"statusCode": 413, "message": "Request too large"})
            result = infer(json.loads(self.rfile.read(length)))
            log("info", "inference", correlationId=cid, ms=round((time.perf_counter() - started) * 1000, 1))
            self._send(200, result)
        except (KeyError, ValueError, TypeError) as e:
            log("warn", "bad request", correlationId=cid, reason=str(e))
            self._send(400, {"statusCode": 400, "message": f"Bad request: {e}"})

    def log_message(self, *_):  # silence the default access log; structured logs above
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    log("info", f"inference stub listening on port {port}")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
