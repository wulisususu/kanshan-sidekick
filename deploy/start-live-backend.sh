#!/usr/bin/env bash
# 启动（或重启）对外服务的 live 后端：经本机 nginx 反向代理暴露到公网 HTTPS。
# - 密钥只从本机文件 / 系统钥匙串读取：~/.config/kanshan/deepseek.env、~/.config/kanshan/zhihu-oauth.env、zhihu-cli 钥匙串项；
# - 后端只监听 Tailscale 地址，TRUSTED_PROXIES 设为 nginx 连过来的地址，限流按评委真实 IP 计算。
# 用法：bash deploy/start-live-backend.sh            （以运行后端的账户执行）
set -euo pipefail
cd "$(dirname "$0")/../backend"
HOST=${KANSHAN_HOST:-100.64.0.1}
PORT=${KANSHAN_PORT:-8787}
DATA=${KANSHAN_DATA:-$HOME/.local/share/kanshan}
LOG="$DATA/live-backend.log"
mkdir -p "$DATA"

old=$(ss -ltnp | grep "$HOST:$PORT " | grep -o 'pid=[0-9]*' | cut -d= -f2 || true)
if [ -n "$old" ]; then kill $old; for _ in $(seq 1 40); do ss -ltn | grep -q "$HOST:$PORT " || break; sleep 0.25; done; fi

set -a
. "$HOME/.config/kanshan/deepseek.env"
[ -f "$HOME/.config/kanshan/zhihu-oauth.env" ] && . "$HOME/.config/kanshan/zhihu-oauth.env"
# 体验码摘要（可选：默认公开免码；只有设了 REQUIRE_ACCESS_CODE=true 应急收紧时才要求体验码）
[ -f "$HOME/.config/kanshan/access-codes.env" ] && . "$HOME/.config/kanshan/access-codes.env"
set +a
nohup python3 scripts/with-keyring-secret.py -- env \
  NODE_ENV="${KANSHAN_NODE_ENV:-production}" KANSHAN_MODE=live NODE_USE_ENV_PROXY=1 \
  HOST="$HOST" PORT="$PORT" TRUSTED_PROXIES="${KANSHAN_TRUSTED_PROXIES:-$HOST}" \
  LOG_LEVEL=info DATABASE_PATH="$DATA/dev.db" BACKGROUND_JOBS=true QUOTA_CALIBRATION_MINUTES=600 \
  node dist/index.js > "$LOG" 2>&1 &
for _ in $(seq 1 40); do ss -ltn | grep -q "$HOST:$PORT " && break; sleep 0.25; done
curl -s --noproxy '*' "http://$HOST:$PORT/api/v1/health" | head -c 120; echo
grep -o '"zhihuOAuth":"[a-z]*"' "$LOG" | head -1 || true
grep -o '"accessCodes":"[^"]*"' "$LOG" | head -1 || true
grep -o '知乎账号绑定已开启但缺少配置[^"]*' "$LOG" | head -1 || true
