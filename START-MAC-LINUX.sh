#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org/ and try again."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first-time setup)..."
  npm install
fi

echo "Checking Chromium browser runtime..."
npx playwright install chromium

echo "Starting PulseDeck at http://localhost:3000 ..."
(
  sleep 3
  if command -v open >/dev/null 2>&1; then
    open http://localhost:3000
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open http://localhost:3000
  fi
) &

BROWSER_HEADLESS=false npm run dev
