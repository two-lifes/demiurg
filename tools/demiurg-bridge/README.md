# Demiurg Bridge (`localhost:8080`)

Локальный Python-мост для прошивки `DEMIURG_MARAUDER` (без SD-карты):
- принимает потоковые бинарные фреймы `[BUF/FILE]` / `[BUF/BEGIN]...[BUF/CLOSE]` / `[BUF/EOF]` с USB-UART (`COM5`, `115200` бод) и в реальном времени записывает `.pcap`, `.log` и `.gpx` в папку `captures/`;
- поднимает веб-дашборд на `http://127.0.0.1:8080` для живой консоли, отправки CLI-команд Marauder и скачивания сохранённых файлов.

## Запуск

Двойной щелчок по [Start-Demiurg-Bridge.bat](Start-Demiurg-Bridge.bat) или из PowerShell:

```powershell
& "$env:LOCALAPPDATA\Demiurg\esp32-tools\venv\Scripts\python.exe" .\bridge.py --port COM5 --baud 115200
```

Если Windows назначила другой COM-порт, замените `COM5` в параметре `--port` (или в `Start-Demiurg-Bridge.bat`).
