@echo off
cd /d "%~dp0"
python -c "import psutil" >nul 2>&1
if errorlevel 1 (
    python -m pip install "psutil>=5.9,<8"
    if errorlevel 1 exit /b 1
)
python read_cpu_temperature.py --ensure-watch
if exist "%LOCALAPPDATA%\LX04-Windows\status-screen\enabled" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0android-lockscreen\Connect-StatusScreen.ps1" -StartWatch
)
python windows_host.py --open
if errorlevel 1 pause
