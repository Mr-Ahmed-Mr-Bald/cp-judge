#!/usr/bin/env bash
set -eu

APP_DIR=/my_app/backend
SOCKET_DIR="$APP_DIR/run"

cd "$APP_DIR"
mkdir -p "$SOCKET_DIR"
chmod 710 "$SOCKET_DIR"

exec "$APP_DIR/venv/bin/gunicorn" main:app \
  --name cp_judge \
  --workers 1 \
  --worker-class uvicorn_worker.UvicornWorker \
  --timeout 30 \
  --graceful-timeout 30 \
  --bind "unix:$SOCKET_DIR/gunicorn.sock" \
  --forwarded-allow-ips "*" \
  --log-level info \
  --error-logfile -
