@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "package.json" goto failed
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS from https://nodejs.org/ and reopen this file.
  pause
  exit /b 1
)
if exist "node_modules\.center-ready" goto build
echo Installing app dependencies and Chromium on this PC...
call npm.cmd install --include=dev --no-audit --no-fund
if errorlevel 1 goto failed
call node_modules\.bin\playwright.cmd install chromium
if errorlevel 1 goto failed
echo ready>node_modules\.center-ready
:build
set "CENTER_LOCAL_ONLY=1"
set "BROWSER_HEADLESS=false"
set "PORT=3000"
set "APP_URL=http://localhost:3000"
set "NODE_ENV=production"
call npm.cmd run build
if errorlevel 1 goto failed
echo Keep this window open while using Center. Press Ctrl+C to stop.
start "" /b node -e "let attempts=0;async function check(){try{let r=await fetch('http://127.0.0.1:3000/api/security/status');if(r.ok){await r.json();require('child_process').execFile('cmd.exe',['/c','start','','http://localhost:3000']);return}}catch{}if(++attempts<40)setTimeout(check,500)}check()"
node server.js
if errorlevel 1 goto failed
exit /b 0
:failed
echo Center could not start. Check the error above and make sure the ZIP was extracted.
pause
exit /b 1
