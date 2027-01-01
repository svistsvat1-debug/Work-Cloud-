#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/trading-signal-bot
SERVICE_SRC="$APP_DIR/deploy/trading-signal-bot.service"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy/oracle-setup.sh"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y python3 python3-venv python3-pip

if [[ ! -d "$APP_DIR/.venv" ]]; then
  python3 -m venv "$APP_DIR/.venv"
fi
"$APP_DIR/.venv/bin/pip" install --upgrade pip
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt"

# The supervisor calls python3; point it at the virtualenv interpreter.
sed -i 's|python3 -m trading_bot bot|/opt/trading-signal-bot/.venv/bin/python -m trading_bot bot|' "$APP_DIR/scripts/run_bot.sh"

install -m 644 "$SERVICE_SRC" /etc/systemd/system/trading-signal-bot.service
chown -R ubuntu:ubuntu "$APP_DIR"
systemctl daemon-reload
systemctl enable --now trading-signal-bot.service
systemctl --no-pager --full status trading-signal-bot.service
