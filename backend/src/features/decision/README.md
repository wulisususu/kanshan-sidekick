# 帮我拿主意（决策引擎未实现）

接口：`POST /decision/plan`（API-07）、`POST /decision`（API-08）、`POST /decision/{taskId}/deepen`（API-09）。今日看山报「30 秒看懂」和高赞题跳转都复用这里。

已完成：路由与校验（问题非空、2–3 个不重复角度、`sourceRef.url` 只接受可信知乎链接）、Idempotency-Key、深入分析的前置检查（原任务须是已结束、证据完整（引擎显式标记）、数据模式与本次一致且有证据的决策任务，否则 `409 EVIDENCE_UNAVAILABLE`）、Mock 引擎。

待实现（`DecisionEnginePort`，通过 `buildApp({ liveEngines: { decision } })` 接入）：

1. `plan()`：生成 2–3 个检索角度（不发起分析，不消耗紧缺额度）。
2. `run()`：每个角度完成后推 `search.progress`；**写完最后一批 `decision.evidence` 后必须调用 `ctx.markEvidenceComplete()`**（运行时不按进度数字推断完整性）；`zhihu_search` 并发检索 → 立即推 `decision.evidence`（证据去重、匿名、截断、可信 URL、`capturedAt`）→ `analysis.stage` → DeepSeek 结构化 JSON → 校验（字段、evidenceId 存在、共识 ≥2 条证据、无网址，最多修复一次）→ `decision.report`；校验失败只保留证据并 `task.error`。
3. `deepen()`：复用父任务证据，不新增知乎调用。
4. 计划 `planId` 目前不落库也不校验；如需防止伪造计划，增加 `decision_plans` 表。

真实引擎接入前，live 模式下 `features.decision=false`，相关接口返回 `403 FEATURE_DISABLED`。
