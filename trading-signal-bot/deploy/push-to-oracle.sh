#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: bash deploy/push-to-oracle.sh <server-ip> [ssh-user]"
  exit 1
fi

HOST="$1"
USER_NAME="${2:-ubuntu}"
KEY="${ORACLE_SSH_KEY:-$HOME/.ssh/oracle_trading_bot}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [[ ! -f "$KEY" ]]; then
  echo "SSH key not found: $KEY"
  exit 1
fi
if [[ ! -f "$ROOT/.env" ]]; then
  echo "Missing $ROOT/.env"
  exit 1
fi

SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new)
RSYNC_SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new"

"${SSH[@]}" "$USER_NAME@$HOST" "sudo mkdir -p /opt/trading-signal-bot && sudo chown -R $USER_NAME:$USER_NAME /opt/trading-signal-bot"
rsync -az --delete \
  --exclude '.venv/' \
  --exclude 'data/' \
  --exclude '__pycache__/' \
  --exclude '.pytest_cache/' \
  -e "$RSYNC_SSH" \
  "$ROOT/" "$USER_NAME@$HOST:/opt/trading-signal-bot/"
"${SSH[@]}" "$USER_NAME@$HOST" "sudo bash /opt/trading-signal-bot/deploy/oracle-setup.sh"
