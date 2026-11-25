#!/usr/bin/env bash
# 幂等启动 8899 端口静态预览服务
set -e
cd "$(dirname "$0")"

if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "8899 already listening, skip."
  exit 0
fi

setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 \
  > /tmp/preview-server.log 2>&1 < /dev/null &

sleep 1
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "preview server started at http://localhost:8899"
else
  echo "failed to start, see /tmp/preview-server.log" >&2
  exit 1
fi
