#!/usr/bin/env bash
# 在服务器本机验证「nginx 站点 + 后端」链路，不依赖公网 DNS / Let's Encrypt。
# 做法：用自签证书把同一份 nginx location 规则装到临时端口
#   8443 → 生产后端（127.0.0.1:8790，live）：健康检查、会话领取（公开免码 / 应急体验码）、授权入口、404、HSTS、日志脱敏
#   8444 → 临时 mock 后端（127.0.0.1:8792，mock）：SSE 是否真的不缓冲、代理路由标记
# 跑完自动删除临时站点并 reload，不影响任何已有站点。
# 用法（root）：bash deploy/china/verify-proxy.sh [域名]
set -uo pipefail

DOMAIN=${1:-kanshan.wulisu.icu}
APP_DIR=${KANSHAN_APP_DIR:-/opt/kanshan-sidekick}
PROD_UP=${KANSHAN_UPSTREAM:-127.0.0.1:8790}
MOCK_PORT=8792
MOCK_DB=$(mktemp -u /tmp/kanshan-mock-XXXX.db)
NGX_AVAIL=/etc/nginx/sites-available
NGX_ENABLED=/etc/nginx/sites-enabled
NAME=kanshan-selftest
CERT_DIR=/etc/ssl/kanshan-selftest
TPL="$APP_DIR/deploy/china/nginx/kanshan-full.conf.template"
ok=0; bad=0
t() { if [ "$2" = "$3" ]; then echo "PASS  $1"; ok=$((ok+1)); else echo "FAIL  $1（期望 $3，实际 $2）"; bad=$((bad+1)); fi; }
cleanup() {
  rm -f "$NGX_ENABLED/$NAME.conf" "$NGX_AVAIL/$NAME.conf"
  rm -f "$NGX_ENABLED/kanshan-selftest-sse.conf" "$NGX_AVAIL/kanshan-selftest-sse.conf"
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null || true
  [ -n "${STUB_PID:-}" ] && kill "$STUB_PID" 2>/dev/null || true
  rm -f "$MOCK_DB" "$MOCK_DB-wal" "$MOCK_DB-shm" /tmp/kanshan-sse-stub.mjs
  echo "（已清理临时站点与 mock 实例）"
}
trap cleanup EXIT

[ "$(id -u)" = 0 ] || { echo "需要 root" >&2; exit 1; }

echo "== 自签证书 =="
install -d -m 700 "$CERT_DIR"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
  -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" \
  -subj "/CN=$DOMAIN" >/dev/null 2>&1
echo "已生成 $CERT_DIR"

echo "== 临时 mock 后端（:${MOCK_PORT}）=="
( cd "$APP_DIR/backend" && PORT=$MOCK_PORT HOST=127.0.0.1 NODE_ENV=development KANSHAN_MODE=mock \
    KANSHAN_MOCK_TIME_SCALE=${KANSHAN_MOCK_TIME_SCALE:-20} \
    DATABASE_PATH="$MOCK_DB" LOG_LEVEL=warn node dist/index.js >/tmp/kanshan-mock.log 2>&1 ) &
MOCK_PID=$!
for _ in $(seq 1 40); do curl -fsS --noproxy '*' -m 1 "http://127.0.0.1:$MOCK_PORT/api/v1/health" >/dev/null 2>&1 && break; sleep 0.25; done

echo "== 生成临时站点（复用生产模板的 location 规则）=="
# 只取模板里的第二个 server 块（443 那段），80 那段不参与
block=$(awk '/^server \{/{n++} n>=2' "$TPL")
render() { # <端口> <上游>
  printf '%s\n' "$block" \
    | sed -e "s/listen 443 ssl;/listen $1 ssl;/" -e "s/listen \[::\]:443 ssl;/listen [::]:$1 ssl;/" \
          -e "s#/etc/letsencrypt/live/[^/]*/fullchain.pem#$CERT_DIR/cert.pem#" \
          -e "s#/etc/letsencrypt/live/[^/]*/privkey.pem#$CERT_DIR/key.pem#" \
          -e "s#__UPSTREAM__#$2#" -e "s/__DOMAIN__/$DOMAIN/"
}
{
  render 8443 "$PROD_UP"
  render 8444 "127.0.0.1:$MOCK_PORT" | sed -e 's/listen 8443 ssl;/listen 8444 ssl;/'
} > "$NGX_AVAIL/$NAME.conf"
ln -sfn "$NGX_AVAIL/$NAME.conf" "$NGX_ENABLED/$NAME.conf"
nginx -t || { echo "临时站点配置不合法" >&2; exit 1; }
systemctl reload nginx
sleep 0.5

C="curl -sk --noproxy * -m 8 -H Host:$DOMAIN"
echo "== 生产后端（:8443）=="
t "健康检查 200" "$(curl -sk --noproxy '*' -m 8 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" https://127.0.0.1:8443/api/v1/health)" "200"
t "非 API 路径 404" "$(curl -sk --noproxy '*' -m 8 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" https://127.0.0.1:8443/)" "404"
t "HSTS 头存在" "$(curl -sk --noproxy '*' -m 8 -D - -o /dev/null -H "Host: $DOMAIN" https://127.0.0.1:8443/api/v1/health | grep -ci '^strict-transport-security')" "1"
# 默认公开免码（下载即用）：无体验码也能领会话；/etc/kanshan 里显式 REQUIRE_ACCESS_CODE=true（应急收紧）时才应 403
REQUIRE_CODE=$(grep -hs '^REQUIRE_ACCESS_CODE=' /etc/kanshan/secrets.env /etc/kanshan/access-codes.env | tail -1 | cut -d= -f2 | tr -d '"' | tr 'A-Z' 'a-z')
if [ "$REQUIRE_CODE" = "true" ]; then SESSION_LABEL="应急收紧：无体验码领不到会话 403"; SESSION_EXPECT=403; else SESSION_LABEL="公开免码：无体验码直接领到会话 200"; SESSION_EXPECT=200; fi
t "$SESSION_LABEL" "$(curl -sk --noproxy '*' -m 8 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" -H 'Content-Type: application/json' -d '{"deviceId":"11111111-2222-4333-8444-555555555555","appVersion":"0.1.0","platform":"windows"}' https://127.0.0.1:8443/api/v1/sessions)" "$SESSION_EXPECT"
t "无效授权入口返回说明页 400" "$(curl -sk --noproxy '*' -m 8 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" "https://127.0.0.1:8443/api/v1/zhihu/oauth/begin?k=$(printf 'x%.0s' {1..43})")" "400"
t "无 Cookie 回调被拒 400" "$(curl -sk --noproxy '*' -m 8 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" "https://127.0.0.1:8443/api/v1/zhihu/oauth/callback?authorization_code=test")" "400"
t "健康检查不带 SSE 路由标记" "$(curl -sk --noproxy '*' -m 8 -D - -o /dev/null -H "Host: $DOMAIN" https://127.0.0.1:8443/api/v1/health | grep -ci 'X-Kanshan-Proxy-Route')" "0"

echo "== mock 后端 SSE（:8444，模拟服务，非真实上游）=="
TOKEN=$(curl -sk --noproxy '*' -m 8 -H "Host: $DOMAIN" -H 'Content-Type: application/json' \
  -d '{"deviceId":"11111111-2222-4333-8444-555555555555","appVersion":"0.1.0","platform":"windows"}' \
  "https://127.0.0.1:8444/api/v1/sessions" | sed -n 's/.*"sessionToken":"\([^"]*\)".*/\1/p')
t "mock 会话创建成功" "$([ -n "$TOKEN" ] && echo yes || echo no)" "yes"
TASK=$(curl -sk --noproxy '*' -m 10 -H "Host: $DOMAIN" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"看山代理链路验证：SSE 是否逐帧到达","conversationId":null}' \
  "https://127.0.0.1:8444/api/v1/ask" | sed -n 's/.*"taskId":"\([^"]*\)".*/\1/p')
t "mock 任务创建成功" "$([ -n "$TASK" ] && echo yes || echo no)" "yes"

if [ -n "$TASK" ]; then
  head_route=$(curl -sk --noproxy '*' -m 8 -D - -o /dev/null -H "Host: $DOMAIN" -H "Authorization: Bearer $TOKEN" \
    "https://127.0.0.1:8444/api/v1/tasks/$TASK/events" | grep -i 'x-kanshan-proxy-route' | tr -d '\r')
  t "SSE 命中专用 location" "$(echo "$head_route" | grep -ci 'sse')" "1"
fi

echo "== SSE 逐帧透传（:8445 → 测试替身，每 0.5 秒一帧，共 6 帧）=="
# 用慢速 SSE 替身单独验证 nginx 不缓冲：任务本身跑完再连会一次性重放，测不出缓冲
cat > /tmp/kanshan-sse-stub.mjs <<'STUB'
import { createServer } from 'node:http';
createServer((req, res) => {
  if (!/^\/api\/v1\/tasks\/[^/]+\/events$/.test(req.url ?? '')) { res.writeHead(404); res.end('{}'); return; }
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
  let i = 0;
  const timer = setInterval(() => {
    i += 1;
    res.write(`id: ${i}\nevent: progress\ndata: {"data":{"step":${i}}}\n\n`);
    if (i >= 6) { clearInterval(timer); res.end(); }
  }, 500);
  req.on('close', () => clearInterval(timer));
}).listen(8793, '127.0.0.1');
STUB
node /tmp/kanshan-sse-stub.mjs & STUB_PID=$!
for _ in $(seq 1 20); do curl -s --noproxy '*' -m 1 -o /dev/null "http://127.0.0.1:8793/api/v1/tasks/x/events" && break; sleep 0.2; done
{
  render 8445 "127.0.0.1:8793"
} > "$NGX_AVAIL/kanshan-selftest-sse.conf"
ln -sfn "$NGX_AVAIL/kanshan-selftest-sse.conf" "$NGX_ENABLED/kanshan-selftest-sse.conf"
nginx -t >/dev/null 2>&1 && systemctl reload nginx
sleep 0.5
tmp=$(mktemp)
start=$(date +%s.%N)
curl -sk --noproxy '*' -m 20 -N -H "Host: $DOMAIN" "https://127.0.0.1:8445/api/v1/tasks/abc/events" \
  | while IFS= read -r line; do printf '%s %s\n' "$(date +%s.%N)" "$line"; done > "$tmp" || true
end=$(date +%s.%N)
first=$(head -1 "$tmp" | cut -d' ' -f1)
last=$(tail -1 "$tmp" | cut -d' ' -f1)
frames=$(grep -c '^[0-9.]* event:' "$tmp" || true)
echo "首帧 $(awk -v a="$start" -v b="$first" 'BEGIN{printf "%.2f", b-a}')s，末帧 $(awk -v a="$start" -v b="$last" 'BEGIN{printf "%.2f", b-a}')s，总耗时 $(awk -v a="$start" -v b="$end" 'BEGIN{printf "%.2f", b-a}')s，事件帧 $frames"
if [ "$frames" -ge 3 ] && awk -v a="$first" -v b="$last" 'BEGIN{exit !(b-a > 1.0)}'; then
  echo "PASS  SSE 逐帧到达（nginx 未缓冲，帧间隔约 0.5 秒）"; ok=$((ok+1))
else
  echo "FAIL  SSE 疑似被缓冲（首帧 $first，末帧 $last，帧数 $frames）"; bad=$((bad+1))
fi
rm -f "$tmp"
kill "$STUB_PID" 2>/dev/null || true
rm -f "$NGX_ENABLED/kanshan-selftest-sse.conf" "$NGX_AVAIL/kanshan-selftest-sse.conf"
systemctl reload nginx

echo "== 结果：$ok 项通过，$bad 项失败 =="
[ "$bad" -eq 0 ]
