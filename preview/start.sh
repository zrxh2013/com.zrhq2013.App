#!/usr/bin/env bash
# 预览服务启动脚本：幂等，端口固定 8899
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "8899 already listening"
  exit 0
fi
cd "$(dirname "$0")"
setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 \
  > /tmp/preview-server.log 2>&1 < /dev/null &
echo "started"
