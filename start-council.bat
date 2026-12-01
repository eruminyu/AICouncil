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
goto :START_SERVER

:DO_BUILD
echo [AICouncil] Building project for the first time...
call npm run build
if errorlevel 1 goto :BUILD_FAIL

:START_SERVER
echo [AICouncil] Starting server on http://127.0.0.1:3847 ...
start "" http://127.0.0.1:3847
node dist\server\server\index.js %*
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
