@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 goto :NO_NODE

if not exist "node_modules" goto :DO_INSTALL
goto :CHECK_BUILD

:DO_INSTALL
echo [AICouncil] Installing dependencies for the first time...
call npm install
if errorlevel 1 goto :INSTALL_FAIL

:CHECK_BUILD
if not exist "dist\server\server\index.js" goto :DO_BUILD
goto :CHECK_SERVER

:DO_BUILD
echo [AICouncil] Building project for the first time...
call npm run build
if errorlevel 1 goto :BUILD_FAIL

:CHECK_SERVER
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3847/api/health -TimeoutSec 1) | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto :ALREADY_RUNNING

echo [AICouncil] Starting local server on http://127.0.0.1:3847 ...
start "AICouncil Server" /min cmd /c "cd /d ""%~dp0"" && node dist\server\server\index.js"
timeout /t 2 /nobreak >nul
goto :OPEN_APP

:ALREADY_RUNNING
echo [AICouncil] Server is already running on http://127.0.0.1:3847

:OPEN_APP
echo [AICouncil] Opening desktop app window...
where msedge >nul 2>&1
if errorlevel 1 goto :OPEN_BROWSER
start "" msedge --app=http://127.0.0.1:3847 --window-size=1420,900
goto :EOF

:OPEN_BROWSER
start "" http://127.0.0.1:3847
goto :EOF

:NO_NODE
echo [AICouncil] Node.js v20+ is required but was not found in PATH.
echo [AICouncil] Please install Node.js from https://nodejs.org/ and try again.
pause
exit /b 1

:INSTALL_FAIL
echo [AICouncil] npm install failed.
pause
exit /b 1

:BUILD_FAIL
echo [AICouncil] Build failed.
pause
exit /b 1
