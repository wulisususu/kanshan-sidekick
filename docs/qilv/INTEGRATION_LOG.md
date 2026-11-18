# 看山奇旅联调记录（AI-6，分支 `ai/qilv/integration`）

## I0 基线（2026-11-18）

| 项 | 值 |
|---|---|
| 基线 `origin/feat/qilv-demo` | `0adf2fed33b8` |
| 后端 `origin/ai/qilv/backend` | `3ac4859`（B1–B6，含 `9592496` 契约修订及并发 / Mock 同序修复） |
| 前端 `origin/ai/qilv/frontend` | `9a384a4`（F0–F6） |
| 工作区 | `D:\kanshan-qilv-integration`（独立 worktree；未触碰 `D:\kanshan-sidekick` 与 `D:\kanshan-qilv-backend`） |

合并方式：`git merge --no-ff origin/ai/qilv/backend`，再 `git merge --no-ff origin/ai/qilv/frontend`。两个分支改动的文件没有交集（后端 27 个文件、前端 apps/qilv-demo 与 docs），**无冲突**，两个分支的全部提交都保留在历史中。

合并后基线验证（Node 24.19.0）：

| 检查 | 结果 |
|---|---|
| 前端 `vitest run` | 16 文件 / 256 例全部通过 |
| 前端 `tsc -p .`、`vite build` | 通过 |
| 后端 `tsc --noEmit` | 通过 |
| 后端 `vitest run` | 339 通过 / 4 跳过 / 1 失败：`test/core/sse.test.ts`「客户端断开不会取消任务」——150ms 超时在 Windows 上偶尔早于响应头到达，`fetch` 本身被中止。单独运行连续 3 次全部通过，属于既有的时序偶发问题，与奇旅无关 |

## 已确认的联调阻塞点（I1 处理）

1. 前端用硬编码 `demo` 作为 Bearer，没有申请会话。
2. 前端把 SSE `data` 当业务数据解析，实际是 `TaskEventEnvelope`；也不处理 `task.error`；流正常关闭（未见终态）被当成 `succeeded`。
3. 前端来源卡以 `s0/s1` 为键，后端 `sourceIds` 是来源 URL；共享 Mock 脚本里 `sourceIds` 用的是 `src-demo-1`，与来源卡 URL 也对不上，且有一句 `fact` 没有来源。
4. 旅程状态在面板卸载时丢失；回应失败被当作跳过；快进在服务端确认前就显示到达。
5. Vite 没有 `/api` 代理。
6. 前端错误码用 `UNAUTHORIZED`，契约是 `AUTH_REQUIRED`。
7. 并发 / 重复快进到达：第二次调用返回 `skippedCount=0`，与第一次不一致。
