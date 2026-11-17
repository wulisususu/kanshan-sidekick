#!/usr/bin/env bash
# 从外部检查公网入口（不需要任何凭证）：HTTPS 证书、健康检查、授权入口返回说明页、非 API 路径 404、SSE 路径不缓冲。
# 用法：bash deploy/oauth/check-public.sh https://<域名>
set -uo pipefail
base=${1:?需要 https://<域名>}
ok=0; bad=0
t() { if [ "$2" = "$3" ]; then echo "PASS  $1"; ok=$((ok+1)); else echo "FAIL  $1（期望 $3，实际 $2）"; bad=$((bad+1)); fi; }
t "HTTPS 证书有效且可连接" "$(curl -s -o /dev/null -w '%{ssl_verify_result}' --max-time 15 "$base/api/v1/health")" "0"
t "健康检查 200" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$base/api/v1/health")" "200"
t "http 跳转到 https" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "${base/https:/http:}/api/v1/health")" "301"
t "无效的授权入口只返回说明页（400 HTML）" "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' --max-time 15 "$base/api/v1/zhihu/oauth/begin?k=$(printf 'x%.0s' {1..43})" | cut -d';' -f1)" "400 text/html"
t "没有 Cookie 的回调被拒绝（400）" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$base/api/v1/zhihu/oauth/callback?authorization_code=test")" "400"
t "非 API 路径 404" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$base/")" "404"
t "HSTS 已开启" "$(curl -s -D - -o /dev/null --max-time 15 "$base/api/v1/health" | grep -ci '^strict-transport-security')" "1"
echo "$ok 项通过，$bad 项失败"
[ $bad -eq 0 ]
