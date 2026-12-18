FROM mcr.microsoft.com/playwright/python:v1.58.0-noble

WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt \
    && python -m playwright install chromium

COPY backend backend
COPY sandbox sandbox
COPY workflows workflows

ENV PYTHONPATH=/app \
    FAULTLINE_HOST=0.0.0.0 \
    FAULTLINE_PORT=8000 \
    SANDBOX_HOST=127.0.0.1 \
    SANDBOX_PORT=8001 \
    SANDBOX_BASE_URL=http://127.0.0.1:8001 \
    PLAYWRIGHT_HEADLESS=true

EXPOSE 8000

CMD ["sh", "-c", "uvicorn sandbox.app:app --host 127.0.0.1 --port 8001 & exec uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
