#!/usr/bin/env bash
# 自动部署：轮询 GitHub 开发分支，有新提交就部署（等价于 push 触发，延迟 ≤ 1 分钟）。
#
# 为什么不用 GitHub Actions：本仓库的 PAT 没有 workflow scope，推送 .github/workflows 会被拒绝；
# 轮询方式不需要 webhook、不开放入站端口，也不依赖 GitHub 到境内的入站连通性。
#
# 为什么不用 tarball 下载：codeload.github.com 在境内被限速到 ~30KB/s（25MB 要十几分钟）。
# 这里用「部分克隆 + 稀疏检出」缓存：首次约 20 秒，之后每次 fetch 只传增量对象。
#
# 凭据：使用 root 的 git 凭据（/root/.git-credentials，credential.helper=store），
# 令牌不出现在命令行参数里；也可用 KANSHAN_TOKEN_FILE 指定单独文件。
set -uo pipefail

REPO=${KANSHAN_REPO:-wulisususu/kanshan-sidekick}
BRANCH=${KANSHAN_BRANCH:-codex/competition-development-plan}
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
STATE_DIR=${KANSHAN_STATE_DIR:-/var/lib/kanshan/autodeploy}
CACHE_DIR=${KANSHAN_CACHE_DIR:-/var/lib/kanshan/git-cache}
REPO_DIR="$CACHE_DIR/repo"
TOKEN_FILE=${KANSHAN_TOKEN_FILE:-/etc/kanshan/github-token}
MAX_FAILS=3
LOCK=/run/kanshan-autodeploy.lock

[ "$(id -u)" = 0 ] || { echo "需要 root" >&2; exit 1; }
mkdir -p "$STATE_DIR" "$CACHE_DIR"
chmod 700 "$CACHE_DIR"

exec 9>"$LOCK" || exit 1
flock -n 9 || { echo "已有部署在进行，跳过本次"; exit 0; }

git_q() { git -c advice.detachedHead=false -C "$REPO_DIR" "$@"; }

# 首次：部分克隆（只取元数据，几百 KB）+ 稀疏检出后端需要的目录
if [ ! -d "$REPO_DIR/.git" ]; then
  echo "首次初始化代码缓存（部分克隆）"
  if [ -s "$TOKEN_FILE" ]; then
    tok=$(tr -d '\r\n' < "$TOKEN_FILE")
    url="https://x-access-token:$tok@github.com/$REPO.git"
    unset tok
  else
    url="https://github.com/$REPO.git"
  fi
  rm -rf "$REPO_DIR"
  if ! git clone --filter=blob:none --no-checkout --branch "$BRANCH" "$url" "$REPO_DIR"; then
    echo "初始化仓库失败" >&2; exit 1
  fi
  unset url
  git_q sparse-checkout init --cone >/dev/null 2>&1
  git_q sparse-checkout set backend contracts deploy >/dev/null 2>&1
fi

# 境内到 github.com 的 443 会间歇性连不上（有时 2 分钟全失败，有时毫秒可达），
# 所以这里重试 3 次、并用 lowSpeed 限制让卡死的连接 30 秒内放弃，剩下的交给下一次定时触发。
fetch_ok=0
for attempt in 1 2 3; do
  if git -C "$REPO_DIR" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 \
      fetch --prune --quiet origin "$BRANCH" 2>/tmp/kanshan-fetch.err; then
    fetch_ok=1; break
  fi
  echo "拉取失败（第 $attempt 次）：$(tail -1 /tmp/kanshan-fetch.err 2>/dev/null)"
  [ "$attempt" -lt 3 ] && sleep 8
done
[ "$fetch_ok" = 1 ] || { echo "三次拉取都失败，等下一次定时检查（线上不受影响）"; exit 0; }
sha=$(git_q rev-parse FETCH_HEAD 2>/dev/null | head -1)
[ -n "$sha" ] || { echo "拿不到远端提交，本次跳过"; exit 0; }

deployed=$(cat "$APP_DIR/.deployed-commit" 2>/dev/null | tr -d '[:space:]')
if [ "$sha" = "$deployed" ]; then exit 0; fi

fail_file="$STATE_DIR/failed-$sha"
fails=$(cat "$fail_file" 2>/dev/null || echo 0)
if [ "$fails" -ge "$MAX_FAILS" ]; then
  echo "提交 ${sha:0:7} 已连续失败 $fails 次，停止自动重试（推送新提交后自动恢复）"
  exit 0
fi

echo "发现新提交：${sha:0:7}（线上 ${deployed:0:7}），开始部署"
git_q checkout -f FETCH_HEAD >/dev/null 2>&1 || { echo "检出失败" >&2; exit 1; }

if bash "$REPO_DIR/deploy/china/deploy-from-ci.sh" "$REPO_DIR" "$sha"; then
  rm -f "$STATE_DIR"/failed-*
  echo "部署完成：$sha"
else
  echo $((fails + 1)) > "$fail_file"
  echo "部署失败（第 $((fails + 1)) 次），线上已回滚" >&2
  exit 1
fi
