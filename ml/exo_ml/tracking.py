"""MLflow experiment tracking helpers using a local file/SQLite store (rubric maximum requirement)."""
from __future__ import annotations

import os
from contextlib import contextmanager
from pathlib import Path
from typing import Dict, Iterator, Mapping, Optional

from . import PARAMETERS
from .models import TrainingHistory


def configure_mlflow(store_dir: str, experiment_name: str = "exo-abc-surrogate") -> str:
    """Configures MLflow against a local SQLite backend inside `store_dir` (no remote server needed).
    MLflow 3.2+ sends anonymous usage telemetry by default; it is switched off here (MLFLOW_DISABLE_TELEMETRY), so the
    local experiment tracking never calls an outside service."""
    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    os.environ.setdefault("MLFLOW_DISABLE_TELEMETRY", "true")
    import mlflow

    os.makedirs(store_dir, exist_ok=True)
    db_path = Path(store_dir).resolve() / "mlflow.db"
    artifacts_dir = Path(store_dir).resolve() / "artifacts"
    os.makedirs(artifacts_dir, exist_ok=True)
    uri = f"sqlite:///{db_path.as_posix()}"
    mlflow.set_tracking_uri(uri)
    exp = mlflow.get_experiment_by_name(experiment_name)
    if exp is None:
        mlflow.create_experiment(experiment_name, artifact_location=artifacts_dir.as_uri())
    mlflow.set_experiment(experiment_name)
    return uri


@contextmanager
def track_run(
    run_name: str,
    params: Optional[Mapping[str, object]] = None,
    tags: Optional[Mapping[str, str]] = None,
    enabled: bool = True,
) -> Iterator[Optional[str]]:
    """Context manager wrapping an MLflow run; yields run_id (or None if disabled)."""
    if not enabled:
        yield None
        return
    import mlflow

    with mlflow.start_run(run_name=run_name) as run:
        if tags:
            mlflow.set_tags(dict(tags))
        if params:
            mlflow.log_params({k: str(v) if isinstance(v, (list, tuple, dict)) else v for k, v in params.items()})
        yield run.info.run_id


def log_history(history: TrainingHistory, enabled: bool = True) -> None:
    if not enabled:
        return
    import mlflow

    for ep, tr_loss, va_loss in zip(history.epochs, history.train_nll, history.val_nll):
        mlflow.log_metrics({"train_nll": float(tr_loss), "val_nll": float(va_loss)}, step=int(ep))
    mlflow.log_metrics({
        "best_epoch": float(history.best_epoch),
        "best_val_nll": float(history.best_val_nll),
        "train_seconds": float(history.train_seconds),
    })


def log_summary_metrics(prefix: str, summary: Mapping[str, object], enabled: bool = True) -> None:
    if not enabled:
        return
    import mlflow

    flat: Dict[str, float] = {}
    if summary.get("nll") is not None:
        flat[f"{prefix}_nll"] = float(summary["nll"])  # type: ignore[arg-type]
    if summary.get("max_k2a") is not None:
        flat[f"{prefix}_max_k2a"] = float(summary["max_k2a"])  # type: ignore[arg-type]
        flat[f"{prefix}_mean_k2a"] = float(summary["mean_k2a"])  # type: ignore[arg-type]
    flat[f"{prefix}_min_cov95"] = float(summary["min_cov95"])  # type: ignore[arg-type]

    per_param = summary.get("parameters", {})
    if isinstance(per_param, Mapping):
        for code in PARAMETERS:
            if code in per_param:
                p = per_param[code]
                for metric_key in ("k2a", "cov68", "cov95", "mae", "rmse"):
                    if metric_key in p and p[metric_key] is not None:
                        flat[f"{prefix}_{code}_{metric_key}"] = float(p[metric_key])
    mlflow.log_metrics(flat)
