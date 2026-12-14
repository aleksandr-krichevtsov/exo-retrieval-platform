"""Entry point of the inference service: FastAPI app on uvicorn + the RabbitMQ worker in a background thread.

Configuration (environment variables, nothing hard-coded):
    PORT            HTTP port (8000)
    AMQP_URL        RabbitMQ connection, e.g. amqp://user:password@rabbitmq:5672 (a password may be ${NAME} with
                    NAME_FILE=/run/secrets/..., see secret_env.py)
    MODEL_BACKEND   which model to load (model_backend.available_backends(); default "stub")
    MODEL_PATH      weights/artefacts of the model, for backends that need them
    MODEL_URL       optional: https URL of the bundle in Azure Blob Storage (artifact_store.py); needs MODEL_SHA256
    OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_SERVICE_NAME, LOKI_URL, LOG_LEVEL   observability (observability.py)

Startup order: the model loads, then the worker connects and consumes, and only then does uvicorn accept
connections (until then the port refuses them and the Compose healthcheck fails). /health/ready is 200 once the
worker is connected to RabbitMQ. On SIGTERM uvicorn stops taking requests, the worker finishes the message in hand and
closes its connection.
"""
import os

import uvicorn

from api import create_app
from artifact_store import resolve_model_path
from model_backend import create_backend
from observability import log, setup_logging, setup_tracing
from secret_env import load_secret_env
from service import InferenceService
from worker import Worker


def build_app():
    load_secret_env()  # NAME_FILE secrets become NAME (docker secrets); before anything reads its configuration
    setup_logging()
    setup_tracing()
    # With MODEL_URL (+ MODEL_SHA256) the bundle is fetched from object storage and verified first; otherwise MODEL_PATH.
    model_path = resolve_model_path(log=log)
    backend = create_backend(os.environ.get("MODEL_BACKEND", "stub"), model_path)
    service = InferenceService(backend)
    worker = Worker(os.environ["AMQP_URL"], service.infer)
    return create_app(service, broker_connected=lambda: worker.connected, on_startup=worker.start, on_shutdown=worker.stop)


def main():
    port = int(os.environ.get("PORT", "8000"))
    app = build_app()
    log("info", f"inference service listening on port {port}")
    # log_config=None: uvicorn's own messages go through the JSON root logger; no access log (the middleware measures).
    uvicorn.run(app, host="0.0.0.0", port=port, log_config=None, access_log=False, timeout_graceful_shutdown=15)


if __name__ == "__main__":
    main()
