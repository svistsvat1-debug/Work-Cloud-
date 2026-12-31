#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."
mkdir -p data
heartbeat="data/bot.heartbeat"
pidfile="data/bot.pid"

while true; do
  rm -f "$heartbeat"
  python3 -m trading_bot bot &
  pid=$!
  echo "$pid" > "$pidfile"
  started=$(date +%s)
  while kill -0 "$pid" 2>/dev/null; do
    sleep 10
    now=$(date +%s)
    if [[ -f "$heartbeat" ]]; then
      age=$(( now - $(stat -c %Y "$heartbeat") ))
      if (( age > 40 )); then
        echo "$(date -u +'%F %T') heartbeat stale ${age}s, restarting bot"
        kill -TERM "$pid" 2>/dev/null || true
        sleep 2
        kill -KILL "$pid" 2>/dev/null || true
        break
      fi
    elif (( now - started > 40 )); then
      echo "$(date -u +'%F %T') heartbeat missing, restarting bot"
      kill -TERM "$pid" 2>/dev/null || true
      sleep 2
      kill -KILL "$pid" 2>/dev/null || true
      break
    fi
  done
  wait "$pid" 2>/dev/null || true
  sleep 2
done
