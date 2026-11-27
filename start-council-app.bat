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

powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3847/api/health -TimeoutSec 1) | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  echo [AICouncil] Starting local server on http://127.0.0.1:3847 ...
  start "AICouncil Server" /min cmd /c "cd /d ""%~dp0"" && node dist\server\server\index.js"
  timeout /t 2 /nobreak >nul
) else (
  echo [AICouncil] Server is already running on http://127.0.0.1:3847
)

echo [AICouncil] Opening desktop app window...
where msedge >nul 2>&1
if %errorlevel%==0 (
  start "" msedge --app=http://127.0.0.1:3847 --window-size=1420,900
) else (
  start "" http://127.0.0.1:3847
)
