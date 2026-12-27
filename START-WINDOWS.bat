@echo off
title PulseDeck Desktop Launcher
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Please install Node.js 22 LTS from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies (first-time setup)...
  call npm install
  if errorlevel 1 (
    echo npm install failed. Check the error above.
    pause
    exit /b 1
  )
)

echo Checking Chromium browser runtime...
call npx playwright install chromium

set BROWSER_HEADLESS=false
echo Starting PulseDeck at http://localhost:3000 ...
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000"
call npm run dev
pause
