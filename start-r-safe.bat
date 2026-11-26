@echo off
rem R-SAFE launcher for Windows. Double-click this file, or run it from Command Prompt.
rem It starts a local web server in this folder and opens the dashboard. Close the server window to stop it.
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (set PY=python) else (set PY=py)
start "R-SAFE local server (close this window to stop)" cmd /k %PY% -m http.server 8000
timeout /t 2 /nobreak >nul
start "" http://localhost:8000/dashboard.html
