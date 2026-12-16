# Demiurg — Project Rules for AI Agents

## 1. Scope & Purpose
- **Home-lab only:** Demiurg is a personal hardware/software bench built for isolated home-lab testing of an ESP32-C5-1U assembly and its peripherals.
- Keep public documentation (`README.md`) concise, clean, and explicitly scoped to home-lab testing.
- Machine-local or private notes live in `*.local.md` (e.g., `docs/GUIDE.local.md`), which is gitignored and must **never** be committed or referenced in public docs.

## 2. Hardware Platform & Constraints
- **MCU:** Waveshare ESP32-C5-1U (32 MB Flash + LittleFS, no PSRAM, no SD card, no battery).
- **USB-C UART:** Default port is `/dev/ttyUSB0` (or `/dev/ttyACM0`) on Ubuntu/Linux (ensure user is in `dialout` group), and `COM5` on Windows. Only one process can hold the serial port at a time — close `Demiurg Bridge` and any serial monitor before flashing.
- **Baud rates:** `DEMIURG_MARAUDER` runs Serial at **921600** baud (flashing at 460800); `demiurg-diagnostics` and `firmware/tests/*` run at **115200** baud; GPS NEO-6M is **9600** baud.
- **Shared SPI2 bus:** `SCLK = GPIO8`, `MOSI = GPIO7`, `MISO = GPIO10`.
  - **TFT 2.8" (240×320, `ST7789_2_DRIVER`, `MADCTL=0x00`):** `CS = GPIO2`, `DC = GPIO9`, `RST = GPIO1`, `BL = -1` (wired to 3V3). **TFT `SDO` is unconnected** so it does not contend on MISO.
  - **Resistive Touch:** `CS = GPIO3`, `IRQ = GPIO0`, `T_DO` on MISO (`GPIO10`), 500 kHz SPI.
  - **CC1101 (433 MHz):** `CSN = GPIO25` — must be held `HIGH` during startup in `DEMIURG_MARAUDER` so its MISO stays tri-stated.
  - **GPS (GY-GPSV3-NEO / NEO-6M):** `GPS_TX -> GPIO4 (RX1)`, `GPS_RX` unused.

## 3. Repository Layout
- `hardware/fusion/` — active Fusion 360 assembly (`Demiurg-v7.f3d`).
- `hardware/stl/` — only the current printable parts (`Demiurg-Base.stl`, `Demiurg-Top.stl`, `Demiurg-Guard.stl`). Overwrite in place instead of piling up old versioned STLs.
- `firmware/demiurg-marauder/` — main firmware build/flash scripts (`setup-toolchain.sh`/`.ps1`, `build-and-flash.sh`/`.ps1`) and the canonical patch (`demiurg-marauder.patch`).
- `firmware/demiurg-diagnostics/` — unified hardware diagnostic firmware (GPS, Wi-Fi, CC1101, Display, Touch).
- `firmware/tests/` — isolated bring-up sketches (`cc1101-test`, `display-test`, `gps-test`, `touch-test`, `wifi-test`).
- `tools/demiurg-bridge/` — Python USB-UART bridge + web UI (`http://127.0.0.1:8080`) that streams `.pcap`/`.log`/`.gpx` to `captures/`.
- `tools/demiurg-studio/` — React + TypeScript + Vite web studio (`http://127.0.0.1:5178`) for 240×320 RGB565/ASCII boot & UI animations.
- `tools/scripts/` — helper scripts: `bootstrap-ubuntu.sh` (Ubuntu/Linux setup), `bootstrap-pc.ps1` (Windows setup), `convert_boot_anim.py`, `gen_oui_table.py`.
- `docs/` — hardware specification (`SPECIFICATION.md`), wiring diagram, CC1101 drawing.

## 4. ESP32Marauder Patch Workflow (Critical)
- The upstream `ESP32Marauder` checkout lives in `add_repos/ESP32Marauder/`, which is **gitignored**.
- Pinned upstream base commit: **`d693a13`** (tag `v1.21.1` of `justcallmekoko/ESP32Marauder`).
- The canonical, version-controlled firmware state in this repo is **`firmware/demiurg-marauder/demiurg-marauder.patch`**.
- **Rule:** After editing code in `add_repos/ESP32Marauder`:
  1. Compile-verify (`./firmware/demiurg-marauder/build-and-flash.sh --compile-only` on Ubuntu/Linux, or `build-and-flash.ps1 -CompileOnly` on Windows).
  2. Stage or commit all new/modified files inside `add_repos/ESP32Marauder` (otherwise untracked files are omitted from `git diff`).
  3. Regenerate the patch against the upstream base commit:
     ```bash
     git -C add_repos/ESP32Marauder diff --binary --output="../../firmware/demiurg-marauder/demiurg-marauder.patch" d693a13
     ```
     (Always use `--output=...` instead of PowerShell `>` redirection so the patch stays UTF-8 without BOM.)
  4. Verify the patch applies cleanly to `d693a13` before committing to the main Demiurg repo.

## 5. Build, Bootstrap & Verification Commands

### Ubuntu / Linux (tool root: `~/.local/share/demiurg/`)
- **Fresh PC bootstrap** (installs `esp32-tools`, clones `ESP32Marauder` at `d693a13`, applies patch, sets up `marauder-tools`, installs Studio deps):
  ```bash
  ./tools/scripts/bootstrap-ubuntu.sh
  ```
- **Compile main firmware (no board required):**
  ```bash
  ./firmware/demiurg-marauder/build-and-flash.sh --compile-only
  ```
- **Compile & flash main firmware (auto-detects `/dev/ttyUSB*` / `/dev/ttyACM*`):**
  ```bash
  ./firmware/demiurg-marauder/build-and-flash.sh --port /dev/ttyUSB0
  ```
- **Run Demiurg Bridge / Studio:**
  ```bash
  ./tools/demiurg-bridge/start-bridge.sh
  ./tools/demiurg-studio/launch.sh
  ```
- **Test Demiurg Bridge & Studio:**
  ```bash
  python3 -m unittest discover -s tools/demiurg-bridge -p "test_*.py"
  (cd tools/demiurg-studio && npm test && npm run build)
  ```

### Windows PowerShell (tool root: `%LOCALAPPDATA%\Demiurg\`)
- **Fresh PC bootstrap:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File tools\scripts\bootstrap-pc.ps1
  ```
- **Compile / flash main firmware:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File firmware\demiurg-marauder\build-and-flash.ps1 -CompileOnly
  powershell -ExecutionPolicy Bypass -File firmware\demiurg-marauder\build-and-flash.ps1 -Port COM5
  ```
- **Test Demiurg Bridge & Studio:**
  ```powershell
  python -m unittest discover -s tools\demiurg-bridge -p "test_*.py"
  Push-Location tools\demiurg-studio; npm test; npm run build; Pop-Location
  ```

## 6. Git Hygiene Rules
- Never commit ignored/generated artifacts: `add_repos/`, `anims/`, `node_modules/`, `dist/`, `*.local.md`, `tools/demiurg-bridge/captures/`, `firmware/**/backup/`, `*.bin`, `*.elf`, `*.log`, `*.pcap`, `*.gpx`.
- When running PowerShell file redirects for patches or configs, avoid `>` (which writes UTF-16 LE in Windows PowerShell 5.1); use `--output=...` or `[System.IO.File]::WriteAllText(..., [System.Text.UTF8Encoding]::new($false))`.
