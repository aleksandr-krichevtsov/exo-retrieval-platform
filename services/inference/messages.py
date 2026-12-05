"""Messages of the inference worker: the checks and the answers, without RabbitMQ (standard library only).

Used by worker.py, by the unit tests (test_messages.py) and by the contract test of the Node services
(services/retrieval/src/messages.test.ts runs `python3 messages.py --examples` and checks the output against the
JSON Schemas in services/common/contracts).
"""
import json
import math
import re
import sys
import uuid
from datetime import datetime, timezone

from model_backend import StubBackend, run_backend

_STUB = StubBackend()


def stub_run(body):
    """The placeholder model, for the examples of the contract test and the unit tests. The worker passes the run of
    the backend that is actually loaded (service.InferenceService.infer)."""
    return run_backend(_STUB, body)

QUEUE = "inference.requests"
ANSWER_NAMESPACE = uuid.UUID("6f1b8f3e-2f1d-4c55-9d0a-6a1c2e7b9a10")  # fixed: answer IDs are reproducible
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")  # ajv-formats "uuid"
CODE_RE = re.compile(r"^[a-z0-9_]{1,40}$")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def attempt_of(headers):
    """1 + how often the message came back from inference.requests.retry (RabbitMQ x-death header)."""
    for death in (headers or {}).get("x-death", []) or []:
        if death.get("queue") == QUEUE and death.get("reason") == "rejected":
            return 1 + int(death.get("count", 0))
    return 1


def _is_number(value):
    """A JSON number: int or float, not bool, finite (json.loads accepts NaN and Infinity, JSON Schema does not)."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:  # an integer too large for a float, e.g. 10**400
        return False


def validate_request(body):
    """Checks every rule of the InferenceRequested contract (services/common/contracts/InferenceRequested.schema.json)
    without third-party code; test_messages.py keeps the two in step. Returns a reason, or None when the body is valid."""
    if not isinstance(body, dict):
        return "body is not an object"
    extra = set(body) - {"jobId", "modelVersionId", "parameters", "spectrum"}
    if extra:
        return f"unknown fields {sorted(extra)}"
    for key in ("jobId", "modelVersionId"):
        if not _is_uuid(body.get(key)):
            return f"{key} is not a UUID"
    params = body.get("parameters")
    if not isinstance(params, list) or not 1 <= len(params) <= 50 or \
            not all(isinstance(p, str) and CODE_RE.fullmatch(p) for p in params):
        return "parameters must be a list of 1 to 50 codes"
    spectrum = body.get("spectrum")
    if not isinstance(spectrum, list) or not 1 <= len(spectrum) <= 10000:
        return "spectrum must be a list of 1 to 10000 points"
    for p in spectrum:
        if not isinstance(p, dict) or set(p) != {"wavelength_um", "depth", "depth_err"}:
            return "every spectrum point needs wavelength_um, depth and depth_err"
        if not all(_is_number(p[k]) for k in p):
            return "a spectrum value is not a finite number"
        if not (p["wavelength_um"] > 0 and 0 <= p["depth"] <= 1 and p["depth_err"] > 0):
            return "a spectrum point is out of range"
    return None


def _answer_id(message_id, kind):
    """Answer IDs derive from the command ID, so a repeated command gives the same answers. A command without an ID
    (invalid anyway) gets a random answer ID, so two such commands are never taken for one."""
    return str(uuid.uuid5(ANSWER_NAMESPACE, f"{message_id}:{kind}")) if message_id else str(uuid.uuid4())


def started_answer(body, message_id, started_at):
    """InferenceStarted for one valid command: (message type, body, message ID)."""
    return ("InferenceStarted", {"jobId": body["jobId"], "startedAt": started_at}, _answer_id(message_id, "started"))


def completed_answer(body, message_id, started_at, run=stub_run):
    """Runs the model and returns InferenceCompleted: (message type, body, message ID)."""
    result = run({"parameters": body["parameters"], "spectrum": body["spectrum"]})
    return ("InferenceCompleted", {"jobId": body["jobId"], "startedAt": started_at, "finishedAt": now_iso(), **result},
            _answer_id(message_id, "completed"))


def answers_for(body, message_id, started_at, run=stub_run):
    """Both events that answer one valid command, in order. Pure: used by the tests and the contract test
    (services/retrieval/src/messages.test.ts)."""
    return [started_answer(body, message_id, started_at), completed_answer(body, message_id, started_at, run)]


def failed_answer(job_id, reason, message_id):
    return ("InferenceFailed", {"jobId": job_id, "reason": reason[:500], "finishedAt": now_iso()}, _answer_id(message_id, "failed"))


def encode(body):
    """JSON for a message body; NaN or Infinity (not JSON) raise instead of reaching a consumer."""
    return json.dumps(body, allow_nan=False).encode()


def _is_uuid(value):
    return isinstance(value, str) and bool(UUID_RE.fullmatch(value))  # fullmatch: "$" would accept a trailing newline


if __name__ == "__main__" and "--examples" in sys.argv:
    # Example answers for the contract test: a normal spectrum and an unusual (noisy) one, and a failure.
    spectrum = [{"wavelength_um": w, "depth": 0.0145, "depth_err": e} for w, e in ((1.0, 4e-5), (1.9, 4e-5), (2.8, 4e-5))]
    request = {"jobId": "00000000-0000-4000-8000-000000000901", "modelVersionId": "00000000-0000-4000-8000-000000000211",
               "parameters": ["temperature", "log_h2o", "log_co2"], "spectrum": spectrum}
    noisy = dict(request, spectrum=[dict(p, depth_err=1e-3) for p in spectrum])
    out = []
    for body in (request, noisy):
        assert validate_request(body) is None
        out += [{"type": t, "body": b, "messageId": m} for t, b, m in answers_for(body, str(uuid.uuid4()), now_iso())]
    t, b, m = failed_answer(request["jobId"], "The retrieval request is invalid: spectrum must be a list of 1 to 10000 points.", str(uuid.uuid4()))
    out.append({"type": t, "body": b, "messageId": m})
    print(json.dumps(out))
