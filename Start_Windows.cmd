@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel% EQU 0 (
  start "" powershell -NoProfile -Command "Start-Sleep -Milliseconds 850; Start-Process 'http://127.0.0.1:8080'"
  node tools\serve.mjs
  pause
  exit /b
)
where py >nul 2>nul
if %errorlevel% EQU 0 (
  start "" powershell -NoProfile -Command "Start-Sleep -Milliseconds 850; Start-Process 'http://127.0.0.1:8080'"
  py -m http.server 8080 --bind 127.0.0.1 --directory site
  pause
  exit /b
)
where python >nul 2>nul
if %errorlevel% EQU 0 (
  start "" powershell -NoProfile -Command "Start-Sleep -Milliseconds 850; Start-Process 'http://127.0.0.1:8080'"
  python -m http.server 8080 --bind 127.0.0.1 --directory site
  pause
  exit /b
)
echo Install Node.js or Python 3, then run Start_Windows.cmd again.
pause
