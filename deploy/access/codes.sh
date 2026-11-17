#!/usr/bin/env bash
# 体验码管理（公网部署时，只有持有体验码的人能领取会话）。服务端只保存摘要。
#   bash deploy/access/codes.sh add <标签>     生成一个新体验码，只在终端显示这一次，发给对应评委
#   bash deploy/access/codes.sh list           列出标签（不显示体验码）
#   bash deploy/access/codes.sh remove <标签>  停用；重启后端后，用它领取的会话立即失效
# 写入 ~/.config/kanshan/access-codes.env（权限 600）；改动后运行 deploy/start-live-backend.sh 生效。
set -euo pipefail
. "$(dirname "$0")/../lib-env.sh"
file="${KANSHAN_ACCESS_ENV:-$HOME/.config/kanshan/access-codes.env}"
mkdir -p "$(dirname "$file")"
umask 077
current=$(env_get "$file" ACCESS_CODES)

save() {
  local tmp; tmp=$(mktemp "$file.XXXX")
  { echo "# 体验码摘要（标签:sha256）。不含体验码原文。由 deploy/access/codes.sh 维护。"; echo "ACCESS_CODES=$(shq "$1")"; } > "$tmp"
  chmod 600 "$tmp"; mv "$tmp" "$file"
}

case "${1:-}" in
  add)
    label=${2:?需要标签，例如 judge-01}
    [[ $label =~ ^[A-Za-z0-9_-]{1,32}$ ]] || { echo "标签只能是字母、数字、_ -，最长 32 位" >&2; exit 1; }
    [[ ",$current," == *",$label:"* ]] && { echo "标签 $label 已存在；先 remove 再 add 可以换新体验码" >&2; exit 1; }
    code="ks_$(head -c 24 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=')"
    hash=$(printf '%s' "$code" | sha256sum | cut -d' ' -f1)
    save "${current:+$current,}$label:$hash"
    echo "体验码（$label）：$code"
    echo "只显示这一次。请私下发给对应的人，不要贴到群聊或仓库里。重启后端后生效。"
    ;;
  list)
    if [ -z "$current" ]; then echo "（没有体验码）"; else echo "$current" | tr ',' '\n' | cut -d: -f1; fi
    ;;
  remove)
    label=${2:?需要标签}
    next=$(echo "$current" | tr ',' '\n' | grep -v "^$label:" | paste -sd, - || true)
    [ "$next" = "$current" ] && { echo "没有标签 $label" >&2; exit 1; }
    save "$next"
    echo "已停用 $label。重启后端后，用它领取的会话会立即失效。"
    ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
