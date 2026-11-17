#!/usr/bin/env bash
# 安装看山 nginx 站点（独立子域名，不动本机其他站点）。
# 用法（root）：
#   bash deploy/china/install-nginx.sh http <域名>   # 第一阶段：只开 80，签证书用
#   bash deploy/china/install-nginx.sh full <域名>   # 第二阶段：完整 443 + 反代（证书必须已存在）
#   bash deploy/china/install-nginx.sh rollback      # 回滚：停用本站点并恢复最近一次备份
# 安全措施：写配置前备份 /etc/nginx，nginx -t 失败自动回滚，全程不重启其他服务。
set -euo pipefail

NGX=/etc/nginx
AVAIL="$NGX/sites-available"
ENABLED="$NGX/sites-enabled"
BACKUP_ROOT=/var/backups/kanshan-nginx
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
UPSTREAM=${KANSHAN_UPSTREAM:-127.0.0.1:8790}
NAME=kanshan-site

[ "$(id -u)" = 0 ] || { echo "需要 root 执行" >&2; exit 1; }

stamp() { date +%Y%m%d-%H%M%S; }

backup() {
  local dir="$BACKUP_ROOT/$(stamp)"
  install -d -m 700 "$dir"
  cp -a "$AVAIL" "$dir/sites-available"
  cp -a "$ENABLED" "$dir/sites-enabled"
  cp -a "$NGX/nginx.conf" "$dir/nginx.conf"
  echo "$dir"
}

reload_or_rollback() {
  local bdir="$1"
  if nginx -t 2>/tmp/kanshan-nginx-test.err; then
    systemctl reload nginx
    echo "nginx 配置通过校验并已 reload"
  else
    echo "nginx -t 失败，回滚：" >&2
    cat /tmp/kanshan-nginx-test.err >&2
    rm -rf "$AVAIL" "$ENABLED"
    cp -a "$bdir/sites-available" "$AVAIL"
    cp -a "$bdir/sites-enabled" "$ENABLED"
    cp -a "$bdir/nginx.conf" "$NGX/nginx.conf"
    nginx -t && systemctl reload nginx
    echo "已回滚到 $bdir" >&2
    exit 1
  fi
}

case "${1:-}" in
  http|full)
    domain=${2:?需要域名，例如 kanshan.example.com}
    [[ $domain =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || { echo "域名格式不对" >&2; exit 1; }

    if [ "$1" = full ] && [ ! -f "/etc/letsencrypt/live/$domain/fullchain.pem" ]; then
      echo "证书不存在：/etc/letsencrypt/live/$domain/fullchain.pem。先签发证书再执行 full。" >&2
      exit 1
    fi

    src="$APP_DIR/deploy/china/nginx/kanshan-$1.conf.template"
    [ -f "$src" ] || { echo "缺少模板 $src" >&2; exit 1; }

    bdir=$(backup)
    echo "已备份 nginx 配置到 $bdir"

    # 每个域名一份独立站点文件，切换域名时旧文件不会被复用
    NAME="kanshan-$domain"
    src="$APP_DIR/deploy/china/nginx/kanshan-$1.conf.template"
    [ -f "$src" ] || { echo "缺少模板 $src" >&2; exit 1; }

    sed -e "s/__DOMAIN__/$domain/g" -e "s/__UPSTREAM__/$UPSTREAM/g" "$src" > "$AVAIL/$NAME.conf"
    chmod 644 "$AVAIL/$NAME.conf"
    ln -sfn "$AVAIL/$NAME.conf" "$ENABLED/$NAME.conf"

    reload_or_rollback "$bdir"
    echo "已安装 $1 阶段配置：$domain（上游 $UPSTREAM，站点文件 $AVAIL/$NAME.conf）"
    ;;

  rollback)
    bdir=$(ls -dt "$BACKUP_ROOT"/* 2>/dev/null | head -1)
    [ -n "$bdir" ] || { echo "没有可用备份" >&2; exit 1; }
    rm -f "$ENABLED"/kanshan-*.conf
    cp -a "$bdir/sites-enabled/." "$ENABLED/"
    nginx -t && systemctl reload nginx
    echo "已回滚并重新加载（备份 $bdir）"
    ;;

  *)
    sed -n '2,9p' "$0"; exit 1 ;;
esac
