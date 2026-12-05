"""Tests of the structured logs (JSON formatter, Loki push), tracing set-up and the entry point: python -m unittest."""
import io
import json
import logging
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

import observability
from observability import JsonFormatter, LokiHandler, correlation_id, log


def record(message="hello", level=logging.INFO, name="exo", fields=None, exc_info=None):
    r = logging.LogRecord(name, level, __file__, 1, message, (), exc_info)
    if fields is not None:
        r.exo_fields = fields
    return r


class Formatter(unittest.TestCase):
    def test_one_json_object_with_the_common_fields(self):
        token = correlation_id.set("cid-1")
        try:
            line = JsonFormatter().format(record(fields={"jobId": "j-1"}))
        finally:
            correlation_id.reset(token)
        entry = json.loads(line)
        self.assertEqual((entry["level"], entry["service"], entry["correlationId"], entry["message"], entry["jobId"]),
                         ("info", "inference", "cid-1", "hello", "j-1"))
        self.assertRegex(entry["time"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
        self.assertNotIn("logger", entry)

    def test_foreign_loggers_and_exceptions(self):
        try:
            raise RuntimeError("boom")
        except RuntimeError:
            import sys
            entry = json.loads(JsonFormatter().format(record("x", logging.ERROR, "uvicorn.error", exc_info=sys.exc_info())))
        self.assertEqual((entry["level"], entry["logger"]), ("error", "uvicorn.error"))
        self.assertIn("RuntimeError: boom", entry["stack"])

    def test_trace_ids_inside_a_sampled_span(self):
        from opentelemetry import trace
        from opentelemetry.sdk.trace import TracerProvider
        tracer = TracerProvider().get_tracer("test")
        with trace.use_span(tracer.start_span("s"), end_on_exit=True):
            entry = json.loads(JsonFormatter().format(record()))
        self.assertRegex(entry["traceId"], r"^[0-9a-f]{32}$")
        self.assertRegex(entry["spanId"], r"^[0-9a-f]{16}$")


class Loki(unittest.TestCase):
    def test_lines_are_pushed_by_level_and_dropped_when_loki_is_down(self):
        received = []

        class Sink(BaseHTTPRequestHandler):
            def do_POST(self):
                received.append((self.path, json.loads(self.rfile.read(int(self.headers["content-length"])))))
                self.send_response(204)
                self.end_headers()

            def log_message(self, *a):
                pass
        server = HTTPServer(("127.0.0.1", 0), Sink)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            handler = LokiHandler(f"http://127.0.0.1:{server.server_port}/")
            handler.setFormatter(JsonFormatter())
            handler.emit(record("a"))
            handler.emit(record("b", logging.WARNING))
            handler.ship()
            handler.ship()  # empty buffer: nothing sent
        finally:
            server.shutdown()
        self.assertEqual(len(received), 1)
        path, payload = received[0]
        self.assertEqual(path, "/loki/api/v1/push")
        self.assertEqual(sorted(s["stream"]["level"] for s in payload["streams"]), ["info", "warn"])
        handler.emit(record("c"))
        handler.ship()  # server stopped → dropped, no exception
        self.assertEqual(handler.dropped, 1)

    def test_buffer_is_bounded(self):
        handler = LokiHandler("http://127.0.0.1:1")
        handler.setFormatter(JsonFormatter())
        handler.MAX_BUFFER = 2
        for _ in range(3):
            handler.emit(record())
        self.assertEqual((len(handler.buffer), handler.dropped), (2, 1))


class Setup(unittest.TestCase):
    def tearDown(self):
        logging.getLogger()._exo_configured = False  # type: ignore[attr-defined]

    def test_setup_logging_routes_everything_through_json(self):
        root = logging.getLogger()
        saved = root.handlers[:]
        root._exo_configured = False  # type: ignore[attr-defined]
        out = io.StringIO()
        try:
            with mock.patch.dict(os.environ, {"LOKI_URL": "http://127.0.0.1:1"}), mock.patch("sys.stdout", out):
                observability.setup_logging()
                observability.setup_logging()  # idempotent
                self.assertEqual(len(root.handlers), 2)
                log("warn", "structured", n=1)
                logging.getLogger("uvicorn").info("plain")
            lines = [json.loads(x) for x in out.getvalue().splitlines()]
            self.assertEqual([x["message"] for x in lines], ["structured", "plain"])
            self.assertEqual(lines[0]["n"], 1)
        finally:
            root.handlers[:] = saved

    def test_tracing_only_with_an_endpoint(self):
        with mock.patch.dict(os.environ, {}, clear=True), mock.patch("opentelemetry.trace.set_tracer_provider") as set_provider:
            observability.setup_tracing()
            set_provider.assert_not_called()
        with mock.patch.dict(os.environ, {"OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:1"}), \
                mock.patch("opentelemetry.trace.set_tracer_provider") as set_provider:
            observability.setup_tracing()
            set_provider.assert_called_once()


class EntryPoint(unittest.TestCase):
    def test_build_app_wires_the_configured_backend_and_main_starts_uvicorn(self):
        import main
        root = logging.getLogger()
        saved = root.handlers[:]
        try:
            with mock.patch.dict(os.environ, {"AMQP_URL": "amqp://guest:guest@127.0.0.1:1/", "MODEL_BACKEND": "stub"}, clear=True):
                app = main.build_app()
                self.assertEqual(app.title, "Exo Retrieval — inference service (internal)")
                with mock.patch("uvicorn.run") as run:
                    main.main()
                self.assertEqual(run.call_args.kwargs["port"], 8000)
            with mock.patch.dict(os.environ, {"AMQP_URL": "amqp://x", "MODEL_BACKEND": "nope"}, clear=True):
                with self.assertRaises(ValueError):
                    main.build_app()
        finally:
            root.handlers[:] = saved
            root._exo_configured = False  # type: ignore[attr-defined]


if __name__ == "__main__":
    unittest.main()
