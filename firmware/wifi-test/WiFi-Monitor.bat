@echo off
setlocal
chcp 65001 >nul
set "PORT=COM5"
title Demiurg - Wi-Fi Monitor - %PORT%
set "PYTHON_EXE=%LOCALAPPDATA%\Demiurg\esp32-tools\venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
    echo Не найден Python для Demiurg в папке "%LOCALAPPDATA%\Demiurg\esp32-tools".
    pause
    exit /b 1
)
echo Wi-Fi на %PORT%, 115200 бод. Дождитесь окончания сканирования.
echo Для выхода нажмите Ctrl+] в английской раскладке.
"%PYTHON_EXE%" -m serial.tools.miniterm %PORT% 115200
if errorlevel 1 (
    echo Проверьте подключение к UART, номер %PORT% и закройте другие мониторы порта.
    pause
    exit /b 1
)
