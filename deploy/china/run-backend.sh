#!/usr/bin/env bash
# systemd 启动入口（中国服务器 /opt 部署）。
# 只从本机 600/640 权限的文件加载密钥，密钥不进命令行、不进仓库、不进日志。
# 由 kanshan-backend.service 以非 root 账户 kanshan 执行。
set -euo pipefail

APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
cd "$APP_DIR/backend"

for f in /etc/kanshan/secrets.env /etc/kanshan/access-codes.env /etc/kanshan/zhihu-oauth.env; do
  if [ -r "$f" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$f"
    set +a
  fi
done

export NODE_ENV=${NODE_ENV:-production}
export KANSHAN_MODE=${KANSHAN_MODE:-live}
export HOST=${HOST:-127.0.0.1}
export PORT=${PORT:-8790}
export DATABASE_PATH=${DATABASE_PATH:-/var/lib/kanshan/kanshan.db}
export TRUSTED_PROXIES=${TRUSTED_PROXIES:-127.0.0.1}
export LOG_LEVEL=${LOG_LEVEL:-info}
export BACKGROUND_JOBS=${BACKGROUND_JOBS:-true}
export QUOTA_CALIBRATION_MINUTES=${QUOTA_CALIBRATION_MINUTES:-600}

# 出口代理（可选）：上游需要经代理访问时在 secrets.env 里设置 HTTPS_PROXY 并置 NODE_USE_ENV_PROXY=1。
if [ -n "${HTTPS_PROXY:-}" ] || [ -n "${https_proxy:-}" ]; then
  export NODE_USE_ENV_PROXY=1
fi

exec node dist/index.js
