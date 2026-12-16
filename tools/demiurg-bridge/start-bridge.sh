#!/usr/bin/env bash
# Launches Demiurg Bridge on Ubuntu / Linux (auto-detects serial port by default).

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VENV_PY="${XDG_DATA_HOME:-$HOME/.local/share}/demiurg/esp32-tools/venv/bin/python"

if [[ -x "$VENV_PY" ]]; then
  PY_BIN="$VENV_PY"
else
  PY_BIN="python3"
fi

exec "$PY_BIN" "$SCRIPT_DIR/bridge.py" --port auto --baud 921600 "$@"
