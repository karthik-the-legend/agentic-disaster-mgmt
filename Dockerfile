# Single image, two services (see docker-compose.yml — the `dashboard`
# service overrides `command` to run Streamlit instead of the default
# FastAPI/uvicorn entrypoint below).

FROM python:3.11-slim

# System deps for geopandas/shapely/pyproj (GEOS/GDAL/PROJ) and healthchecks.
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libgeos-dev \
    libproj-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install from the pinned lock file (not requirements.txt) for
# reproducible builds — see requirements-lock.txt's header comment.
# Layer is cached across code-only changes.
# torch (a sentence-transformers dependency, used only for local CPU
# embeddings — see tools/incident_store.py) defaults to a CUDA-enabled
# wheel on Linux via plain PyPI, which drags in ~2GB of unused NVIDIA
# libraries as ITS OWN transitive deps. This app never uses a GPU.
# --extra-index-url lets pip prefer the CPU-only torch build while still
# resolving every other package from regular PyPI.
COPY requirements-lock.txt .
RUN pip install --no-cache-dir \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    -r requirements-lock.txt

COPY . .

# Run as a non-root user.
RUN useradd --create-home --shell /bin/bash adms \
    && mkdir -p /app/data/chroma_db \
    && chown -R adms:adms /app
USER adms

EXPOSE 8000

# Managed hosts (Render, Fly, Cloud Run, Heroku) assign a port via $PORT and
# route only to that port — a hardcoded one makes the deploy look healthy
# while every request 502s. Shell form so $PORT actually expands; falls back
# to 8000 so docker-compose and local runs are unaffected.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD curl -f "http://localhost:${PORT:-8000}/health" || exit 1

CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
