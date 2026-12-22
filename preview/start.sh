#!/bin/bash
# 小笔记预览服务（固定 8899 端口，幂等）
cd "$(dirname "$0")" || exit 1

if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "8899 already listening"
else
  setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 \
    > /tmp/preview-server.log 2>&1 < /dev/null &
  echo "started, pid $!"
fi

sleep 1
ss -ltn | grep 8899
curl -sI http://localhost:8899 | head -1
