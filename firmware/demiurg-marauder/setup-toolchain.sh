#!/usr/bin/env bash
# Sets up ~/.local/share/demiurg/marauder-tools (esp32@3.3.4 + Marauder libraries) on Linux/Ubuntu.

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
MARAUDER_REPO="$REPO_ROOT/add_repos/ESP32Marauder"

DEMIURG_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/demiurg"
BASE_TOOLS="$DEMIURG_HOME/esp32-tools"
ARDUINO_CLI="$BASE_TOOLS/arduino-cli"
RV32_DIR="$BASE_TOOLS/data/packages/esp32/tools/esp-rv32/2512"

MARAUDER_TOOLS="$DEMIURG_HOME/marauder-tools"
DATA_DIR="$MARAUDER_TOOLS/data"
DOWNLOADS_DIR="$MARAUDER_TOOLS/downloads"
PKG_DL_DIR="$DOWNLOADS_DIR/packages"
SKETCH_DIR="$MARAUDER_TOOLS/sketchbook"
LIBS_DIR="$SKETCH_DIR/libraries"
CONFIG_FILE="$MARAUDER_TOOLS/arduino-cli.yaml"

CORE_VER="3.3.4"
LIBS_VER="idf-release_v5.5-8410210c-v2"
CORE_TARGET="$DATA_DIR/packages/esp32/hardware/esp32/$CORE_VER"
LIBS_TARGET="$DATA_DIR/packages/esp32/tools/esp32-arduino-libs/$LIBS_VER"

[[ -x "$ARDUINO_CLI" ]] || { echo "arduino-cli not found at $ARDUINO_CLI. Run tools/scripts/bootstrap-ubuntu.sh first." >&2; exit 1; }
[[ -d "$RV32_DIR" ]]    || { echo "RISC-V toolchain not found at $RV32_DIR. Run tools/scripts/bootstrap-ubuntu.sh first." >&2; exit 1; }
[[ -d "$MARAUDER_REPO" ]] || { echo "ESP32Marauder repo not found at $MARAUDER_REPO. Run tools/scripts/bootstrap-ubuntu.sh first." >&2; exit 1; }

mkdir -p "$DATA_DIR" "$PKG_DL_DIR" "$LIBS_DIR"

cat > "$CONFIG_FILE" <<EOF
board_manager:
  additional_urls:
    - https://espressif.github.io/arduino-esp32/package_esp32_index.json
directories:
  data: $DATA_DIR
  downloads: $DOWNLOADS_DIR
  user: $SKETCH_DIR
network:
  connection_timeout: 600s
EOF

# 1. Install esp32 core 3.3.4 (26 MB)
CORE_ZIP="$PKG_DL_DIR/esp32-3.3.4.zip"
CORE_URL="https://github.com/espressif/arduino-esp32/releases/download/3.3.4/esp32-3.3.4.zip"
if [[ ! -f "$CORE_TARGET/platform.txt" ]]; then
  if [[ ! -f "$CORE_ZIP" ]] || [[ "$(stat -c%s "$CORE_ZIP")" -lt 27299511 ]]; then
    echo "==> Downloading esp32-3.3.4.zip (26 MB)..."
    curl -fL --retry 5 --retry-delay 3 -C - -o "$CORE_ZIP" "$CORE_URL"
  fi
  echo "==> Extracting esp32-3.3.4 core..."
  TMP_EXTRACT="$(mktemp -d "$MARAUDER_TOOLS/tmp-core-334.XXXXXX")"
  python3 - "$CORE_ZIP" "$TMP_EXTRACT" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "r") as z:
    z.extractall(sys.argv[2])
PY
  INNER="$(find "$TMP_EXTRACT" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mkdir -p "$(dirname "$CORE_TARGET")"
  rm -rf "$CORE_TARGET"
  mv "$INNER" "$CORE_TARGET"
  rm -rf "$TMP_EXTRACT"
else
  echo "==> esp32 core 3.3.4 already extracted."
fi

# 2. Extract ONLY esp32c5 from esp32-3.3.4-libs.zip
LIBS_ZIP="$PKG_DL_DIR/esp32-3.3.4-libs.zip"
LIBS_URL="https://github.com/espressif/esp32-arduino-lib-builder/releases/download/idf-release_v5.5/esp32-3.3.4-libs.zip"
if [[ ! -f "$LIBS_TARGET/esp32c5/flags/cpp_flags" ]]; then
  if [[ ! -f "$LIBS_ZIP" ]] || [[ "$(stat -c%s "$LIBS_ZIP")" -lt 449000000 ]]; then
    echo "==> Downloading esp32-3.3.4-libs.zip (~450 MB)..."
    curl -fL --retry 5 --retry-delay 3 -C - -o "$LIBS_ZIP" "$LIBS_URL"
  fi
  echo "==> Extracting esp32c5 libraries from esp32-3.3.4-libs.zip..."
  mkdir -p "$LIBS_TARGET"
  python3 - "$LIBS_ZIP" "$LIBS_TARGET" <<'PY'
import pathlib, shutil, sys, zipfile

zip_path, dst_root = sys.argv[1], pathlib.Path(sys.argv[2])
with zipfile.ZipFile(zip_path, "r") as z:
    for info in z.infolist():
        rel = info.filename
        if rel.startswith("esp32-arduino-libs/"):
            rel = rel[len("esp32-arduino-libs/"):]
        if not rel:
            continue
        is_c5 = rel.startswith("esp32c5/")
        is_top = ("/" not in rel) and (not info.is_dir())
        if not (is_c5 or is_top):
            continue
        dest = dst_root / rel
        if info.is_dir():
            dest.mkdir(parents=True, exist_ok=True)
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info, "r") as src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)
PY
else
  echo "==> esp32c5 3.3.4 libraries already extracted."
fi

# 3. Patch platform.txt (-Wl,-zmuldefs), cpp_flags (-fno-exceptions), and ilp32 multilib
echo "==> Patching platform.txt and esp32c5 flags for ESP32Marauder..."
python3 - "$CORE_TARGET/platform.txt" "$LIBS_TARGET/esp32c5/flags" <<'PY'
import pathlib, re, sys

pf = pathlib.Path(sys.argv[1])
flags_dir = pathlib.Path(sys.argv[2])

content = pf.read_text(encoding="utf-8-sig")
if "-Wl,-zmuldefs" not in content:
    content = content.replace("compiler.c.elf.extra_flags=", "compiler.c.elf.extra_flags=-Wl,-zmuldefs ", 1)
pf.write_text(content, encoding="utf-8")
print(f"    Ensured clean {pf}")

cf = flags_dir / "cpp_flags"
c_content = cf.read_text(encoding="utf-8-sig")
c_content = c_content.replace("-fexceptions", "-fno-exceptions")
cf.write_text(c_content, encoding="utf-8")
print(f"    Ensured clean {cf}")

pat = re.compile(r"-march=rv32imac_zicsr_zifencei(?!_zaamo_zalrsc)")
for name in ("c_flags", "cpp_flags", "ld_flags", "S_flags"):
    fp = flags_dir / name
    if fp.exists():
        fc = fp.read_text(encoding="utf-8-sig")
        fc = pat.sub("-march=rv32imac_zicsr_zifencei_zaamo_zalrsc -mabi=ilp32", fc)
        fp.write_text(fc, encoding="utf-8")
        print(f"    Ensured ilp32 multilib in {fp}")
PY

# 4. Clone pinned Marauder libraries
GIT_LIBS=(
  "ESP32Ping|https://github.com/marian-craciunescu/ESP32Ping.git|1.6"
  "AsyncTCP|https://github.com/ESP32Async/AsyncTCP.git|v3.4.8"
  "MicroNMEA|https://github.com/stevemarple/MicroNMEA.git|v2.0.6"
  "ESPAsyncWebServer|https://github.com/ESP32Async/ESPAsyncWebServer.git|v3.8.1"
  "TFT_eSPI|https://github.com/H4W9/TFT_eSPI.git|ESP32-C5"
  "XPT2046_Touchscreen|https://github.com/PaulStoffregen/XPT2046_Touchscreen.git|v1.4"
  "lv_arduino|https://github.com/lvgl/lv_arduino.git|3.0.0"
  "JPEGDecoder|https://github.com/Bodmer/JPEGDecoder.git|1.8.0"
  "NimBLE-Arduino|https://github.com/h2zero/NimBLE-Arduino.git|2.3.8"
  "Adafruit_NeoPixel|https://github.com/adafruit/Adafruit_NeoPixel.git|1.12.0"
  "ArduinoJson|https://github.com/bblanchon/ArduinoJson.git|v6.18.2"
  "LinkedList|https://github.com/ivanseidel/LinkedList.git|v1.3.3"
  "EspSoftwareSerial|https://github.com/plerup/espsoftwareserial.git|8.1.0"
  "Adafruit_BusIO|https://github.com/adafruit/Adafruit_BusIO.git|1.15.0"
  "Adafruit_MAX1704X|https://github.com/adafruit/Adafruit_MAX1704X.git|1.0.2"
)

for entry in "${GIT_LIBS[@]}"; do
  IFS='|' read -r name repo ref <<< "$entry"
  dest="$LIBS_DIR/$name"
  if [[ ! -d "$dest" ]]; then
    echo "==> Cloning $name ($ref)..."
    git clone --depth 1 --branch "$ref" "$repo" "$dest"
  else
    echo "==> Library $name already present."
  fi
done

TCA_SRC="$MARAUDER_REPO/libraries/Adafruit_TCA8418"
TCA_DST="$LIBS_DIR/Adafruit_TCA8418"
if [[ -d "$TCA_SRC" ]] && [[ ! -d "$TCA_DST" ]]; then
  cp -a "$TCA_SRC" "$TCA_DST"
  echo "==> Copied local Adafruit_TCA8418."
fi

# 5. Sync User_Setup_demiurg.h into TFT_eSPI
echo "==> Syncing User_Setup_demiurg.h into TFT_eSPI..."
TFT_DIR="$LIBS_DIR/TFT_eSPI"
cp -f "$MARAUDER_REPO"/User_Setup*.h "$TFT_DIR/"
python3 - "$TFT_DIR/User_Setup_Select.h" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text(encoding="utf-8-sig")
text = text.replace("//#include <User_Setup_demiurg.h>", "#include <User_Setup_demiurg.h>")
p.write_text(text, encoding="utf-8")
PY

echo "==> Marauder C5 toolchain setup complete."
