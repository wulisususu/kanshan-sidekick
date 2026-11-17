#!/usr/bin/env bash
# 健康检查 + 看门狗：连续 3 次健康检查失败则重启 kanshan-backend（由 systemd timer 每分钟调用）。
# 只读判断，不改配置；失败时把最近日志摘要写进 journal。
set -uo pipefail
PORT=${PORT:-8790}
STATE=/var/lib/kanshan/.health-fail-count
mkdir -p "$(dirname "$STATE")" 2>/dev/null || true

if curl -fsS --noproxy '*' -m 5 -o /dev/null "http://127.0.0.1:${PORT}/api/v1/health"; then
  echo 0 > "$STATE" 2>/dev/null || true
  exit 0
fi

count=$(cat "$STATE" 2>/dev/null || echo 0)
count=$((count + 1))
echo "$count" > "$STATE" 2>/dev/null || true
echo "健康检查失败（连续 ${count} 次）：http://127.0.0.1:${PORT}/api/v1/health" >&2

if [ "$count" -ge 3 ]; then
  echo "连续 3 次失败，重启 kanshan-backend.service" >&2
  systemctl restart kanshan-backend.service
  echo 0 > "$STATE" 2>/dev/null || true
fi
exit 1
