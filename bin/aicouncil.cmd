@echo off
rem AICouncil CLI launcher. Keep this file ASCII-only: cmd.exe reads it in the OEM code page.
rem It runs the built output (dist). Run "npm run build" first, and again after changing sources.
setlocal
set "CLI=%~dp0..\dist\server\server\cli.js"
if not exist "%CLI%" (
  echo AICouncil is not built yet. Run "npm run build" in "%~dp0.." first. 1>&2
  exit /b 1
)
node "%CLI%" %*
