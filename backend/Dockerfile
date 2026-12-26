FROM python:3.13-slim-trixie AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client mariadb-client \
    && pg_dump --version | grep -E ' 1[789]\.' \
    && rm -rf /var/lib/apt/lists/*

RUN addgroup --system app && adduser --system --ingroup app app

COPY pyproject.toml ./
COPY ai ./ai
COPY core ./core
COPY db ./db
COPY models ./models
COPY schemas ./schemas
COPY services ./services
COPY api ./api
COPY main.py bootstrap.py network_worker.py ./
RUN pip install --upgrade pip && pip install .

COPY alembic.ini ./
COPY alembic ./alembic

RUN mkdir -p /var/lib/monitora/archive-staging /var/lib/monitora/nas-mount /var/lib/monitora/runtime \
    && chown -R app:app /app /var/lib/monitora
USER app

EXPOSE 8000

CMD ["sh", "-c", "alembic upgrade head && python -m bootstrap && fastapi run main.py --host 0.0.0.0 --port 8000 --proxy-headers"]
