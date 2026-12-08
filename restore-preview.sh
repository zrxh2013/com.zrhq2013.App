#!/usr/bin/env bash
set -euo pipefail
cd /workspace
if [ ! -f /workspace/preview/index.html ] || [ ! -f /workspace/preview/assets/app.js ]; then
  if [ -f /workspace/preview-backup.tar.gz ]; then
    tar -xzf /workspace/preview-backup.tar.gz -C /workspace
    echo "[restore] preview recovered from backup"
  else
    echo "[restore] ERROR: backup missing" >&2; exit 1
  fi
fi
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "[restore] 8899 already listening"
else
  cd /workspace/preview
  setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 > /tmp/preview-server.log 2>&1 < /dev/null &
  sleep 1.5
fi
ss -ltn | grep 8899
curl -sI http://localhost:8899 | head -1
