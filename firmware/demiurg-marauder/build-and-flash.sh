#!/usr/bin/env bash
# Compiles and/or flashes DEMIURG_MARAUDER on Ubuntu / Linux.
#
# Usage:
#   ./firmware/demiurg-marauder/build-and-flash.sh --compile-only
#   ./firmware/demiurg-marauder/build-and-flash.sh --port /dev/ttyUSB0
#   ./firmware/demiurg-marauder/build-and-flash.sh --flash-only --port /dev/ttyACM0

set -euo pipefail

COMPILE_ONLY=0
FLASH_ONLY=0
PORT=""
BAUD=460800
JOBS="$(nproc 2>/dev/null || echo 4)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --compile-only|-c) COMPILE_ONLY=1; shift ;;
    --flash-only|-f)   FLASH_ONLY=1; shift ;;
    --port|-p)         PORT="${2:?Missing value for --port}"; shift 2 ;;
    --baud|-b)         BAUD="${2:?Missing value for --baud}"; shift 2 ;;
    --jobs|-j)         JOBS="${2:?Missing value for --jobs}"; shift 2 ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
MARAUDER_REPO="$REPO_ROOT/add_repos/ESP32Marauder"
SKETCH_PATH="$MARAUDER_REPO/esp32_marauder"

DEMIURG_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/demiurg"
BASE_TOOLS="$DEMIURG_HOME/esp32-tools"
ARDUINO_CLI="$BASE_TOOLS/arduino-cli"
ESPTOOL_DIR="$BASE_TOOLS/venv/bin"
ESPTOOL_BIN="$ESPTOOL_DIR/esptool"
RV32_DIR="$BASE_TOOLS/data/packages/esp32/tools/esp-rv32/2512"

MARAUDER_TOOLS="$DEMIURG_HOME/marauder-tools"
CONFIG_FILE="$MARAUDER_TOOLS/arduino-cli.yaml"
LIBS_DIR="$MARAUDER_TOOLS/sketchbook/libraries"
ESP_LIBS_DIR="$MARAUDER_TOOLS/data/packages/esp32/tools/esp32-arduino-libs/idf-release_v5.5-8410210c-v2"
BUILD_PATH="$MARAUDER_TOOLS/build/demiurg-marauder"

if [[ ! -f "$CONFIG_FILE" ]]; then
  echo "Toolchain not initialized. Run ./tools/scripts/bootstrap-ubuntu.sh first." >&2
  exit 1
fi

if [[ "$FLASH_ONLY" -eq 0 ]]; then
  # Always re-sync User_Setup_demiurg.h before compile so edits take effect immediately.
  TFT_DIR="$LIBS_DIR/TFT_eSPI"
  cp -f "$MARAUDER_REPO/User_Setup_demiurg.h" "$TFT_DIR/"
  cp -f "$MARAUDER_REPO/User_Setup_Select.h" "$TFT_DIR/"
  python3 - "$TFT_DIR/User_Setup_Select.h" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text(encoding="utf-8-sig")
text = text.replace("//#include <User_Setup_demiurg.h>", "#include <User_Setup_demiurg.h>")
p.write_text(text, encoding="utf-8")
PY

  FQBN="esp32:esp32:esp32c5:FlashSize=16M,PartitionScheme=custom,PSRAM=disabled"
  echo "==> Compiling DEMIURG_MARAUDER ($FQBN, 32MB flash + LittleFS)..."
  "$ARDUINO_CLI" compile \
    --config-file "$CONFIG_FILE" \
    --fqbn "$FQBN" \
    --warnings none \
    --build-property "runtime.tools.esptool_py.path=$ESPTOOL_DIR" \
    --build-property "runtime.tools.esp-rv32.path=$RV32_DIR" \
    --build-property "runtime.tools.esp32-arduino-libs.path=$ESP_LIBS_DIR" \
    --build-property "build.flash_size=32MB" \
    --build-property "upload.maximum_size=4194304" \
    --build-property "compiler.cpp.extra_flags=-DDEMIURG_MARAUDER" \
    --build-path "$BUILD_PATH" \
    --jobs "$JOBS" \
    "$SKETCH_PATH"

  echo "==> Build succeeded! Artifacts in: $BUILD_PATH"
  ls -lh "$BUILD_PATH"/*.bin
fi

if [[ "$COMPILE_ONLY" -eq 1 ]]; then
  exit 0
fi

if [[ -z "$PORT" ]]; then
  for cand in /dev/ttyUSB* /dev/ttyACM*; do
    if [[ -e "$cand" ]]; then
      PORT="$cand"
      break
    fi
  done
  if [[ -z "$PORT" ]]; then
    echo "No serial port detected (/dev/ttyUSB* or /dev/ttyACM*). Connect board or pass --port <dev>." >&2
    exit 1
  fi
fi

BOOTLOADER="$BUILD_PATH/esp32_marauder.ino.bootloader.bin"
PARTITIONS="$BUILD_PATH/esp32_marauder.ino.partitions.bin"
APP_BIN="$BUILD_PATH/esp32_marauder.ino.bin"
BOOT_APP0="$(find "$MARAUDER_TOOLS/data/packages/esp32/hardware/esp32" -name 'boot_app0.bin' | head -n 1)"

for f in "$BOOTLOADER" "$PARTITIONS" "$APP_BIN" "$BOOT_APP0"; do
  if [[ -z "$f" ]] || [[ ! -f "$f" ]]; then
    echo "Missing flash artifact: $f" >&2
    exit 1
  fi
done

echo "==> Flashing DEMIURG_MARAUDER to $PORT at $BAUD baud..."
"$ESPTOOL_BIN" --chip esp32c5 --port "$PORT" --baud "$BAUD" \
  --before default-reset --after hard-reset write-flash -z \
  --flash-mode dio --flash-freq 40m --flash-size detect \
  0x2000  "$BOOTLOADER" \
  0x8000  "$PARTITIONS" \
  0xe000  "$BOOT_APP0" \
  0x10000 "$APP_BIN"

# Native USB-Serial/JTAG (/dev/ttyACM*) on ESP32-C5 can stay held after esptool
# hard-reset; pulse RTS cleanly so the board always boots immediately.
if [[ "$PORT" == /dev/ttyACM* ]] && [[ -x "$BASE_TOOLS/venv/bin/python" ]]; then
  "$BASE_TOOLS/venv/bin/python" - "$PORT" <<'PY' || true
import sys, time, serial
with serial.Serial(sys.argv[1], 115200, timeout=0.1) as s:
    s.dtr = False
    s.rts = True
    time.sleep(0.06)
    s.rts = False
PY
fi

echo "==> Flashing complete!"
