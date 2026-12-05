"""Unit tests of the worker's delivery rules with a fake channel: python -m unittest (needs requirements.txt)."""
import json
import time
import unittest
import uuid
from types import SimpleNamespace
from unittest import mock

try:
    import worker
except ImportError as e:  # pika, prometheus-client or opentelemetry not installed
    worker = None
    MISSING = str(e)

SPECTRUM = [{"wavelength_um": w, "depth": 0.0145, "depth_err": 4e-5} for w in (1.0, 1.9, 2.8)]


class FakeChannel:
    def __init__(self):
        self.published, self.acked, self.nacked = [], [], []

    def basic_publish(self, exchange, routing_key, body, properties=None, mandatory=False):
        self.published.append((exchange, routing_key, json.loads(body) if body.startswith(b"{") else body, properties))

    def basic_ack(self, tag):
        self.acked.append(tag)

    def basic_nack(self, tag, requeue=True):
        self.nacked.append((tag, requeue))


def delivery(body, attempt=1, message_type="InferenceRequested"):
    headers = {"x-correlation-id": str(uuid.uuid4())}
    if attempt > 1:
        headers["x-death"] = [{"queue": "inference.requests", "reason": "rejected", "count": attempt - 1}]
    props = SimpleNamespace(message_id=str(uuid.uuid4()), type=message_type, headers=headers, content_type="application/json",
                            timestamp=0, app_id="retrieval")
    return SimpleNamespace(delivery_tag=7), props, json.dumps(body).encode()


@unittest.skipIf(worker is None, "worker dependencies not installed")
class DeliveryRules(unittest.TestCase):
    def setUp(self):
        self.ch = FakeChannel()
        self.w = worker.Worker("amqp://unused")
        self.w.ch = self.ch
        self.request = {"jobId": str(uuid.uuid4()), "modelVersionId": str(uuid.uuid4()), "parameters": ["temperature"], "spectrum": SPECTRUM}

    def types(self):
        return [p[3].type for p in self.ch.published]

    def test_valid_command_answers_started_and_completed_then_acknowledges(self):
        method, props, raw = delivery(self.request)
        self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceStarted", "InferenceCompleted"])
        self.assertTrue(all(p[0] == "exo.events" for p in self.ch.published))
        self.assertEqual(self.ch.acked, [7])
        self.assertTrue(all(p[3].headers.get("x-correlation-id") == props.headers["x-correlation-id"] for p in self.ch.published))

    def test_invalid_command_fails_the_job_and_goes_to_the_dead_letter_queue(self):
        method, props, raw = delivery(dict(self.request, spectrum=[]))
        self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceFailed", "InferenceRequested"])
        self.assertEqual(self.ch.published[1][:2], ("exo.dead", "inference.requests"))
        self.assertEqual(self.ch.published[1][3].headers["x-exo-dead-letter-kind"], "invalid")
        self.assertEqual(self.ch.acked, [7])

    def test_started_is_published_before_the_model_runs(self):
        seen = []
        with mock.patch.object(worker, "completed_answer", side_effect=lambda *a, **k: seen.append(self.types()) or ("InferenceCompleted", {}, "x")):
            method, props, raw = delivery(self.request)
            self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(seen, [["InferenceStarted"]])

    def test_model_error_is_retried_and_after_the_last_attempt_fails_the_job(self):
        with mock.patch.object(worker, "completed_answer", side_effect=RuntimeError("model crashed")):
            method, props, raw = delivery(self.request, attempt=1)
            self.w.on_message(self.ch, method, props, raw)
            self.assertEqual(self.ch.nacked, [(7, False)])  # → retry queue
            self.assertEqual(self.types(), ["InferenceStarted"])
            self.ch.published.clear()
            method, props, raw = delivery(self.request, attempt=worker.MAX_ATTEMPTS)
            self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceStarted", "InferenceFailed", "InferenceRequested"])
        self.assertEqual(self.ch.published[2][3].headers["x-exo-dead-letter-kind"], "exhausted")
        self.assertEqual(self.ch.acked, [7])

    def test_nan_from_the_model_is_a_model_error_not_a_message(self):
        nan = lambda *a, **k: ("InferenceCompleted", {"jobId": self.request["jobId"], "oodScore": float("nan")}, "x")  # noqa: E731
        with mock.patch.object(worker, "completed_answer", side_effect=nan):
            method, props, raw = delivery(self.request)
            self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceStarted"])
        self.assertEqual(self.ch.nacked, [(7, False)])

    def test_unexpected_error_dead_letters_the_message_and_the_worker_goes_on(self):
        with mock.patch.object(worker, "started_answer", side_effect=KeyError("bug")):
            method, props, raw = delivery(self.request)
            self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceFailed", "InferenceRequested"])  # the job is told, then the message is parked
        self.assertEqual(self.ch.published[1][0], "exo.dead")
        self.assertEqual(self.ch.acked, [7])

    def test_wrong_value_types_do_not_crash_the_worker(self):
        method, props, raw = delivery(dict(self.request, spectrum=[{"wavelength_um": "1", "depth": True, "depth_err": None}]))
        self.w.on_message(self.ch, method, props, raw)
        self.assertEqual(self.types(), ["InferenceFailed", "InferenceRequested"])
        self.assertEqual(self.ch.acked, [7])


@unittest.skipIf(worker is None, "worker dependencies not installed")
class Lifecycle(unittest.TestCase):
    def test_the_worker_uses_the_run_it_was_given(self):
        ch = FakeChannel()
        calls = []
        w = worker.Worker("amqp://unused", run=lambda body: calls.append(body) or {
            "parameters": [{"code": "temperature", "median": 1.0, "ci68": [0.5, 1.5], "ci95": [0.0, 2.0]}],
            "oodScore": 0.1, "oodThreshold": 3.0, "softwareVersion": "test-1"})
        w.ch = ch
        request = {"jobId": str(uuid.uuid4()), "modelVersionId": str(uuid.uuid4()), "parameters": ["temperature"], "spectrum": SPECTRUM}
        method, props, raw = delivery(request)
        w.on_message(ch, method, props, raw)
        self.assertEqual(len(calls), 1)
        self.assertEqual(ch.published[1][2]["softwareVersion"], "test-1")

    def test_a_malformed_url_is_logged_and_retried_not_fatal(self):
        w = worker.Worker("not-a-url://")
        with self.assertLogs("exo", level="ERROR") as logs:
            w.start()
            time.sleep(0.3)
        self.assertTrue(w._thread.is_alive(), "the consumer thread keeps trying")
        self.assertIn("message consumer failed", "\n".join(logs.output))
        w.stop(timeout=5)
        self.assertFalse(w._thread.is_alive())

    def test_start_and_stop_without_a_broker(self):
        w = worker.Worker("amqp://guest:guest@127.0.0.1:1/")  # nothing listens on port 1
        w.start()
        time.sleep(0.3)
        self.assertFalse(w.connected)
        w.stop(timeout=5)
        self.assertFalse(w._thread.is_alive())


if __name__ == "__main__":
    unittest.main()
