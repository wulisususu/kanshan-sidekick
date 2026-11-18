#!/usr/bin/env bash
# 看山奇旅联调验收（容器内执行）。每一步的输出写到 /out/logs，汇总写到 /out/summary.txt。
# 任何一步失败都记为 FAIL，最后以非零退出码结束；不跳过、不降低断言。
set -u
OUT=${OUT:-/out}
mkdir -p "$OUT/logs" "$OUT/shots"
SUMMARY="$OUT/summary.txt"
: > "$SUMMARY"
FAILED=0
cd /repo

step() {
  local name=$1; shift
  local log="$OUT/logs/$name.log"
  local t0=$(date +%s)
  if (cd /repo && eval "$*") > "$log" 2>&1; then
    printf 'PASS  %-28s %4ss\n' "$name" "$(( $(date +%s) - t0 ))" | tee -a "$SUMMARY"
  else
    printf 'FAIL  %-28s %4ss  (见 logs/%s.log)\n' "$name" "$(( $(date +%s) - t0 ))" "$name" | tee -a "$SUMMARY"
    FAILED=1
  fi
}

echo "commit: $(cat /repo/.commit 2>/dev/null || echo unknown)  node: $(node -v)  $(date -Is)" | tee -a "$SUMMARY"

# ── 城市目录与契约 ──
step catalog-validate   "node scripts/qilv/validate-catalog.mjs"
step catalog-sync-check "node scripts/qilv/sync-catalog.mjs --check"
step mock-contract      "node contracts/mock/validate.mjs"

# ── 后端 ──
# 生成的类型必须与提交的一致（忽略换行符差异）
step backend-api-types  "cd backend && tr -d '\r' < src/contracts/openapi.generated.ts > /tmp/gen.before && npm run api:types && tr -d '\r' < src/contracts/openapi.generated.ts | diff -q /tmp/gen.before -"
step backend-typecheck  "cd backend && npm run typecheck"
step backend-test       "cd backend && npm test"
step backend-build      "cd backend && npm run build"
# 源码来自 git archive（没有 .git）：建一个临时仓库，让密钥扫描覆盖与归档完全相同的文件集合
step backend-secrets    "( [ -d .git ] || (git init -q && git add -A) ) && cd backend && npm run check:secrets"

# ── 前端 ──
step web-test           "cd apps/qilv-demo/web && npm test"
step web-typecheck      "cd apps/qilv-demo/web && npm run typecheck"
step web-build          "cd apps/qilv-demo/web && npm run build"
step web-integration    "cd apps/qilv-demo/web && npm run test:integration"

# ── 浏览器 E2E：真实后端（mock 模式）+ Vite 代理 ──
BE_LOG="$OUT/logs/backend-server.log"
VITE_LOG="$OUT/logs/vite-server.log"
start_backend() {
  (cd backend && KANSHAN_MODE=mock HOST=127.0.0.1 PORT=8787 DATABASE_PATH=/tmp/qilv-e2e.db LOG_LEVEL=info \
    BACKGROUND_JOBS=false RATE_LIMIT_PER_MINUTE=10000 SESSION_RATE_LIMIT_PER_MINUTE=10000 \
    ZHIHU_ACCESS_SECRET= DEEPSEEK_API_KEY= node node_modules/tsx/dist/cli.mjs src/index.ts >> "$BE_LOG" 2>&1) &
  BE_PID=$!
  for _ in $(seq 1 60); do curl -sf http://127.0.0.1:8787/api/v1/health > /dev/null && return 0; sleep 1; done
  echo "后端未能启动" >> "$BE_LOG"; return 1
}

# 用生产构建（web-build 产出的 dist/）+ vite preview（同样把 /api/v1 代理到后端）：更接近部署形态，
# 也避开开发服务器逐模块请求在受限 CPU 的容器里超过 30s 导航超时的问题
(cd apps/qilv-demo/web && npx vite preview --host 127.0.0.1 --port 5180 --strictPort > "$VITE_LOG" 2>&1) &
VITE_PID=$!
for _ in $(seq 1 60); do curl -sf http://127.0.0.1:5180/ > /dev/null && break; sleep 1; done
if start_backend; then echo "PASS  backend-server（mock，127.0.0.1:8787）" | tee -a "$SUMMARY"; else echo "FAIL  backend-server（见 logs/backend-server.log）" | tee -a "$SUMMARY"; FAILED=1; fi
# 预热：Vite 首次请求要做依赖预构建（容器里冷启动约 20s），先完整加载一次页面，避免 E2E 的 30s 导航超时被冷启动吃掉
step vite-warmup      "cd apps/qilv-demo/_e2e && cp /repo/deploy/qilv-it/probe.mjs . && node probe.mjs"

E2E="cd apps/qilv-demo/_e2e"
step e2e-journey-live "$E2E && SHOTS_DIR=$OUT/shots/live node journey-live.mjs"
step e2e-walk         "$E2E && node walk.mjs && cp -r shots $OUT/shots/walk"
step e2e-walk-qh      "$E2E && node walk-qh.mjs"
step e2e-sandbox      "$E2E && node sandbox.mjs"
step e2e-routes       "$E2E && node routes.mjs"
step e2e-hangzhou     "$E2E && node hangzhou.mjs"

# 离线降级：停掉后端，经 Vite 代理拿到 5xx，旅程必须走离线示意并明确标注
kill "$BE_PID" 2>/dev/null; pkill -f 'src/index.ts' 2>/dev/null; sleep 2
step e2e-journey-offline "$E2E && node journey.mjs && cp -r shots-journey $OUT/shots/offline"

kill "$VITE_PID" 2>/dev/null
pkill -f vite 2>/dev/null
echo "----" | tee -a "$SUMMARY"
if [ "$FAILED" = 0 ]; then echo "ALL PASS" | tee -a "$SUMMARY"; else echo "HAS FAILURES" | tee -a "$SUMMARY"; fi
exit "$FAILED"
