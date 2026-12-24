FROM python:3.13-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SALESAGENT_CATALOGUE_PATH=/app/catalogue/decor_catalogue.json \
    SALESAGENT_BUSINESS_PROFILE_PATH=/app/catalogue/business_profile.json \
    SALESAGENT_TEMPLATES_PATH=/app/catalogue/templates.json

WORKDIR /app

RUN groupadd --system appuser && useradd --system --gid appuser --create-home appuser

COPY pyproject.toml ./
COPY src ./src
COPY catalogue ./catalogue

RUN pip install --upgrade pip && pip install ".[azure]" \
    && mkdir -p /app/data && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"

CMD ["uvicorn", "salesagent.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
