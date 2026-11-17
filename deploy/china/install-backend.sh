#!/usr/bin/env bash
# 安装 / 更新看山后端（中国服务器，/opt 部署）。幂等：可重复执行。
# 用法（root）：
#   bash deploy/china/install-backend.sh            # 安装依赖 + 构建 + 装 systemd 并重启
#   bash deploy/china/install-backend.sh --no-build  # 只更新服务定义（已有 dist）
# 不做的事：不写任何密钥；密钥由 deploy/china/set-secrets.sh 录入到 /etc/kanshan/。
set -euo pipefail

APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
SERVICE_USER=${KANSHAN_USER:-kanshan}
PORT=${PORT:-8790}
BUILD=1
[ "${1:-}" = "--no-build" ] && BUILD=0

[ "$(id -u)" = 0 ] || { echo "需要 root 执行" >&2; exit 1; }

echo "== 账户与目录 =="
id "$SERVICE_USER" >/dev/null 2>&1 || useradd -r -m -d /var/lib/kanshan -s /usr/sbin/nologin "$SERVICE_USER"
install -d -m 750 -o root -g "$SERVICE_USER" /etc/kanshan
install -d -m 750 -o "$SERVICE_USER" -g "$SERVICE_USER" /var/lib/kanshan
chown -R "$SERVICE_USER:$SERVICE_USER" /var/lib/kanshan

echo "== 依赖与构建 =="
cd "$APP_DIR/backend"
if [ ! -x "$(command -v node)" ]; then echo "缺少 node" >&2; exit 1; fi
node -e 'const [maj,min]=process.versions.node.split(".").map(Number); if(maj<22||(maj===22&&min<13)){console.error("需要 Node >= 22.13，当前 "+process.version);process.exit(1)}'
if [ "$BUILD" = 1 ]; then
  npm ci --no-audit --no-fund
  npm run build
else
  [ -f dist/index.js ] || { echo "缺少 dist/index.js，去掉 --no-build 重新执行" >&2; exit 1; }
fi

echo "== 服务定义 =="
chmod 755 "$APP_DIR/deploy/china/run-backend.sh" "$APP_DIR/deploy/china/healthcheck.sh"
install -m 644 "$APP_DIR/deploy/china/kanshan-backend.service" /etc/systemd/system/kanshan-backend.service
install -m 755 "$APP_DIR/deploy/china/healthcheck.sh" /usr/local/bin/kanshan-healthcheck
install -m 644 "$APP_DIR/deploy/china/kanshan-healthcheck.service" /etc/systemd/system/kanshan-healthcheck.service
install -m 644 "$APP_DIR/deploy/china/kanshan-healthcheck.timer" /etc/systemd/system/kanshan-healthcheck.timer
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
systemctl daemon-reload
systemctl enable --now kanshan-backend.service
systemctl enable --now kanshan-healthcheck.timer

echo "== 等待就绪 =="
for _ in $(seq 1 40); do
  curl -fsS --noproxy '*' -m 2 "http://127.0.0.1:${PORT}/api/v1/health" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sS --noproxy '*' -m 5 "http://127.0.0.1:${PORT}/api/v1/health" | head -c 300; echo
echo "-- 启动摘要（不含密钥值）--"
journalctl -u kanshan-backend -n 40 --no-pager -o cat | grep -oE '"(zhihuOAuth|accessCodes|zhihu|deepseek)":"[^"]*"' | sort -u | head -10 || true
systemctl is-active kanshan-backend.service
