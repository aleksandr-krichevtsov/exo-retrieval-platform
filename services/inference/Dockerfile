# syntax=docker/dockerfile:1
# Inference service: FastAPI + uvicorn (HTTP: health, metrics, /model, /infer) and the RabbitMQ worker in one process.
# The model backend is chosen with MODEL_BACKEND / MODEL_PATH (model_backend.py); until the surrogate is trained it is
# the STUB, whose answers carry softwareVersion "stub-0.1.0".
# Build: docker compose build inference   (or: bash scripts/build-images.sh)
ARG PYTHON_IMAGE=python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

# --- build stage: installs the dependencies into a virtual environment; pip, its cache and build tools stay here ---
# hadolint ignore=DL3006
FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /build
COPY requirements.txt .
# BuildKit cache mount keeps the pip cache out of image layers (hadolint 2.12 predates cache-mount suppression for DL3042).
# hadolint ignore=DL3042
RUN --mount=type=cache,target=/root/.cache/pip python -m venv /opt/venv && /opt/venv/bin/pip install -r requirements.txt

# --- final stage: the interpreter, the virtual environment and the application files ---------------------------------
# hadolint ignore=DL3006
FROM ${PYTHON_IMAGE}
ARG EXO_VERSION=0.0.0-unversioned
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=8000 MODEL_BACKEND=stub
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY artifact_store.py model_backend.py surrogate_backend.py service.py api.py observability.py messages.py worker.py secret_env.py main.py ./
COPY models ./models
USER 65534:65534
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 --start-period=10s CMD ["python", "-c", "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=2)"]
LABEL org.opencontainers.image.title="exo-inference" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
CMD ["python", "main.py"]
