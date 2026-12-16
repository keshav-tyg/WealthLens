#!/usr/bin/env bash
set -euo pipefail

AI_INTERNAL_PORT="${AI_INTERNAL_PORT:-8000}"
export AI_SERVICE_URL="${AI_SERVICE_URL:-http://127.0.0.1:${AI_INTERNAL_PORT}}"
# The advisor calls back into the backend for personal data. Both run in this
# instance, so use the local port Render assigned rather than the public URL.
export BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:${PORT:-4000}}"

python -m uvicorn main:app \
  --app-dir ai-service \
  --host 127.0.0.1 \
  --port "${AI_INTERNAL_PORT}" &

AI_PID=$!

cleanup() {
  kill "${AI_PID}" 2>/dev/null || true
}

trap cleanup EXIT

npm run start --workspace backend
