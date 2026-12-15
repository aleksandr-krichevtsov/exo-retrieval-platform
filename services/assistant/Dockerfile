# syntax=docker/dockerfile:1
# AI assistant service: FastAPI + uvicorn. Answers questions about retrieval methods and the platform from a knowledge base (RAG),
# reads the signed-in user's own jobs and results through the gateway, and calls Gemini. Without GEMINI_API_KEY it still starts and
# answers with passages only (degraded mode, labelled in every answer).
# Build: docker compose build assistant   (or: bash scripts/build-images.sh)
ARG PYTHON_IMAGE=python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

# --- build stage: installs the dependencies into a virtual environment; pip, its cache and build tools stay here ---
# hadolint ignore=DL3006
FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /build
COPY requirements.txt .
# hadolint ignore=DL3042
RUN --mount=type=cache,target=/root/.cache/pip python -m venv /opt/venv && /opt/venv/bin/pip install -r requirements.txt

# --- final stage: the interpreter, the virtual environment, the application files and the knowledge snapshot ---------
# hadolint ignore=DL3006
FROM ${PYTHON_IMAGE}
ARG EXO_VERSION=0.0.0-unversioned
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=8000 DATA_DIR=/data CORPUS_PATH=/app/corpus/knowledge.jsonl,/app/corpus/papers.jsonl
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY config.py preprocess.py prompts.py llm.py retrieval.py tools.py sessions.py limits.py metrics.py orchestrator.py api.py observability.py secret_env.py main.py ./
COPY corpus/ ./corpus/
RUN mkdir /data && chown 65534:65534 /data
USER 65534:65534
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 --start-period=30s CMD ["python", "-c", "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=2)"]
LABEL org.opencontainers.image.title="exo-assistant" \
      org.opencontainers.image.version="${EXO_VERSION}" \
      org.opencontainers.image.source="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" \
      org.opencontainers.image.licenses="MIT"
CMD ["python", "main.py"]
