# Inference worker: consumes InferenceRequested from RabbitMQ and runs the model (still the STUB of server.py).
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py messages.py worker.py ./
USER nobody
ENV PORT=8000 PYTHONUNBUFFERED=1
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=2)"
CMD ["python", "worker.py"]
