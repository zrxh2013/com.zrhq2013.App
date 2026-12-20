#!/usr/bin/env bash
# 幂等启动 8899 预览服务：先检测端口，已监听则直接退出
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "8899 already listening"
  exit 0
fi
cd /workspace/preview || exit 1
setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 \
  > /tmp/preview-server.log 2>&1 < /dev/null &
echo "preview server starting on 8899"
