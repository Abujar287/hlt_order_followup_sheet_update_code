@echo off
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed on this PC.
  echo Install Node.js LTS from https://nodejs.org/ OR run:
  echo   pip install selenium ^&^& python python_backend\run_local.py
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies ^(first run only^)...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

echo Starting Metabase Downloader on http://localhost:3000 ...
start "" cmd /c "timeout /t 4 /nobreak >nul && start http://localhost:3000"
call npm run dev
if errorlevel 1 (
  echo Server stopped with an error.
  pause
)
