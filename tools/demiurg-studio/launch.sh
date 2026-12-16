#!/usr/bin/env bash
# Launches Demiurg ASCII Studio on Ubuntu / Linux (http://127.0.0.1:5178).

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -d node_modules ]]; then
  echo "[Demiurg Studio] Installing dependencies..."
  npm ci
fi

if [[ ! -f dist/index.html ]]; then
  echo "[Demiurg Studio] Building production bundle..."
  npm run build
fi

PORT="${1:-5178}"
URL="http://127.0.0.1:$PORT"
echo "[Demiurg Studio] Serving $URL (Ctrl+C to stop)"
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 0.6 && xdg-open "$URL" >/dev/null 2>&1) &
fi
exec node serve.mjs "$PORT"
