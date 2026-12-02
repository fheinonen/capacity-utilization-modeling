# =============================================================================
# Single-Service Production Dockerfile for Railway (Frontend + Python 3.14 API)
# =============================================================================

# Stage 1: Build React + TypeScript + Vite SPA
FROM node:22-alpine AS frontend-build
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
ENV VITE_API_BASE=""
RUN npm run build

# Stage 2: Python 3.14 FastAPI + SciPy HiGHS + Static SPA Server
FROM python:3.14-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    CAPMODEL_STATIC_DIR=/app/static

WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

COPY backend/pyproject.toml backend/uv.lock backend/.python-version ./
RUN uv sync --frozen --no-dev --python 3.14

COPY backend/app ./app
COPY --from=frontend-build /frontend/dist /app/static

RUN mkdir -p /app/data

EXPOSE 8000

# Honor Railway's injected $PORT dynamically (defaults to 8000)
CMD ["sh", "-c", "exec /app/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
