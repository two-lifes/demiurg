#!/usr/bin/env bash
# Bootstraps a fresh Ubuntu / Linux PC for the Demiurg repository.
#
# Sets up:
#   1. ${XDG_DATA_HOME:-$HOME/.local/share}/demiurg/esp32-tools
#      - arduino-cli 1.6.0
#      - esp-rv32 (2512 / GCC 15.2.0) RISC-V toolchain for ESP32-C5
#      - esp32 core 4.0.0 + esp32c5-libs 4.0.0 (for demiurg-diagnostics & tests)
#      - Python venv with esptool, pyserial, websockets
#   2. add_repos/ESP32Marauder
#      - Clones justcallmekoko/ESP32Marauder at pinned base commit d693a13 (v1.21.1)
#      - Checks out branch 'demiurg' and applies firmware/demiurg-marauder/demiurg-marauder.patch
#   3. ${XDG_DATA_HOME:-$HOME/.local/share}/demiurg/marauder-tools
#      - Runs firmware/demiurg-marauder/setup-toolchain.sh (esp32@3.3.4 + libraries)
#   4. tools/demiurg-studio
#      - Installs npm dependencies if Node.js/npm is available
#
# Usage:
#   ./tools/scripts/bootstrap-ubuntu.sh [--skip-marauder-tools] [--skip-diagnostics-core] [--skip-studio] [--force-reapply-patch]

set -euo pipefail

SKIP_MARAUDER_TOOLS=0
SKIP_DIAGNOSTICS_CORE=0
SKIP_STUDIO=0
FORCE_REAPPLY_PATCH=0

for arg in "$@"; do
  case "$arg" in
    --skip-marauder-tools)   SKIP_MARAUDER_TOOLS=1 ;;
    --skip-diagnostics-core) SKIP_DIAGNOSTICS_CORE=1 ;;
    --skip-studio)           SKIP_STUDIO=1 ;;
    --force-reapply-patch)   FORCE_REAPPLY_PATCH=1 ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

DEMIURG_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/demiurg"
BASE_TOOLS="$DEMIURG_HOME/esp32-tools"
DATA_DIR="$BASE_TOOLS/data"
DL_DIR="$BASE_TOOLS/downloads"
SKETCH_DIR="$BASE_TOOLS/sketchbook"
VENV_DIR="$BASE_TOOLS/venv"
ARDUINO_CLI="$BASE_TOOLS/arduino-cli"
CONFIG_FILE="$BASE_TOOLS/arduino-cli.yaml"

MARAUDER_URL="https://github.com/justcallmekoko/ESP32Marauder.git"
MARAUDER_BASE="d693a13" # upstream tag v1.21.1
MARAUDER_REPO="$REPO_ROOT/add_repos/ESP32Marauder"
PATCH_FILE="$REPO_ROOT/firmware/demiurg-marauder/demiurg-marauder.patch"
SETUP_SCRIPT="$REPO_ROOT/firmware/demiurg-marauder/setup-toolchain.sh"
STUDIO_DIR="$REPO_ROOT/tools/demiurg-studio"

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64)
    CLI_TAR="arduino-cli_1.6.0_Linux_64bit.tar.gz"
    RV32_TAR="riscv32-esp-elf-15.2.0_20251204-x86_64-linux-gnu.tar.gz"
    ;;
  aarch64|arm64)
    CLI_TAR="arduino-cli_1.6.0_Linux_ARM64.tar.gz"
    RV32_TAR="riscv32-esp-elf-15.2.0_20251204-aarch64-linux-gnu.tar.gz"
    ;;
  *)
    echo "Unsupported Linux architecture: $ARCH" >&2
    exit 1
    ;;
esac

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    echo "Install prerequisites on Ubuntu with:" >&2
    echo "  sudo apt update && sudo apt install -y git curl tar unzip python3 python3-venv" >&2
    exit 1
  fi
}

download_file() {
  local url="$1"
  local out="$2"
  local min_bytes="${3:-1024}"
  if [[ -f "$out" ]] && [[ "$(stat -c%s "$out")" -ge "$min_bytes" ]]; then
    echo "    Using cached $(basename "$out")"
    return 0
  fi
  mkdir -p "$(dirname "$out")"
  echo "    Downloading $url ..."
  curl -fL --retry 5 --retry-delay 3 -C - -o "$out" "$url"
}

extract_single_root_zip() {
  local zip_path="$1"
  local target_dir="$2"
  local marker="$3"
  if [[ -e "$target_dir/$marker" ]]; then
    echo "    Already extracted: $target_dir"
    return 0
  fi
  local tmp_dir
  tmp_dir="$(mktemp -d "$BASE_TOOLS/tmp-extract.XXXXXX")"
  trap 'rm -rf "$tmp_dir"' RETURN
  echo "    Extracting $(basename "$zip_path")..."
  python3 - "$zip_path" "$tmp_dir" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "r") as z:
    z.extractall(sys.argv[2])
PY
  local inner
  inner="$(find "$tmp_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [[ -z "$inner" ]]; then
    echo "Unexpected zip layout in $zip_path" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$target_dir")"
  rm -rf "$target_dir"
  mv "$inner" "$target_dir"
  rm -rf "$tmp_dir"
  trap - RETURN
}

extract_single_root_tar() {
  local tar_path="$1"
  local target_dir="$2"
  local marker="$3"
  if [[ -e "$target_dir/$marker" ]]; then
    echo "    Already extracted: $target_dir"
    return 0
  fi
  local tmp_dir
  tmp_dir="$(mktemp -d "$BASE_TOOLS/tmp-extract.XXXXXX")"
  trap 'rm -rf "$tmp_dir"' RETURN
  echo "    Extracting $(basename "$tar_path")..."
  tar -xzf "$tar_path" -C "$tmp_dir"
  local inner
  inner="$(find "$tmp_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [[ -z "$inner" ]]; then
    echo "Unexpected tar layout in $tar_path" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$target_dir")"
  rm -rf "$target_dir"
  mv "$inner" "$target_dir"
  rm -rf "$tmp_dir"
  trap - RETURN
}

echo "=== Demiurg Ubuntu/Linux Bootstrap ($ARCH) ==="
require_cmd git
require_cmd curl
require_cmd tar
require_cmd python3

# ------------------------------------------------------------------------------
# 1. Base esp32-tools (~/.local/share/demiurg/esp32-tools)
# ------------------------------------------------------------------------------
echo
echo "[1/4] Setting up esp32-tools in $BASE_TOOLS ..."
mkdir -p "$BASE_TOOLS" "$DATA_DIR" "$DL_DIR" "$SKETCH_DIR"

# 1a. arduino-cli 1.6.0
if [[ ! -x "$ARDUINO_CLI" ]]; then
  CLI_ARCHIVE="$DL_DIR/$CLI_TAR"
  download_file "https://github.com/arduino/arduino-cli/releases/download/v1.6.0/$CLI_TAR" "$CLI_ARCHIVE" 5000000
  TMP_CLI="$(mktemp -d "$BASE_TOOLS/tmp-cli.XXXXXX")"
  tar -xzf "$CLI_ARCHIVE" -C "$TMP_CLI"
  mv "$TMP_CLI/arduino-cli" "$ARDUINO_CLI"
  chmod +x "$ARDUINO_CLI"
  rm -rf "$TMP_CLI"
else
  echo "    arduino-cli already present."
fi

# 1b. arduino-cli.yaml
cat > "$CONFIG_FILE" <<EOF
directories:
  data: $DATA_DIR
  downloads: $DL_DIR
  user: $SKETCH_DIR
board_manager:
  additional_urls:
    - https://espressif.github.io/arduino-esp32/package_esp32_index.json
EOF

# 1c. RISC-V toolchain esp-rv32/2512
RV32_TARGET="$DATA_DIR/packages/esp32/tools/esp-rv32/2512"
if [[ ! -x "$RV32_TARGET/bin/riscv32-esp-elf-gcc" ]]; then
  RV32_ARCHIVE="$DL_DIR/$RV32_TAR"
  download_file "https://github.com/espressif/crosstool-NG/releases/download/esp-15.2.0_20251204/$RV32_TAR" "$RV32_ARCHIVE" 80000000
  extract_single_root_tar "$RV32_ARCHIVE" "$RV32_TARGET" "bin/riscv32-esp-elf-gcc"
else
  echo "    esp-rv32 (2512) already present."
fi

# 1d. Optional esp32@4.0.0 core + esp32c5-libs@4.0.0 (for demiurg-diagnostics & firmware/tests)
if [[ "$SKIP_DIAGNOSTICS_CORE" -eq 0 ]]; then
  CORE4_TARGET="$DATA_DIR/packages/esp32/hardware/esp32/4.0.0"
  if [[ ! -f "$CORE4_TARGET/platform.txt" ]]; then
    CORE4_ZIP="$DL_DIR/esp32-core-4.0.0.zip"
    download_file "https://github.com/espressif/arduino-esp32/releases/download/4.0.0/esp32-core-4.0.0.zip" "$CORE4_ZIP" 20000000
    extract_single_root_zip "$CORE4_ZIP" "$CORE4_TARGET" "platform.txt"
  else
    echo "    esp32 core 4.0.0 already present."
  fi

  LIBS4_TARGET="$DATA_DIR/packages/esp32/tools/esp32c5-libs/4.0.0"
  if [[ ! -f "$LIBS4_TARGET/flags/cpp_flags" ]]; then
    LIBS4_ZIP="$DL_DIR/esp32c5-libs-4.0.0.zip"
    download_file "https://github.com/espressif/arduino-esp32/releases/download/4.0.0/esp32c5-libs-4.0.0.zip" "$LIBS4_ZIP" 20000000
    extract_single_root_zip "$LIBS4_ZIP" "$LIBS4_TARGET" "flags/cpp_flags"
  else
    echo "    esp32c5-libs 4.0.0 already present."
  fi
fi

# 1e. Python venv (esptool + pyserial + websockets)
VENV_PYTHON="$VENV_DIR/bin/python"
if [[ ! -x "$VENV_PYTHON" ]]; then
  echo "    Creating Python venv..."
  if ! python3 -m venv "$VENV_DIR"; then
    echo "Failed to create Python venv. On Ubuntu run: sudo apt install -y python3-venv" >&2
    exit 1
  fi
fi
echo "    Ensuring Python packages (esptool, pyserial, websockets)..."
"$VENV_PYTHON" -m pip install --upgrade --quiet esptool pyserial websockets
if [[ ! -x "$VENV_DIR/bin/esptool" ]] && [[ -x "$VENV_DIR/bin/esptool.py" ]]; then
  ln -sf "$VENV_DIR/bin/esptool.py" "$VENV_DIR/bin/esptool"
elif [[ ! -x "$VENV_DIR/bin/esptool.py" ]] && [[ -x "$VENV_DIR/bin/esptool" ]]; then
  ln -sf "$VENV_DIR/bin/esptool" "$VENV_DIR/bin/esptool.py"
fi

# ------------------------------------------------------------------------------
# 2. ESP32Marauder checkout + demiurg-marauder.patch
# ------------------------------------------------------------------------------
echo
echo "[2/4] Setting up add_repos/ESP32Marauder (base $MARAUDER_BASE) ..."
if [[ ! -f "$PATCH_FILE" ]]; then
  echo "Patch file not found: $PATCH_FILE" >&2
  exit 1
fi

FRESH_CLONE=0
if [[ ! -d "$MARAUDER_REPO/.git" ]]; then
  mkdir -p "$(dirname "$MARAUDER_REPO")"
  echo "    Cloning $MARAUDER_URL ..."
  git clone "$MARAUDER_URL" "$MARAUDER_REPO"
  FRESH_CLONE=1
fi

if [[ "$FRESH_CLONE" -eq 1 ]] || [[ "$FORCE_REAPPLY_PATCH" -eq 1 ]]; then
  echo "    Checking out pinned base $MARAUDER_BASE on branch 'demiurg'..."
  git -C "$MARAUDER_REPO" reset --hard
  git -C "$MARAUDER_REPO" clean -fd
  git -C "$MARAUDER_REPO" checkout -B demiurg "$MARAUDER_BASE"

  echo "    Applying firmware/demiurg-marauder/demiurg-marauder.patch ..."
  git -C "$MARAUDER_REPO" apply --check --ignore-space-change "$PATCH_FILE"
  git -C "$MARAUDER_REPO" apply --ignore-space-change "$PATCH_FILE"
  echo "    Patch applied cleanly."
else
  echo "    add_repos/ESP32Marauder already exists (pass --force-reapply-patch to reset and re-apply)."
fi

# ------------------------------------------------------------------------------
# 3. Marauder C5 toolchain (~/.local/share/demiurg/marauder-tools)
# ------------------------------------------------------------------------------
if [[ "$SKIP_MARAUDER_TOOLS" -eq 0 ]]; then
  echo
  echo "[3/4] Running firmware/demiurg-marauder/setup-toolchain.sh ..."
  bash "$SETUP_SCRIPT"
else
  echo
  echo "[3/4] Skipped marauder-tools (--skip-marauder-tools)."
fi

# ------------------------------------------------------------------------------
# 4. Demiurg Studio dependencies
# ------------------------------------------------------------------------------
if [[ "$SKIP_STUDIO" -eq 0 ]]; then
  echo
  echo "[4/4] Setting up tools/demiurg-studio ..."
  if command -v npm >/dev/null 2>&1; then
    if [[ ! -d "$STUDIO_DIR/node_modules" ]]; then
      (cd "$STUDIO_DIR" && npm ci)
    else
      echo "    node_modules already present."
    fi
  else
    echo "    Node.js/npm not found in PATH — skipping Demiurg Studio install (optional)."
  fi
else
  echo
  echo "[4/4] Skipped Demiurg Studio (--skip-studio)."
fi

# ------------------------------------------------------------------------------
# Serial port permissions hint (dialout group)
# ------------------------------------------------------------------------------
if ! id -nG "$USER" | grep -qw "dialout"; then
  echo
  echo "[Note] User '$USER' is not in the 'dialout' group yet."
  echo "       To access /dev/ttyUSB0 or /dev/ttyACM0 without sudo, run:"
  echo "         sudo usermod -aG dialout \"$USER\""
  echo "       Then log out and back in."
fi

echo
echo "=== Bootstrap complete! ==="
echo "Next steps:"
echo "  1. Verify build:  ./firmware/demiurg-marauder/build-and-flash.sh --compile-only"
echo "  2. Flash board:   ./firmware/demiurg-marauder/build-and-flash.sh --port /dev/ttyUSB0"
echo "  3. Run Bridge:    ./tools/demiurg-bridge/start-bridge.sh"
echo "  4. Run Studio:    ./tools/demiurg-studio/launch.sh"
