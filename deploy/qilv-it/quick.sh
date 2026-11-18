#!/usr/bin/env bash
# 定向验收（容器内）：只跑与本次修改相关的测试，比 run.sh 快。
#   docker run --rm qilv-it:<tag> bash deploy/qilv-it/quick.sh controller|web|integration|backend
set -u
cd /repo
case "${1:-}" in
  controller) cd apps/qilv-demo/web && npx vitest run src/journey/controller.test.ts 2>&1 | grep -E '×|✓ .*响应丢失|Tests |AssertionError' ;;
  web) cd apps/qilv-demo/web && npm test 2>&1 | grep -E '×|Test Files|Tests |Unhandled' && npm run typecheck > /tmp/tc.log 2>&1 && echo TYPECHECK_OK || { echo TYPECHECK_FAIL; tail -20 /tmp/tc.log; } ;;
  integration) cd apps/qilv-demo/web && npm run test:integration 2>&1 | grep -E '×|✓ .*响应丢失|Test Files|Tests |AssertionError' ;;
  backend) cd backend && npm test 2>&1 | grep -E '×|FAIL |Tests ' ;;
  *) echo "用法：quick.sh controller|web|integration|backend"; exit 2 ;;
esac
