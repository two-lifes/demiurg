# Demiurg Marauder · ESP32-C5

Сборка **ESP32Marauder v1.21.1** с кастомным профилем `DEMIURG_MARAUDER` под аппаратную сборку **Demiurg v7** (Waveshare ESP32-C5-1U, TFT 2,8″ 240×320 ILI9341 + резистивный touch, GPS NEO-6M, CC1101 изолирован на шине SPI, без SD-карты и без батареи).

## Распиновка профиля `DEMIURG_MARAUDER`

| Сигнал | GPIO ESP32-C5 | Примечание |
|---|---:|---|
| `TFT_SCLK` | 8 | Общая шина SPI2 |
| `TFT_MOSI` | 7 | Общая шина SPI2 |
| `TFT_MISO` | 10 | `T_DO` + CC1101 MISO (TFT SDO свободен) |
| `TFT_CS` / `DC` / `RST` | 2 / 9 / 1 | ST7789 (`ST7789_2_DRIVER`), 240×320, RGB, без инверсии (`MADCTL=0x00`) |
| `TFT_BL` | −1 | Подсветка запитана от `3V3` напрямую |
| `TOUCH_CS` | 3 | Резистивный тач, 500 кГц SPI |
| `CC1101_CS_PIN` | 25 | Удерживается в `HIGH` при старте (MISO в Hi-Z) |
| `GPS_TX` (RX1 ESP) | 4 | NEO-6M, 9600 бод (`GPS_RX = -1`) |

## Настройка среды сборки (однократно)

### Ubuntu / Linux
```bash
# Системные пакеты (nodejs и npm нужны только для Demiurg Studio):
sudo apt update && sudo apt install -y git curl tar unzip python3 python3-venv nodejs npm
# Доступ к /dev/ttyUSB0 и /dev/ttyACM0 без sudo (один раз, затем перелогиниться):
sudo usermod -aG dialout "$USER"

# Установка тулчейна и применение патча:
./tools/scripts/bootstrap-ubuntu.sh
```

Отдельно обновить только среду `marauder-tools` (`~/.local/share/demiurg/marauder-tools`):
```bash
./firmware/demiurg-marauder/setup-toolchain.sh
```

### Windows (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File .\tools\scripts\bootstrap-pc.ps1
```
Отдельно обновить только `marauder-tools` (`%LOCALAPPDATA%\Demiurg\marauder-tools`):
```powershell
powershell -ExecutionPolicy Bypass -File .\setup-toolchain.ps1
```

## Сборка и прошивка

### Ubuntu / Linux
```bash
# Только компиляция:
./firmware/demiurg-marauder/build-and-flash.sh --compile-only

# Компиляция и прошивка (порт определится автоматически или задайте --port):
./firmware/demiurg-marauder/build-and-flash.sh --port /dev/ttyUSB0
```

### Windows (PowerShell)
```powershell
# Только компиляция:
powershell -ExecutionPolicy Bypass -File .\build-and-flash.ps1 -CompileOnly

# Компиляция и прошивка на COM5:
powershell -ExecutionPolicy Bypass -File .\build-and-flash.ps1 -Port COM5
```

## Калибровка тачскрина

После первого запуска откройте `http://127.0.0.1:8080` (через `./tools/demiurg-bridge/start-bridge.sh` на Ubuntu или `tools\demiurg-bridge\Start-Demiurg-Bridge.bat` на Windows) либо Serial-монитор (`921600` бод) и отправьте команду:

```text
calibrate
```

Нажмите по очереди 4 угловых маркера (сначала портрет, затем ландшафт) — калибровка сохранится в NVS (`demiurg_cal`).

## Живое сохранение `.pcap` / `.log` / `.gpx` на диск ПК

Поскольку SD-карты нет, профиль `DEMIURG_MARAUDER` автоматически транслирует все буферы захватов по USB-Serial (`[BUF/FILE]` + `[BUF/BEGIN]...[BUF/CLOSE]` + `[BUF/EOF]`), если в настройках Marauder включён `SavePCAP` (включён по умолчанию). Для приёма, записи на диск и веб-интерфейса используйте [Demiurg Bridge](../../tools/demiurg-bridge/README.md).
