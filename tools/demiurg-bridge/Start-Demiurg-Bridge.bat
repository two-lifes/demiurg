@echo off
setlocal
set "PORT=auto"
set "BAUD=921600"
set "PY=%LOCALAPPDATA%\Demiurg\esp32-tools\venv\Scripts\python.exe"

if not exist "%PY%" (
  echo Local Python venv not found at %PY%
  pause
  exit /b 1
)

"%PY%" "%~dp0bridge.py" --port %PORT% --baud %BAUD%
pause
