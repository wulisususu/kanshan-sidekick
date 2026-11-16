#!/usr/bin/env bash
# 用法：deploy/nginx/render.sh <域名> [后端地址，默认 100.64.0.1:8787] [输出目录，默认当前目录]
set -euo pipefail
domain=${1:?需要域名}
upstream=${2:-100.64.0.1:8787}
out=${3:-.}
[[ $domain =~ ^[a-z0-9.-]+$ ]] || { echo "域名格式不对" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
for f in kanshan-http kanshan; do
  sed -e "s/KANSHAN_DOMAIN/$domain/g" -e "s/KANSHAN_UPSTREAM/$upstream/g" "$here/$f.conf.template" > "$out/$f.conf"
done
echo "已生成 $out/kanshan-http.conf 与 $out/kanshan.conf"
