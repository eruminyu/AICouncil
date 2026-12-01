#!/usr/bin/env bash
# AICouncil Linux / macOS launcher
# Usage:
#   ./start-council.sh                # Local + automatic Tailscale-only listener (100.x.x.x + token auth, LAN not exposed)
#   ./start-council.sh --local-only   # Strictly 127.0.0.1 only (disable Tailscale listener)
#   ./start-council.sh --remote       # Bind all interfaces (0.0.0.0 + token auth)
#   PORT=4000 ./start-council.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "[AICouncil] Node.js v20+ is required but was not found in PATH."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[AICouncil] Installing dependencies..."
  npm install
fi

if [ ! -f "dist/server/server/index.js" ] || [ ! -f "dist/web/index.html" ]; then
  echo "[AICouncil] Building project..."
  npm run build
fi

echo "[AICouncil] Starting server..."
exec node dist/server/server/index.js "$@"
