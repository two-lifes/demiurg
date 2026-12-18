#!/usr/bin/env python3
"""Build, flash and monitor Demiurg Diagnostics on Linux and Windows."""

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys


WINDOWS = os.name == "nt"
BOARD = ("esp32:esp32:esp32c5:CDCOnBoot=default,FlashMode=dio,"
         "FlashFreq=40,FlashSize=4M,PSRAM=disabled")
ACTIONS = {
    "flash": "Собрать и прошить",
    "build": "Только собрать",
    "monitor": "Монитор UART",
}


def tools_dir():
    if WINDOWS:
        return Path(os.environ["LOCALAPPDATA"]) / "Demiurg" / "esp32-tools"
    data = os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share"
    return Path(data) / "demiurg" / "esp32-tools"


def choose(prompt, options):
    for number, item in enumerate(options, 1):
        print(f"  {number}  {item}")
    while True:
        value = input(f"{prompt} (Enter — отмена): ").strip()
        if not value:
            raise SystemExit("Отменено.")
        if value.isdecimal() and 1 <= int(value) <= len(options):
            return int(value) - 1


def select_port(python):
    output = subprocess.check_output(
        [python, "-I", "-m", "serial.tools.list_ports", "-q"], text=True
    )
    pattern = r"COM[0-9]+" if WINDOWS else r"/dev/tty(?:USB|ACM)[0-9]+"
    ports = [name for name in output.split() if re.fullmatch(pattern, name)]
    if not ports:
        raise SystemExit("Порт не найден. Подключите кабель с передачей данных к USB-C UART.")
    return ports[0] if len(ports) == 1 else ports[choose("Номер строки с портом платы", ports)]


def run(action):
    tools = tools_dir()
    bin_dir = tools / "venv" / ("Scripts" if WINDOWS else "bin")
    python = bin_dir / ("python.exe" if WINDOWS else "python")
    cli = tools / ("arduino-cli.exe" if WINDOWS else "arduino-cli")
    config = tools / "arduino-cli.yaml"
    sdk = tools / "data" / "packages" / "esp32"
    compiler = sdk / "tools" / "esp-rv32" / "2512"
    libs = sdk / "tools" / "esp32c5-libs" / "4.0.0"
    required = [python]
    if action != "monitor":
        required.extend([cli, config, bin_dir / ("esptool.exe" if WINDOWS else "esptool"),
                         sdk / "hardware" / "esp32" / "4.0.0" / "platform.txt",
                         compiler / "bin", libs / "flags" / "cpp_flags"])
    for path in required:
        if not path.exists():
            setup = "bootstrap-pc.ps1" if WINDOWS else "bootstrap-ubuntu.sh"
            raise SystemExit(f"Не найдено {path}\nПройдите настройку среды Demiurg ({setup}).")

    if action == "monitor":
        port = select_port(python)
        print(f"Монитор · {port} · 115200 бод · выход Ctrl+]", flush=True)
        subprocess.run([python, "-I", "-m", "serial.tools.miniterm", port, "115200"], check=True)
        return

    sketch = Path(__file__).resolve().parent / "firmware" / "demiurg-diagnostics"
    if not (sketch / "demiurg-diagnostics.ino").is_file():
        raise SystemExit("Не найден firmware/demiurg-diagnostics/demiurg-diagnostics.ino. Проверьте полноту копии Demiurg.")
    if action == "flash":
        port = select_port(python)
        answer = input(f"Заменить текущую прошивку на плате {port}? [y/N] ")
        if answer.strip().lower() not in ("y", "yes", "д", "да"):
            raise SystemExit("Запись отменена.")

    build = tools / "build" / sketch.name
    common = ["--config-file", config, "--fqbn", BOARD, "--build-path", build]
    esptool = f"runtime.tools.esptool_py.path={bin_dir}"
    print("Сборка · Demiurg Diagnostics · ESP32-C5", flush=True)
    subprocess.run([
        cli, "compile", *common, "--jobs", "4", "--quiet",
        "--build-property", esptool,
        "--build-property", f"runtime.tools.esp-rv32.path={compiler}",
        "--build-property", f"runtime.tools.esp32c5-libs.path={libs}", sketch,
    ], check=True)
    if action == "build":
        print(f"Готово. Файлы сборки в {build}")
        return

    # Arduino ESP32 4.0.0 generates flash_args with the exact offsets and images.
    if not (build / "flash_args").is_file():
        raise SystemExit("Нет файла flash_args. Проверьте установку ядра ESP32 4.0.0.")
    print(f"Запись · {port}", flush=True)
    subprocess.run([
        python, "-I", "-m", "esptool", "--chip", "esp32c5", "--port", port,
        "--baud", "460800", "write-flash", "@flash_args",
    ], cwd=build, check=True)
    print("Готово. На экране платы появится CALIBRATION или DEMIURG / V7.")


def main():
    parser = argparse.ArgumentParser(description="Demiurg Diagnostics · ESP32-C5")
    parser.add_argument("action", nargs="?", choices=ACTIONS, help="Без аргументов откроется меню")
    action = parser.parse_args().action
    if not action:
        print("Demiurg Diagnostics · ESP32-C5")
        action = list(ACTIONS)[choose("Действие", list(ACTIONS.values()))]
    run(action)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nОтменено.")
    except subprocess.CalledProcessError as error:
        if error.cmd[1] == "compile":
            sys.exit("Сборка не удалась. Проверьте установку инструментов и сообщения выше.")
        sys.exit("Проверьте порт UART, закройте Bridge и другие мониторы порта.")
    except OSError as error:
        sys.exit(f"Не удалось запустить инструмент: {error}")
