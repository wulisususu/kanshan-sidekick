#!/usr/bin/env bash
# 体验码管理（包一层 deploy/access/codes.sh，把文件固定到 /etc/kanshan 并修正权限）。
# 用法（root）：
#   bash deploy/china/access-code.sh add judge-01   # 生成并显示一次，转发给对应评委
#   bash deploy/china/access-code.sh list           # 只看标签
#   bash deploy/china/access-code.sh remove judge-01
# 改动后需要 systemctl restart kanshan-backend 才生效（停用的体验码重启后其会话立即失效）。
set -euo pipefail
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
file=/etc/kanshan/access-codes.env
user=${KANSHAN_USER:-kanshan}

case "${1:-}" in add|list|remove) ;; *) sed -n '2,7p' "$0"; exit 1 ;; esac

install -d -m 750 -o root -g "$user" "$(dirname "$file")"
KANSHAN_ACCESS_ENV="$file" bash "$APP_DIR/deploy/access/codes.sh" "$@"
if [ -f "$file" ]; then
  chown "root:$user" "$file"
  chmod 640 "$file"
fi
echo "提示：restart 后生效 —— systemctl restart kanshan-backend"
