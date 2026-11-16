#!/usr/bin/env bash
# 自动部署：轮询 GitHub 上的开发分支，有新提交就部署（等价于 push 触发，延迟 ≤ 1 分钟）。
# 为什么不用 GitHub Actions：这台服务器的 PAT 没有 workflow scope，无法推送 .github/workflows；
# 轮询方式不需要 webhook、不需要对外开放端口、也不依赖入站连通性。
# 由 kanshan-autodeploy.timer 每分钟调用（或手动：systemctl start kanshan-autodeploy.service）。
set -uo pipefail

REPO=${KANSHAN_REPO:-wulisususu/kanshan-sidekick}
BRANCH=${KANSHAN_BRANCH:-codex/competition-development-plan}
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
STATE_DIR=${KANSHAN_STATE_DIR:-/var/lib/kanshan/autodeploy}
TOKEN_FILE=${KANSHAN_TOKEN_FILE:-/etc/kanshan/github-token}
MAX_FAILS=3
LOCK=/run/kanshan-autodeploy.lock

[ "$(id -u)" = 0 ] || { echo "需要 root" >&2; exit 1; }
mkdir -p "$STATE_DIR"
# 同一时间只允许一个部署
exec 9>"$LOCK" || exit 1
flock -n 9 || { echo "已有部署在进行，跳过本次"; exit 0; }

[ -r "$TOKEN_FILE" ] || { echo "缺少 $TOKEN_FILE" >&2; exit 1; }
TOKEN=$(tr -d '\r\n' < "$TOKEN_FILE")

sha=$(curl -fsS -m 30 -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/branches/$BRANCH" 2>/dev/null \
  | sed -n 's/.*"sha"[[:space:]]*:[[:space:]]*"\([0-9a-f]\{40\}\)".*/\1/p' | head -1)
if [ -z "$sha" ]; then echo "拿不到远端分支 $BRANCH 的提交（网络或令牌问题），本次跳过"; exit 0; fi

deployed=$(cat "$APP_DIR/.deployed-commit" 2>/dev/null | tr -d '[:space:]')
if [ "$sha" = "$deployed" ]; then exit 0; fi

fail_file="$STATE_DIR/failed-$sha"
fails=$(cat "$fail_file" 2>/dev/null || echo 0)
if [ "$fails" -ge "$MAX_FAILS" ]; then
  echo "提交 $sha 已连续失败 $fails 次，停止自动重试（推送新提交后会自动恢复）"
  exit 0
fi

echo "发现新提交：${sha:0:7}（当前线上 ${deployed:0:7}），开始部署"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if ! curl -fsSL -m 300 -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/tarball/$sha" -o "$tmp/src.tgz"; then
  echo "下载源码包失败" >&2
  echo $((fails + 1)) > "$fail_file"
  exit 1
fi
mkdir -p "$tmp/src"
tar xzf "$tmp/src.tgz" -C "$tmp/src" --strip-components=1 || { echo "解包失败" >&2; exit 1; }

if bash "$tmp/src/deploy/china/deploy-from-ci.sh" "$tmp/src" "$sha"; then
  rm -f "$STATE_DIR"/failed-*
  echo "部署完成：$sha"
else
  echo $((fails + 1)) > "$fail_file"
  echo "部署失败（第 $((fails + 1)) 次），线上已回滚" >&2
  exit 1
fi
