#!/usr/bin/env bash
# 在服务器终端里录入上游密钥（知乎 Access Secret / DeepSeek API Key）。
# 输入不回显、不进 shell 历史、不打印；写入 /etc/kanshan/secrets.env（640 root:kanshan）。
# 直接回车 = 保留原值（不会清空已配置的密钥）。
# 用法（root）：bash deploy/china/set-secrets.sh
set -euo pipefail
. "$(dirname "$0")/../lib-env.sh"

APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
file=${KANSHAN_SECRETS_ENV:-/etc/kanshan/secrets.env}
user=${KANSHAN_USER:-kanshan}
umask 077

mkdir -p "$(dirname "$file")"
cur_zhihu=$(env_get "$file" ZHIHU_ACCESS_SECRET)
cur_deepseek=$(env_get "$file" DEEPSEEK_API_KEY)
cur_zhihu_base=$(env_get "$file" ZHIHU_API_BASE)
cur_deepseek_base=$(env_get "$file" DEEPSEEK_API_BASE)
cur_deepseek_model=$(env_get "$file" DEEPSEEK_MODEL)
cur_proxy=$(env_get "$file" HTTPS_PROXY)

show() { [ -n "$1" ] && echo "已配置（${#1} 字符）" || echo "未配置"; }
echo "当前：知乎 Access Secret=$(show "$cur_zhihu")，DeepSeek Key=$(show "$cur_deepseek")"
echo "直接回车保留原值。"

IFS= read -r -s -p "知乎 Access Secret（输入不显示）: " zhihu; echo
[ -z "$zhihu" ] && zhihu=$cur_zhihu
IFS= read -r -s -p "DeepSeek API Key（输入不显示）: " deepseek; echo
[ -z "$deepseek" ] && deepseek=$cur_deepseek

IFS= read -r -p "知乎上游地址 [${cur_zhihu_base:-https://developer.zhihu.com}]: " zhihu_base; zhihu_base=${zhihu_base:-${cur_zhihu_base:-https://developer.zhihu.com}}
IFS= read -r -p "DeepSeek 上游地址 [${cur_deepseek_base:-https://api.deepseek.com}]: " deepseek_base; deepseek_base=${deepseek_base:-${cur_deepseek_base:-https://api.deepseek.com}}
IFS= read -r -p "DeepSeek 模型 [${cur_deepseek_model:-deepseek-flash}]: " deepseek_model; deepseek_model=${deepseek_model:-${cur_deepseek_model:-deepseek-flash}}
IFS= read -r -p "出网代理（可选，例如 http://127.0.0.1:7890；回车=不变 [${cur_proxy:-无}]: " proxy; proxy=${proxy:-$cur_proxy}

tmp=$(mktemp "$file.XXXX")
{
  echo "# 看山后端上游密钥。权限 640 root:$user；仅 systemd 启动脚本读取。"
  echo "# 由 deploy/china/set-secrets.sh 写入；值用单引号包裹，source 时不展开。"
  [ -n "$zhihu" ] && echo "ZHIHU_ACCESS_SECRET=$(shq "$zhihu")"
  [ -n "$deepseek" ] && echo "DEEPSEEK_API_KEY=$(shq "$deepseek")"
  echo "ZHIHU_API_BASE=$(shq "$zhihu_base")"
  echo "DEEPSEEK_API_BASE=$(shq "$deepseek_base")"
  echo "DEEPSEEK_MODEL=$(shq "$deepseek_model")"
  [ -n "$proxy" ] && echo "HTTPS_PROXY=$(shq "$proxy")"
} > "$tmp"
chown "root:$user" "$tmp" 2>/dev/null || true
chmod 640 "$tmp"
mv "$tmp" "$file"
unset zhihu deepseek
echo "已写入 $file（$(stat -c %a "$file") root:$user）。缺项不会清空已有值。"
echo "重启生效： systemctl restart kanshan-backend"
