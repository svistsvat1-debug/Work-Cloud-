#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."
mkdir -p data
heartbeat="data/bot.heartbeat"
pidfile="data/bot.pid"
log="data/bot.log"

note() {
  echo "$(date -u +'%F %T') $*" | tee -a "$log"
}

while true; do
  rm -f "$heartbeat"
  python3 -m trading_bot bot &
  pid=$!
  echo "$pid" > "$pidfile"
  started=$(date +%s)
  while kill -0 "$pid" 2>/dev/null; do
    sleep 2
    now=$(date +%s)
    if [[ -f "$heartbeat" ]]; then
      age=$(( now - $(stat -c %Y "$heartbeat") ))
      if (( age > 12 )); then
        note "heartbeat stale ${age}s, restarting bot"
        kill -TERM "$pid" 2>/dev/null || true
        sleep 1
        kill -KILL "$pid" 2>/dev/null || true
        break
      fi
    elif (( now - started > 20 )); then
      note "heartbeat missing, restarting bot"
      kill -TERM "$pid" 2>/dev/null || true
      sleep 1
      kill -KILL "$pid" 2>/dev/null || true
      break
    fi
  done
  wait "$pid" 2>/dev/null || true
  note "bot process stopped, starting again"
  sleep 1
done
