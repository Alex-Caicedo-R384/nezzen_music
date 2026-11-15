#!/bin/sh
# node_modules vive en un volumen: se reinstala solo si package-lock.json cambió.
set -eu
cd /app
if ! sha256sum -c node_modules/.lock-hash >/dev/null 2>&1; then
  echo "[nezzen] package-lock.json cambió: npm ci"
  npm ci --no-audit --no-fund
  sha256sum package-lock.json > node_modules/.lock-hash
fi
exec npx vite --host 0.0.0.0 --port 5173 --strictPort
