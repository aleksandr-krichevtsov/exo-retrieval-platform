"""Opt-in real-time epoch telemetry publisher for neural surrogate training runs.

When ANALYTICS_INTERNAL_URL (e.g. http://127.0.0.1:3005/internal/events/training-epoch) and
INTERNAL_TOKEN are configured, passes each completed epoch's real train/validation NLL from
``_train_neural_density`` to the real-time analytics service (contract: TrainingEpochReported.schema.json).

Delivery is strictly best-effort with a short timeout so a disconnected analytics service can
never stall or abort model training. No random or simulated epochs are ever generated here.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from typing import Callable, Dict, Optional
from urllib import parse as urllib_parse
from urllib import request as urllib_request
from urllib.error import URLError


def build_epoch_payload(run_id: str, model_id: str, metrics: Dict[str, object]) -> Dict[str, object]:
    """Shapes one completed epoch dictionary into the TrainingEpochReported contract."""
    return {
        "runId": str(run_id),
        "modelId": str(model_id),
        "epoch": int(metrics["epoch"]),
        "totalEpochs": int(metrics["totalEpochs"]),
        "trainNll": float(metrics["trainNll"]),
        "valNll": float(metrics["valNll"]),
        "bestValNll": float(metrics["bestValNll"]),
        "epochDurationMs": max(0.0, float(metrics["epochDurationMs"])),
        "reportedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def make_analytics_epoch_callback(
    run_id: str,
    model_id: str,
    *,
    endpoint_url: Optional[str] = None,
    internal_token: Optional[str] = None,
    timeout_seconds: float = 1.0,
) -> Optional[Callable[[Dict[str, object]], None]]:
    """Returns a fail-open callback that posts real epoch progress, or None when unconfigured."""
    url = endpoint_url if endpoint_url is not None else os.environ.get("ANALYTICS_INTERNAL_URL", "").strip()
    token = internal_token if internal_token is not None else os.environ.get("INTERNAL_TOKEN", "").strip()
    if not url or not token:
        return None

    parsed = urllib_parse.urlparse(url)
    is_local = parsed.hostname in {"127.0.0.1", "localhost", "::1"}
    opener = (
        urllib_request.build_opener(urllib_request.ProxyHandler({}))
        if is_local
        else urllib_request.build_opener()
    )

    def _emit(metrics: Dict[str, object]) -> None:
        payload = build_epoch_payload(run_id, model_id, metrics)
        try:
            body = json.dumps(payload, allow_nan=False).encode("utf-8")
        except (TypeError, ValueError):
            # Ignore non-finite loss values (NaN/Inf) rather than emitting invalid JSON.
            return
        req = urllib_request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "x-internal-token": token,
            },
        )
        try:
            with opener.open(req, timeout=timeout_seconds):
                pass
        except (URLError, TimeoutError, OSError):
            # Best-effort telemetry: training must never fail if analytics is offline.
            return

    return _emit
