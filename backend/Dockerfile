FROM python:3.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY backend/requirements.txt backend/requirements-docker.txt ./backend/
RUN python -m pip install --no-cache-dir -r backend/requirements-docker.txt \
    && useradd --uid 10001 --no-create-home tumble

COPY backend/*.py ./backend/
COPY db/migrate_*.sql ./db/

USER tumble
EXPOSE 5000
CMD ["gunicorn", "--bind=0.0.0.0:5000", "--workers=2", "backend.app:app"]
