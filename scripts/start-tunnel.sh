#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-3080}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "Starting OmniDesk Signaling & Web Server on http://localhost:${PORT} ..."
(cd "${REPO_ROOT}/server" && PORT="${PORT}" node server.js) &
SERVER_PID=$!
trap 'kill "${SERVER_PID}" 2>/dev/null || true' EXIT

sleep 2

if ! command -v cloudflared >/dev/null 2>&1; then
  echo ""
  echo "cloudflared is not installed."
  echo "  macOS:  brew install cloudflared"
  echo "  Ubuntu: sudo apt install cloudflared (or download from Cloudflare GitHub releases)"
  echo "Local server is running at http://localhost:${PORT}"
  wait "${SERVER_PID}"
  exit 0
fi

echo ""
echo "Opening free Cloudflare Quick Tunnel (share the https://...trycloudflare.com URL)..."
cloudflared tunnel --url "http://localhost:${PORT}"
