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

## I1 会话 / SSE / 来源 / 旅程状态（`22da882`）

已修复上面 1–7 号问题。契约 V1.3.1 见 `contracts/CHANGELOG.md`。

## I2 统一城市目录

- 唯一入口：`contracts/qilv/catalog.json`（结构约束 `catalog.schema.json`）。校验：`node scripts/qilv/validate-catalog.mjs`；同步：`node scripts/qilv/sync-catalog.mjs [--check]`。流程见 `docs/qilv/ADD_CITY.md`。
- 生成文件：前端 `apps/qilv-demo/web/src/catalog/catalog.generated.ts`（画卷坐标、状态、章节，不含经纬度和关键词），后端 `backend/src/features/qilv/catalog.generated.ts`（经纬度、别名、关键词，不含画卷坐标和素材路径）。
- 删除了后端 `scenes.ts`、`journey-plan.ts` 的 `CITIES`，以及讲解提示词里写死的“（南京）”。前端 `sandbox.json` 只保留美术图层。沙盘、舞台状态机、章节列表、旅程默认值和旅程路线都改为读目录。
- 补齐杭州四景（`hz-bridge` / `hz-causeway` / `hz-ponds` / `hz-leifeng`）的检索关键词，此前后端对这四个场景返回“未知的景点场景”。**这些关键词是检索词，不是景点事实；正式开放实时讲解前，仍需内容组人工检索确认召回质量。**
- 旅程路线：途经点经目录解析到画卷坐标（兼容 mock 的“［示意］”前缀）；目录外的中间点按相邻城市插值并标“位置示意”；首尾未知点不画，并给出说明，不再落到画卷中央 (0.5, 0.5)。
- 低代码验收：只存在于测试里的虚拟城市“测试城”，只加数据就跑通了：后端 HTTP 规划、事件、回应、到达，live 讲解按目录关键词检索，前端沙盘热点、状态机进入、旅程画线。生成流程测试把产物写到临时目录，并确认仓库里的生成文件没有被改动。

### 测试稳定性

- `backend/test/core/sse.test.ts`「客户端断开不会取消任务」：全量并发运行时，150ms 的读流窗口里经常一帧心跳都收不到（`expected 0 to be greater than 0`）。改为在拿到响应头后才开始计时，读流窗口 500ms，mock 时间倍率 0.2（任务约 1.4s，断开时仍在运行），断言不变。修改后全量连续 5 次通过。

### 非阻塞记录

- 地标图 `public/sandbox/city-*.png` 目前都没交付，校验器给出警告，界面显示占位图案。
- 旅程规划不限制城市 `status`：`coming-soon` 的上海可以作为旅程起终点（只用经纬度），但不能进入舞台。如果产品要求“未开放城市不可规划”，需要在规划处按 `status` 拦截，并同步修改契约。
