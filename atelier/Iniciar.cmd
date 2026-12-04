@echo off
cd /d "%~dp0"
if exist "%~dp0instancia.local.cmd" call "%~dp0instancia.local.cmd"
if not exist ".venv\Scripts\python.exe" (
    if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" (
        "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" -m venv .venv
    ) else (
        python -m venv .venv
    )
    if errorlevel 1 goto erro
)
".venv\Scripts\python.exe" -c "import flask, mcp, PIL, av, faster_whisper, imageio_ffmpeg" >nul 2>&1
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto erro
)
if not defined ATELIER_PORT set "ATELIER_PORT=8765"
echo Abra http://127.0.0.1:%ATELIER_PORT% no Brave.
".venv\Scripts\python.exe" app.py
if errorlevel 1 goto erro
exit /b
:erro
pause
