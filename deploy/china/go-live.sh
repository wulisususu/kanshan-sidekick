#!/usr/bin/env bash
# 一条命令完成公网 HTTPS 上线：先装 80 阶段站点 → 签证书 → 换完整 443 配置 → 外部检查。
# 前提：DNS 已把 <域名> 指向本机（Cloudflare 关橙云），且域名已备案（境内机器 80 端口会被未备案拦截）。
# 用法（root）：bash deploy/china/go-live.sh kanshan.wulisu.icu [邮箱]
set -euo pipefail
DOMAIN=${1:?需要域名，例如 kanshan.wulisu.icu}
EMAIL=${2:-}
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}

[ "$(id -u)" = 0 ] || { echo "需要 root 执行" >&2; exit 1; }

echo "== 1/4 检查 DNS 是否已指向本机 =="
ip=$(curl -fsS -m 8 https://api.ipify.org 2>/dev/null || echo "")
resolved=$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1)
echo "本机公网：${ip:-未知}　$DOMAIN → ${resolved:-未解析}"
[ -n "$resolved" ] || { echo "DNS 还没解析到任何地址；先在 Cloudflare 追加 A 记录（DNS only）。" >&2; exit 1; }
[ "$resolved" = "$ip" ] || echo "提示：解析地址与本机公网 IP 不同，签名验证可能失败。"

echo "== 2/4 安装 80 阶段站点 =="
bash "$APP_DIR/deploy/china/install-nginx.sh" http "$DOMAIN"

echo "== 3/4 申请证书 =="
if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  echo "证书已存在，跳过签发"
else
  if [ -n "$EMAIL" ]; then
    certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --keep-until-expiring
  else
    certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring
  fi
fi

echo "== 4/4 切换完整配置并自检 =="
bash "$APP_DIR/deploy/china/install-nginx.sh" full "$DOMAIN"
bash "$APP_DIR/deploy/oauth/check-public.sh" "https://$DOMAIN"
echo
echo "上线完成：https://$DOMAIN/api/v1/health"
echo "桌面端：KANSHAN_API_MODE=http KANSHAN_API_BASE=https://$DOMAIN"
