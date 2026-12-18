#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -x ".venv/bin/python" ]]; then
  echo "Virtual environment not found at .venv/bin/python" >&2
  exit 1
fi

export PYTHONPATH="$REPO_ROOT"

.venv/bin/python -m uvicorn sandbox.app:app --host 127.0.0.1 --port 8001 &
SANDBOX_PID=$!
.venv/bin/python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

cleanup() {
  kill "$BACKEND_PID" "$SANDBOX_PID" 2>/dev/null || true
}
trap cleanup EXIT

cd "$REPO_ROOT/frontend"
npm run dev
