# Inference STUB: Python standard library only, no dependencies.
FROM python:3.12-slim
WORKDIR /app
COPY server.py .
USER nobody
ENV PORT=8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=2)"
CMD ["python", "server.py"]
