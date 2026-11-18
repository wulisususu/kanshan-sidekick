#!/usr/bin/env bash
# 汇总验收日志里的测试数量（在服务器上对 out/logs 执行）
cd "${1:-/root/qilv-it/out/logs}" || exit 1
for f in backend-test web-test web-integration; do
  printf '%s: %s\n' "$f" "$(grep -E '^ +Tests ' "$f.log" | tail -1 | sed 's/^ *//')"
done
for f in e2e-journey-live e2e-sandbox e2e-routes e2e-hangzhou e2e-journey-offline; do
  printf '%s: PASS=%s FAIL=%s %s\n' "$f" "$(grep -c '^PASS' "$f.log")" "$(grep -c '^FAIL' "$f.log")" "$(grep -E 'ALL PASS|API 调用' "$f.log" | tr '\n' ' ')"
done
for f in e2e-walk e2e-walk-qh; do printf '%s: %s\n' "$f" "$(grep -h 'errors:' "$f.log" | tail -1)"; done
