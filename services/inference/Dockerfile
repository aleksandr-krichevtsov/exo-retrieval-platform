# Inference service: FastAPI + uvicorn (HTTP: health, metrics, /model, /infer) and the RabbitMQ worker in one process.
# The model backend is chosen with MODEL_BACKEND / MODEL_PATH (model_backend.py); until the surrogate is trained it is
# the STUB, whose answers carry softwareVersion "stub-0.1.0".
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY model_backend.py service.py api.py observability.py messages.py worker.py main.py ./
USER nobody
ENV PORT=8000 PYTHONUNBUFFERED=1 MODEL_BACKEND=stub
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=2)"
CMD ["python", "main.py"]
