@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
if exist "%~dp0instancia.local.cmd" call "%~dp0instancia.local.cmd"
if not exist "%~dp0.venv\Scripts\python.exe" (
    echo Execute Iniciar.cmd primeiro para preparar o Atelie.
    pause
    exit /b 1
)
"%~dp0.venv\Scripts\python.exe" "%~dp0admin_local.py" %*
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
