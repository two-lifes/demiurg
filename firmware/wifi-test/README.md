# Demiurg v7 · Проверка приёма Wi-Fi

[Прошивка](wifi-test.ino) для ESP32-C5 с внешней антенной показывает имена
сетей и уровень сигнала на входе приёмника. Плата пассивно сканирует диапазоны
2,4 и 5 ГГц, к сетям не подключается. После каждого списка следует пауза
3 секунды, затем начинается следующее сканирование.

## Как посмотреть сети

1. Подключить внешнюю антенну к обесточенной ESP32-C5. Подключить плату к ПК
   кабелем с передачей данных через USB-C с маркировкой UART.
2. Закрыть другие мониторы COM5, включая монитор GPS.
3. Дважды щёлкнуть [WiFi-Monitor.bat](WiFi-Monitor.bat) и дождаться списка.
4. Для выхода нажать `Ctrl+]` в английской раскладке.

Монитор использует COM5, 115200 бод и локальный Python из
`%LOCALAPPDATA%\Demiurg\esp32-tools\venv`. Если номер порта изменился,
найти USB-Enhanced-SERIAL CH343 в диспетчере устройств Windows и заменить
`COM5` в строке `set "PORT=COM5"` файла BAT.

## Как читать список

- **RSSI** — уровень принятого сигнала в дБм. Сверху идут самые сильные сигналы.
  Например, −45 дБм сильнее −75 дБм.
- **SSID** — имя сети. Одинаковое имя у нескольких точек доступа может повторяться.
  Скрытые имена пропускаются.

Чтобы сравнить положения антенны, следить за одной и той же сетью несколько
циклов в каждом положении. По одному измерению нельзя определить усиление антенны.

`No networks found` означает, что сети не обнаружены. При `Wi-Fi scan failed`
плата повторит сканирование. При `Wi-Fi init failed` она повторит запуск Wi-Fi.

## Сборка на этом ПК

Запустить в PowerShell из папки с этим файлом. Используются те же локальные
инструменты, что и для [теста GPS](../gps-test/README.md).

```powershell
$tools = Join-Path $env:LOCALAPPDATA 'Demiurg\esp32-tools'
$base = "$tools\data\packages\esp32"
$board = 'esp32:esp32:esp32c5:CDCOnBoot=default,FlashMode=dio,FlashFreq=40,FlashSize=4M,PSRAM=disabled'
& "$tools\arduino-cli.exe" compile --config-file "$tools\arduino-cli.yaml" --fqbn $board `
  --build-property "runtime.tools.esptool_py.path=$tools\venv\Scripts" `
  --build-property "runtime.tools.esp-rv32.path=$base\tools\esp-rv32\2512" `
  --build-property "runtime.tools.esp32c5-libs.path=$base\tools\esp32c5-libs\4.0.0" `
  --build-path "$tools\build\wifi-test" --jobs 4 .
```

Сборка сохраняет образ в `%LOCALAPPDATA%\Demiurg\esp32-tools\build\wifi-test`.
BAT только открывает монитор. Для возврата к GPS нужно снова записать приложение GPS.
