#!/usr/bin/env bash
# 在服务器终端里交互式填写知乎 OAuth 凭证（App Key 输入时不回显、不进 shell 历史、不打印）。
# 写入 ~/.config/kanshan/zhihu-oauth.env（权限 600），保留已有的 ZHIHU_OAUTH_TOKEN_KEY。
# 用法：bash deploy/oauth/set-credentials.sh            （以运行后端的账户执行）
#       sudo -u <后端账户> bash deploy/oauth/set-credentials.sh
set -euo pipefail
. "$(dirname "$0")/../lib-env.sh"
file="${KANSHAN_OAUTH_ENV:-$HOME/.config/kanshan/zhihu-oauth.env}"
mkdir -p "$(dirname "$file")"
umask 077

token_key=$(env_get "$file" ZHIHU_OAUTH_TOKEN_KEY)
[ -n "$token_key" ] || token_key=$(head -c32 /dev/urandom | base64)
old_redirect=$(env_get "$file" ZHIHU_OAUTH_REDIRECT_URI)

read -r -p "App ID: " app_id
[[ $app_id =~ ^[A-Za-z0-9_.-]{1,128}$ ]] || { echo "App ID 格式不对（只能是字母、数字、_ . -）" >&2; exit 1; }
IFS= read -r -s -p "App Key（输入不显示）: " app_key; echo
[ ${#app_key} -ge 8 ] || { echo "App Key 太短，没有保存" >&2; exit 1; }
app_key_q=$(shq "$app_key") || exit 1
read -r -p "回调地址（必须与知乎登记值逐字一致）[${old_redirect}]: " redirect
redirect=${redirect:-$old_redirect}
[[ $redirect =~ ^https://[^/@#]+(/[^#]*)?/api/v1/zhihu/oauth/callback$ ]] || { echo "回调地址必须是 https，且以 /api/v1/zhihu/oauth/callback 结尾" >&2; exit 1; }
read -r -p "现在就开启账号绑定？已确认官方协议并准备真实联调时输入 yes [no]: " on
enabled=false; [ "$on" = yes ] && enabled=true

tmp=$(mktemp "$file.XXXX")
{
  echo "# 知乎账号绑定（OAuth）配置。只放在本机，不进仓库；权限 600。由 deploy/oauth/set-credentials.sh 写入。"
  echo "# 值都用单引号包起来：source 时不会展开 \$、反引号等特殊字符。"
  echo "ZHIHU_OAUTH_ENABLED=$enabled"
  echo "ZHIHU_OAUTH_APP_ID=$(shq "$app_id")"
  printf 'ZHIHU_OAUTH_APP_KEY=%s\n' "$app_key_q"
  echo "ZHIHU_OAUTH_REDIRECT_URI=$(shq "$redirect")"
  echo "# 用户 token 落库加密密钥（丢失后已保存的绑定全部失效）"
  echo "ZHIHU_OAUTH_TOKEN_KEY=$(shq "$token_key")"
} > "$tmp"
chmod 600 "$tmp"
mv "$tmp" "$file"
unset app_key app_key_q
echo "已保存到 $file（权限 $(stat -c %a "$file")），ENABLED=$enabled。App Key 没有显示或记录。"
echo "下一步：重启后端（见部署与验收手册），启动日志里 zhihuOAuth 应为 ready。"
