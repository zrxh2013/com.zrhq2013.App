#!/usr/bin/env bash
# 幂等启动 8899 预览服务（先检测端口，避免重复启动）
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=8899

if curl -s -o /dev/null -m 3 "http://localhost:${PORT}/"; then
  echo "already running: http://localhost:${PORT}"
  exit 0
fi

cd "$DIR"
setsid nohup python3 "$DIR/server.py" > /tmp/preview-server.log 2>&1 < /dev/null &

for i in $(seq 1 30); do
  if curl -s -o /dev/null -m 2 "http://localhost:${PORT}/"; then
    echo "started: http://localhost:${PORT}"
    exit 0
  fi
  sleep 0.5
done

echo "failed to start; see /tmp/preview-server.log" >&2
tail -20 /tmp/preview-server.log >&2 || true
exit 1