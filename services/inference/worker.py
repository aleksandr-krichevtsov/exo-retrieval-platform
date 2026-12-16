"""Inference worker: takes InferenceRequested commands from RabbitMQ and answers with events.

    inference.requests  --InferenceRequested-->  worker  --InferenceStarted / InferenceCompleted / InferenceFailed-->  exo.events

The model is whatever backend main.py loaded (model_backend.py: MODEL_BACKEND=surrogate for the trained surrogate,
or the STUB with placeholders marked softwareVersion "stub-0.1.0" for the 8-bin test data); the messaging around it is final. Contract: docs/architecture/asyncapi.yaml and
services/common/contracts/*.schema.json.

Delivery rules (the same as the Node services, services/common/src/messaging.ts):
  * one message at a time (prefetch 1): the model runs on one CPU core (BA K1);
  * acknowledged only after its events are confirmed by the broker, so a crash means redelivery, not loss;
  * InferenceStarted is published before the model runs, InferenceCompleted after it;
  * a model error: the message is rejected, waits RETRY_DELAY in inference.requests.retry and comes back;
    after MAX_ATTEMPTS it goes to inference.requests.dlq and InferenceFailed ends the job;
  * an invalid command (breaks the schema, checked rule by rule in messages.validate_request): InferenceFailed at once
    when the command names a job, and the message goes to the dead-letter queue;
  * any other unexpected error while handling one message sends InferenceFailed (when the command names a job) and
    dead-letters that message, so one bad message cannot stop the worker (crash loop), block the queue or leave its
    job waiting;
  * repeated deliveries are harmless: the answer is deterministic, and the IDs of the answer messages are derived
    from the ID of the command, so the retrieval service recognises a repeated answer (inbox).

The worker runs in a background thread of the FastAPI service (main.py); its connection state feeds /health/ready.
"""
import json
import threading
import time

import pika
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind, Status, StatusCode
from prometheus_client import Counter

from messages import QUEUE, _is_uuid, attempt_of, completed_answer, encode, failed_answer, now_iso, started_answer, stub_run, validate_request
from observability import correlation_id, log

COMMANDS, EVENTS, RETRY, DEAD = "exo.commands", "exo.events", "exo.retry", "exo.dead"
# Every work queue of the platform with its bindings (QUEUES in services/common/src/messaging.ts). The worker declares
# all of them, like every Node service, so its events are routed even if it starts before the others.
QUEUES = {
    "inference.requests": (COMMANDS, ["inference.request"]),
    "retrieval.inference-events": (EVENTS, ["inference.started", "inference.completed", "inference.failed"]),
    "registry.result-events": (EVENTS, ["retrieval.result.produced"]),
    "retrieval.registry-events": (EVENTS, ["registry.result.stored", "registry.result.rejected"]),
    "analytics.pipeline-events": (
        EVENTS,
        [
            "retrieval.job.queued",
            "inference.started",
            "inference.completed",
            "inference.failed",
            "retrieval.result.produced",
            "registry.result.stored",
            "registry.result.rejected",
            "ml.training.epoch",
        ],
    ),
}
RETRY_DELAY_MS = 5000
MAX_ATTEMPTS = 5  # the same as MAX_ATTEMPTS in services/common/src/messaging.ts
ROUTING = {"InferenceStarted": "inference.started", "InferenceCompleted": "inference.completed", "InferenceFailed": "inference.failed"}

RUNS = Counter("exo_inference_runs_total", "Inference runs by outcome (completed, failed, retried)", ["outcome"])

tracer = trace.get_tracer("exo-inference")


def declare_topology(ch):
    """Same exchanges and queue arguments as declareTopology() in services/common/src/messaging.ts."""
    ch.exchange_declare(COMMANDS, "direct", durable=True)
    ch.exchange_declare(EVENTS, "topic", durable=True)
    ch.exchange_declare(RETRY, "direct", durable=True)
    ch.exchange_declare(DEAD, "direct", durable=True)
    for name, (exchange, keys) in QUEUES.items():
        ch.queue_declare(name, durable=True, arguments={"x-dead-letter-exchange": RETRY, "x-dead-letter-routing-key": name})
        for key in keys:
            ch.queue_bind(name, exchange, key)
        ch.queue_declare(name + ".retry", durable=True,
                         arguments={"x-message-ttl": RETRY_DELAY_MS, "x-dead-letter-exchange": "", "x-dead-letter-routing-key": name})
        ch.queue_bind(name + ".retry", RETRY, name)
        ch.queue_declare(name + ".dlq", durable=True)
        ch.queue_bind(name + ".dlq", DEAD, name)


class Worker:
    def __init__(self, url, run=stub_run):
        """run: body → answer, normally InferenceService.infer of the loaded backend."""
        self.url = url
        self.run = run
        self.ch = None
        self.conn = None
        self.connected = False
        self._stopping = threading.Event()
        self._thread = None

    def publish(self, message_type, body, message_id, headers):
        """Publishes one event and waits for the broker's confirmation (confirm mode raises if it is refused)."""
        self.ch.basic_publish(EVENTS, ROUTING[message_type], encode(body), pika.BasicProperties(
            message_id=message_id, type=message_type, content_type="application/json", delivery_mode=2,
            timestamp=int(time.time()), app_id="inference", headers=headers))

    def dead_letter(self, method, props, raw, reason, kind):
        headers = dict(props.headers or {})
        headers.update({"x-exo-dead-letter-reason": reason[:500], "x-exo-dead-letter-kind": kind})
        self.ch.basic_publish(DEAD, QUEUE, raw, pika.BasicProperties(
            message_id=props.message_id, type=props.type, content_type=props.content_type, delivery_mode=2,
            timestamp=props.timestamp, app_id=props.app_id, headers=headers))
        log("error", "message dead-lettered", queue=QUEUE, messageId=props.message_id, kind=kind, reason=reason)

    def on_message(self, ch, method, props, raw):
        headers = dict(props.headers or {})
        carrier = {k: v for k, v in headers.items() if isinstance(v, str)}
        cid = carrier.get("x-correlation-id") or props.message_id
        token = correlation_id.set(cid)
        try:
            self._process(ch, method, props, raw, carrier, headers, cid)
        finally:
            correlation_id.reset(token)

    def _process(self, ch, method, props, raw, carrier, headers, cid):
        attempt = attempt_of(headers)
        parent = propagate.extract(carrier)
        with tracer.start_as_current_span(f"{QUEUE} process InferenceRequested", context=parent, kind=SpanKind.CONSUMER, attributes={
            "messaging.system": "rabbitmq", "messaging.destination.name": QUEUE, "messaging.message.id": props.message_id or "",
            "exo.message.attempt": attempt,
        }) as span:
            out_headers = {"x-correlation-id": cid or ""}
            propagate.inject(out_headers)
            try:
                self.handle(ch, method, props, raw, span, cid, attempt, out_headers)
            except (pika.exceptions.AMQPError, ConnectionError):
                raise  # connection problem: the message is redelivered after the reconnect
            except Exception as e:  # noqa: BLE001 — a bug or a value the checks missed: park the message, keep the worker
                span.record_exception(e)
                span.set_status(Status(StatusCode.ERROR, str(e)))
                self.report_failure(props, raw, out_headers)
                self.dead_letter(method, props, raw, f"unexpected error: {e}", "invalid")
                ch.basic_ack(method.delivery_tag)
                RUNS.labels("failed").inc()

    def report_failure(self, props, raw, out_headers):
        """After an unexpected error: InferenceFailed for the job the command names, so the job does not stay queued."""
        try:
            body = json.loads(raw)
            if isinstance(body, dict) and _is_uuid(body.get("jobId")):
                self.publish(*failed_answer(body["jobId"], "The model service could not handle this request. Try again later.",
                                            props.message_id), out_headers)
        except (pika.exceptions.AMQPError, ConnectionError):
            raise
        except Exception:  # noqa: BLE001 — nothing more can be reported; the message still goes to the dead-letter queue
            pass

    def handle(self, ch, method, props, raw, span, cid, attempt, out_headers):
        try:
            body = json.loads(raw)
        except ValueError:
            body = None
        problem = "message has no messageId" if not props.message_id else \
            f"unexpected message type {props.type!r}" if props.type != "InferenceRequested" else \
            validate_request(body)
        if problem:
            span.set_status(Status(StatusCode.ERROR, problem))
            if isinstance(body, dict) and _is_uuid(body.get("jobId")):
                self.publish(*failed_answer(body["jobId"], f"The retrieval request is invalid: {problem}.", props.message_id), out_headers)
            self.dead_letter(method, props, raw, problem, "invalid")
            ch.basic_ack(method.delivery_tag)
            RUNS.labels("failed").inc()
            return
        started_at = now_iso()
        self.publish(*started_answer(body, props.message_id, started_at), out_headers)
        try:
            started = time.perf_counter()
            answer = completed_answer(body, props.message_id, started_at, self.run)
            encode(answer[1])  # NaN or Infinity from the model is a model error, not a message
        except Exception as e:  # noqa: BLE001 — any model error is retried, then reported
            span.record_exception(e)
            span.set_status(Status(StatusCode.ERROR, str(e)))
            if attempt >= MAX_ATTEMPTS:
                self.publish(*failed_answer(body["jobId"], "The model could not process this spectrum. Try again later.", props.message_id), out_headers)
                self.dead_letter(method, props, raw, str(e), "exhausted")
                ch.basic_ack(method.delivery_tag)
                RUNS.labels("failed").inc()
            else:
                log("warn", "inference failed, will retry", correlationId=cid, attempt=attempt, reason=str(e))
                ch.basic_nack(method.delivery_tag, requeue=False)
                RUNS.labels("retried").inc()
            return
        self.publish(*answer, out_headers)
        ch.basic_ack(method.delivery_tag)
        RUNS.labels("completed").inc()
        log("info", "inference completed", correlationId=cid, jobId=body["jobId"], attempt=attempt,
            ms=round((time.perf_counter() - started) * 1000, 1))

    def run_forever(self):
        delay = 0.5
        while not self._stopping.is_set():
            try:
                self.close()  # never keep a half-open old connection
                params = pika.URLParameters(self.url)
                params.heartbeat = 30
                params.client_properties = {"connection_name": "inference"}
                self.conn = pika.BlockingConnection(params)
                self.ch = self.conn.channel()
                declare_topology(self.ch)
                self.ch.confirm_delivery()
                self.ch.basic_qos(prefetch_count=1)
                self.ch.basic_consume(QUEUE, self.on_message)
                if self._stopping.is_set():  # stop() came while connecting: do not start consuming
                    break
                self.connected = True
                delay = 0.5
                log("info", "connected to the message broker")
                self.ch.start_consuming()
            except (pika.exceptions.AMQPError, ConnectionError, OSError) as e:
                self.connected = False
                if self._stopping.is_set():
                    break
                log("warn", "message broker not reachable, retrying", reason=str(e) or type(e).__name__, retryInMs=int(delay * 1000))
                self._stopping.wait(delay)
                delay = min(delay * 2, 30)
            except Exception as e:  # noqa: BLE001 — e.g. a malformed AMQP_URL: say so and keep trying, never die silently
                self.connected = False
                log("error", "message consumer failed, retrying", reason=str(e) or type(e).__name__, retryInMs=int(delay * 1000))
                self._stopping.wait(delay)
                delay = min(delay * 2, 30)
        self.connected = False
        self.close()

    def start(self):
        """Consumes in a background thread (the HTTP server of main.py owns the main thread)."""
        self._thread = threading.Thread(target=self.run_forever, name="rabbitmq-consumer", daemon=True)
        self._thread.start()

    def stop(self, timeout=10):
        """Stops after the message in hand (it is acknowledged or redelivered), then closes the connection."""
        self._stopping.set()
        conn, ch = self.conn, self.ch
        if conn is not None and ch is not None and conn.is_open:
            try:
                conn.add_callback_threadsafe(ch.stop_consuming)
            except Exception:  # noqa: BLE001 — connection already gone; the loop ends on its own
                pass
        if self._thread is not None:
            self._thread.join(timeout)
        log("info", "worker stopped")

    def close(self):
        conn, self.conn, self.ch = self.conn, None, None
        if conn is not None and conn.is_open:
            try:
                conn.close()
            except Exception:  # noqa: BLE001 — already broken; nothing more to release
                pass
