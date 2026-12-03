#!/usr/bin/env bash
# CI 部署入口：把 GitHub Actions 检出目录同步到 /opt/kanshan-sidekick 并把服务切过去。
# 用法（root）：bash deploy/china/deploy-from-ci.sh <检出目录> [提交 SHA]
# 行为：
#   1. 先给当前线上代码打快照（/var/backups/kanshan-deploy/pre-<时间>.tar.gz，保留最近 5 份）
#   2. rsync 覆盖 /opt（保留 node_modules / dist，避免每次重新装依赖）
#   3. npm ci + build，重启服务，等健康检查
#   4. 健康检查失败 → 自动回滚到快照并重新构建、重启，然后以非 0 退出（让 CI 标红）
set -euo pipefail

SRC=${1:?需要检出目录}
SHA=${2:-unknown}
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
SERVICE=${KANSHAN_SERVICE:-kanshan-backend}
PORT=${PORT:-8790}
BK=/var/backups/kanshan-deploy
TS=$(date +%Y%m%d-%H%M%S)
SNAP="$BK/pre-$TS.tar.gz"

[ "$(id -u)" = 0 ] || { echo "需要 root 执行" >&2; exit 1; }
[ -f "$SRC/backend/package.json" ] || { echo "$SRC 不像项目目录" >&2; exit 1; }

mkdir -p "$BK"

echo "== 1/6 快照当前线上代码 =="
tar czf "$SNAP" -C "$APP_DIR" --exclude=node_modules --exclude=dist .
echo "快照：$SNAP（$(du -h "$SNAP" | cut -f1)）"

rollback() {
  echo "== 回滚到 $SNAP ==" >&2
  local tmp
  tmp=$(mktemp -d)
  tar xzf "$SNAP" -C "$tmp"
  rsync -a --delete --exclude=node_modules --exclude=dist "$tmp/" "$APP_DIR/"
  rm -rf "$tmp"
  chown -R kanshan:kanshan "$APP_DIR" 2>/dev/null || true
  ( cd "$APP_DIR/backend" && npm run build >/dev/null 2>&1 || true )
  systemctl restart "$SERVICE" || true
  sleep 3
  curl -fsS --noproxy '*' -m 5 "http://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 \
    && echo "回滚后服务已恢复" || echo "回滚后仍不健康，需要人工介入" >&2
}

echo "== 2/6 校验（不通过就不动线上）=="
cd "$SRC/backend"
if ! npm ci --no-audit --no-fund >/tmp/kanshan-ci-install.log 2>&1; then
  echo "依赖安装失败，见 /tmp/kanshan-ci-install.log" >&2; tail -20 /tmp/kanshan-ci-install.log >&2; exit 1
fi
if ! npm run typecheck >/tmp/kanshan-ci-typecheck.log 2>&1; then
  echo "类型检查失败，线上未变动" >&2; tail -30 /tmp/kanshan-ci-typecheck.log >&2; exit 1
fi
if ! npm test >/tmp/kanshan-ci-test.log 2>&1; then
  echo "测试失败，线上未变动" >&2; grep -E "✗|FAIL|failed|Error" /tmp/kanshan-ci-test.log | head -20 >&2; exit 1
fi
echo "校验通过：$(grep -E "Tests +[0-9]+ passed" /tmp/kanshan-ci-test.log | tail -1)"

echo "== 3/6 同步代码（提交 $SHA）=="
rsync -a --delete --exclude=node_modules --exclude=dist --exclude=data --exclude=.git --exclude=.deployed-commit \
  --filter='-s /backend/test/***' --filter='-s /backend/scripts/fake-upstream.mjs' --filter='-s /backend/scripts/e2e-desktop-client.ts' \
  --include='/backend/' --include='/contracts/' --include='/contracts/openapi.yaml' --filter='-s /contracts/***' \
  --include='/deploy/' --filter='-s /*' \
  "$SRC/" "$APP_DIR/"
chown -R kanshan:kanshan "$APP_DIR"
chmod +x "$APP_DIR"/deploy/china/*.sh "$APP_DIR"/deploy/*.sh 2>/dev/null || true

echo "== 4/6 构建 =="
cd "$APP_DIR/backend"
npm ci --no-audit --no-fund
npm run build

echo "== 5/6 重启服务 =="
systemctl restart "$SERVICE"
for _ in $(seq 1 40); do
  curl -fsS --noproxy '*' -m 2 "http://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 && break
  sleep 0.5
done

echo "== 6/6 健康检查 =="
if ! health=$(curl -fsS --noproxy '*' -m 8 "http://127.0.0.1:$PORT/api/v1/health"); then
  echo "健康检查失败，开始回滚" >&2
  journalctl -u "$SERVICE" -n 30 --no-pager -o cat >&2 || true
  rollback
  exit 1
fi
echo "$health"
case "$health" in
  *'"status":"ok"'*) echo "部署成功：$SHA" ;;
  *) echo "服务已启动但状态为 degraded（上游密钥不全），继续观察" ;;
esac
# 只有健康检查通过才记录已部署提交；失败时不写，轮询端会重试（最多 3 次）
printf '%s\n' "$SHA" > "$APP_DIR/.deployed-commit"

echo "== 清理旧快照（保留最近 5 份）=="
ls -1t "$BK"/pre-*.tar.gz 2>/dev/null | tail -n +6 | xargs -r rm -f
ls -1t "$BK" | head -5
