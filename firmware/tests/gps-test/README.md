# Demiurg v7 · Проверка GPS

Скетч [gps-test.ino](gps-test.ino) проверяет приём NMEA на ESP32-C5.
Команды GPS не отправляет. Координаты в журнал не выводит.

| GPS GY-GPSV3-NEO | ESP32-C5 |
|---|---|
| VCC | 3V3 |
| GND | GND |
| TX | GPIO4 · RX1 |
| RX | Оставить свободным |

Питание отключать перед изменением проводки. Подключать USB-C с маркировкой
UART. Порт при проверке на этом ПК — COM5. Скорость монитора 115200, 8N1.
Скорость GPS 9600, 8N1. Открывать порт только одной программой за раз.

Для просмотра в реальном времени запустить в PowerShell. Для выхода нажать
`Ctrl+]` в английской раскладке. Если Windows назначила другой порт, заменить COM5.

```powershell
& "$env:LOCALAPPDATA\Demiurg\esp32-tools\venv\Scripts\python.exe" -m serial.tools.miniterm COM5 115200
```

Для запуска двойным щелчком открыть [GPS-Monitor.bat](GPS-Monitor.bat).
Локальный журнал первого запуска (`gps-test.log`, не хранится в Git) записан до обновления. Поле `sats`
в нём соответствует нынешнему `used`.

## Как читать результат

Каждые две секунды появляется строка GPS. Счётчики накопительные с момента запуска.

| Поле | Что означает |
|---|---|
| link=OK | Получены свежие строки с верной контрольной суммой. |
| link=NO_DATA | На GPIO4 нет свежих байтов. Проверить питание, общую землю и TX. |
| link=NO_NMEA | Байты есть, но нет свежих корректных строк. Проверить скорость и формат. |
| nmea / bad | Число принятых строк с верной суммой и отброшенных строк. |
| fix=YES / NO | По сообщению GGA есть спутниковое решение или приёмник ещё ищет его. |
| fix=UNKNOWN / OTHER | Нет свежего GGA с качеством решения или указан другой режим. |
| UTC | Время по GGA или RMC, без поправки на часовой пояс. Без решения точность времени не подтверждена. |
| visible | Сколько спутников GPS приёмник включил в последний полный список GPGSV. |
| used | Сколько спутников участвует в решении по GGA. |
| C/N0 (dB-Hz) | Уровень сигнала каждого спутника по GPGSV. Например, PRN07=32 означает 32 дБ·Гц для спутника № 7. |

Прочерк означает отсутствие свежего значения. `visible=0` означает, что приёмник
передал пустой список. При `visible=-` полного свежего списка нет. Строка C/N0
появляется только при непустом списке. Спутник с прочерком вместо уровня
включён в список, но приёмник не сообщил для него измеренный сигнал.

Если связь есть, но решения нет, разместить антенну с открытым обзором неба
и подождать несколько минут. Для проверки проводки достаточно роста nmea.

## Повторная сборка на этом ПК

Инструменты находятся в `%LOCALAPPDATA%\Demiurg\esp32-tools`.
Установлены Arduino CLI 1.6.0, Arduino-ESP32 4.0.0 для C5 и esptool 5.7.0.
Нужные библиотеки UART входят в ядро Arduino.

Из папки с этим файлом запустить в PowerShell следующие команды. Они только
собирают проект. Результат находится в каталоге инструментов вне исходников.

```powershell
$tools = Join-Path $env:LOCALAPPDATA 'Demiurg\esp32-tools'
$base = "$tools\data\packages\esp32"
$board = 'esp32:esp32:esp32c5:CDCOnBoot=default,FlashMode=dio,FlashFreq=40,FlashSize=4M,PSRAM=disabled'
& "$tools\arduino-cli.exe" compile --config-file "$tools\arduino-cli.yaml" --fqbn $board `
  --build-property "runtime.tools.esptool_py.path=$tools\venv\Scripts" `
  --build-property "runtime.tools.esp-rv32.path=$base\tools\esp-rv32\2512" `
  --build-property "runtime.tools.esp32c5-libs.path=$base\tools\esp32c5-libs\4.0.0" `
  --build-path "$tools\build\gps-test" --jobs 4 .
```

Физическая флеш-память платы — 32 МиБ. Для теста достаточно стандартной
разметки на 4 МиБ. Частота 40 МГц относится к SPI Flash, у платы кварц 48 МГц.
Полный образ до теста и файл SHA-256 находятся в `backup`. Хранить их локально
и не включать в публикации. Восстановление образа перезапишет всю флеш.

Справка — [UART Arduino-ESP32](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/serial.html),
[esptool для ESP32-C5](https://docs.espressif.com/projects/esptool/en/latest/esp32c5/esptool/basic-commands.html)
и [протокол u-blox 6](https://content.u-blox.com/sites/default/files/products/documents/u-blox6_ReceiverDescrProtSpec_%28GPS.G6-SW-10018%29_Public.pdf#page=63).
