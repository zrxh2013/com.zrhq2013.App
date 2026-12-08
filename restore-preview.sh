#!/usr/bin/env bash
# 一键恢复 /workspace/preview 并拉起 8899 预览服务（幂等）
set -euo pipefail
cd /workspace

# 1. 目录缺失或不完整时，从持久备份解压恢复
if [ ! -f /workspace/preview/index.html ] || [ ! -f /workspace/preview/assets/app.js ]; then
  if [ -f /workspace/preview-backup.tar.gz ]; then
    tar -xzf /workspace/preview-backup.tar.gz -C /workspace
    echo "[restore] preview files recovered from backup"
  else
    echo "[restore] ERROR: /workspace/preview-backup.tar.gz missing" >&2
    exit 1
  fi
fi

# 2. 已在监听则不重复启动
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "[restore] 8899 already listening"
else
  cd /workspace/preview
  setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 \
    > /tmp/preview-server.log 2>&1 < /dev/null &
  sleep 1.5
fi

# 3. 客观验证
ss -ltn | grep 8899
curl -sI http://localhost:8899 | head -1
