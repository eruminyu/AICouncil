@echo off
setlocal
cd /d "%~dp0"
echo [AICouncil] Starting in Tailscale-focused remote mode (127.0.0.1 + Tailscale 100.x.x.x)...
echo [AICouncil] Note: Normal start-council.bat / start-council-app.bat also auto-binds Tailscale securely.
echo [AICouncil] Pass --remote to bind all LAN interfaces (0.0.0.0) if needed.
call start-council.bat --tailscale %*
