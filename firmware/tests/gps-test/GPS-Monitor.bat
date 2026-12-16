@echo off
setlocal
chcp 65001 >nul
title Demiurg - GPS Monitor - COM5
set "PYTHON_EXE=%LOCALAPPDATA%\Demiurg\esp32-tools\venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
    echo Не найден Python для Demiurg в папке "%LOCALAPPDATA%\Demiurg\esp32-tools".
    pause
    exit /b 1
)
echo GPS на COM5, 115200 бод. Для выхода нажмите Ctrl+] в английской раскладке.
"%PYTHON_EXE%" -m serial.tools.miniterm COM5 115200
if errorlevel 1 (
    echo Проверьте подключение ESP32 к UART и закройте другие программы, занявшие COM5.
    pause
    exit /b 1
)
