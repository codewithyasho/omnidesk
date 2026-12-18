#!/usr/bin/env bash
set -euo pipefail

# Run this on your friend's MacBook (or Linux PC) to launch OmniDesk Desktop immediately:
# Usage: bash scripts/install-mac-friend.sh [SERVER_URL]

SERVER_URL="${1:-http://localhost:3080}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  if [[ "$(uname)" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
    echo "Installing Node.js via Homebrew..."
    brew install node
  else
    echo "Please install Node.js LTS from https://nodejs.org and re-run this script."
    exit 1
  fi
fi

echo "Installing OmniDesk Desktop dependencies..."
npm install --prefix "${REPO_ROOT}/desktop"
node "${REPO_ROOT}/scripts/ensure-electron.js"

echo "Starting OmniDesk Desktop connected to ${SERVER_URL} ..."
OMNIDESK_SERVER="${SERVER_URL}" npm start --prefix "${REPO_ROOT}/desktop"
