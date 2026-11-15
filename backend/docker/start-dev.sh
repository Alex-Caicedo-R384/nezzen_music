#!/bin/sh
# Arranque de desarrollo: migraciones Alembic y Uvicorn con recarga automática.
# Uvicorn escucha en 0.0.0.0 DENTRO del contenedor; la exposición se limita a
# 127.0.0.1 en compose.yaml (ports: "127.0.0.1:8765:8765").
set -eu
python -m app.db.migrate
exec uvicorn app.main:app_factory --factory \
  --host 0.0.0.0 --port 8765 \
  --reload --reload-dir /app/app --reload-dir /app/alembic \
  --log-level info
