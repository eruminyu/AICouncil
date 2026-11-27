@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [AICouncil] Node.js (v20+) is required but was not found in PATH.
  echo [AICouncil] Please install Node.js from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [AICouncil] Installing dependencies for the first time...
  call npm install
  if errorlevel 1 (
    echo [AICouncil] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist\server\server\index.js" (
  echo [AICouncil] Building project for the first time...
  call npm run build
  if errorlevel 1 (
    echo [AICouncil] Build failed.
    pause
    exit /b 1
  )
)

echo [AICouncil] Starting local server on http://127.0.0.1:3847 ...
start "" http://127.0.0.1:3847
node dist\server\server\index.js
