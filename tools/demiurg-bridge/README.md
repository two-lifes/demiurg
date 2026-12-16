# Demiurg Bridge (`localhost:8080`)

Локальный Python-мост для прошивки `DEMIURG_MARAUDER` (без SD-карты):
- принимает потоковые бинарные фреймы `[BUF/FILE]` / `[BUF/BEGIN]...[BUF/CLOSE]` / `[BUF/EOF]` с USB-UART (`/dev/ttyUSB0` или `/dev/ttyACM0` на Ubuntu, `COM5` на Windows; `921600` бод) и в реальном времени записывает `.pcap`, `.log` и `.gpx` в папку `captures/`;
- поднимает веб-дашборд на `http://127.0.0.1:8080` для живой консоли, отправки CLI-команд Marauder и скачивания сохранённых файлов.

## Запуск

### Ubuntu / Linux
```bash
./tools/demiurg-bridge/start-bridge.sh
# или с явным портом:
./tools/demiurg-bridge/start-bridge.sh --port /dev/ttyUSB0
```

### Windows
Двойной щелчок по [Start-Demiurg-Bridge.bat](Start-Demiurg-Bridge.bat) или из PowerShell:

```powershell
& "$env:LOCALAPPDATA\Demiurg\esp32-tools\venv\Scripts\python.exe" .\bridge.py --port COM5 --baud 921600
```

Если система назначила другой последовательный порт, укажите его в параметре `--port` (или оставьте `--port auto`).
