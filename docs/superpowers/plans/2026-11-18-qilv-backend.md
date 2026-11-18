# 看山奇旅后端（AI-2）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Native TDD) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有 Fastify + SQLite + 知乎搜索 + DeepSeek + TaskRuntime 上实现奇旅的可追溯 AI 后端：景点讲解（知乎检索→润色→逐句来源）、旅程规划、路上事件、用户回应与旅程状态。

**Architecture:** 一个新任务类型 `qilv`（复用 TaskRuntime 的 SSE/取消/快照/重启恢复，仅加事件与快照归并分支）+ 同步端点（plan/reply/arrive，仿 decision/plan 先例）+ ownerKey 绑定的旅程状态表。讲解与事件的每句话都必须能回指到真实知乎来源（复用 sanitizeZhihuUrl/toEvidence 既有校验）；演示缓存复用 TtlCache + dataMode=cache/mock 如实标注。

**Tech Stack:** Fastify 5、node:sqlite（Node 内置，无原生依赖）、openapi-typescript、Ajv（契约即校验器）、DeepSeek（ModelPort.chatJson）、知乎开放平台（CachedZhihuSearch）。

**Spec:** `docs/看山奇旅_V1.3_需求草案_游戏化旅程.md`（§1.3 讲解、§3 旅程模式、§5 接口草案）+ 用户任务书 B1–B7。任务书与本计划冲突时以任务书验收标准为准。

**Worktree:** `D:\kanshan-qilv-backend`（分支 `ai/qilv/backend`，基线 `0adf2fe`）。共享工作区 `D:\kanshan-sidekick` 正被前端 AI 使用（`ai/qilv/frontend`），勿在该目录开发。

## Global Constraints

- 文件边界：只改 `backend/src/features/qilv/**`、`backend/test/features/qilv/**`、`backend/src/{app.ts,core/types.ts,core/tasks/snapshot.ts,core/tasks/runtime.ts,core/engines.ts,core/services.ts,core/mock.ts}`、`contracts/**`、`apps/desktop/src/main/__tests__/openapi-contract.test.ts`（fixtures 映射）。不改 Web 页面与媒体资源。
- 禁止：第二套 SSE、前端放 API Key、复制知乎适配器、虚构知乎内容冒充 live（`contracts/mock/README.md`：示意数据一律 `［示意］` 前缀、`meta.dataMode='mock'`）。
- 契约先行：改 `contracts/openapi.yaml` → `cd backend && npm run api:types` → `core/types.ts` 加导出 → 业务代码只 import `core/types.js`。人工规范 `docs/api/刘看山_统一接口规范_V1.0.md` 与 CHANGELOG 同步条目。
- 事实性规则（V1.3 §1.3）：事实以官方资料口径为准，网友内容标 `story` 类型并附作者/链接；检索不到就明说，不编造引文/赞同数。
- 每包单独提交；B1 第一优先（前端依赖）。
- 后端命令（都在 `backend/` 下）：`npm run typecheck` / `npm test` / `npm run build` / `npm run api:types` / `npm run check:secrets`；mock 校验在 `apps/desktop` 下 `npm run mock:check`。

## Review Focus（最可能咬人的五类输入，测试钉在所属任务里）

1. **伪造引用**：模型输出引用了 allowed 集合外的 sourceId → 修复一次仍不合法则丢弃该句或失败，绝不输出无主来源（B2/B4 测试）。
2. **非知乎/带追踪参数链接**：`sanitizeZhihuUrl` 返回 null → 整条来源丢弃，句子降级为无来源的 `fact`/`link` 或剔除（B2/B4 测试）。
3. **跨会话访问 journeyId/eventId**：ownerKey 不符一律 404 `QILV_JOURNEY_NOT_FOUND`，不泄露存在性（B5 测试）。
4. **模型超时/不可用**：讲解与事件走 task.error（retryable）；规划走规则降级（距离按城市坐标估算），不 500（B2/B3 测试）。
5. **重复提交与重复事件**：同一事件二次回应 409 `QILV_EVENT_ANSWERED`；同路段已发生事件去重（excludeEventIds）（B4/B5 测试）。

---

### Task 1（B1）：冻结接口与任务契约

**Files:**
- Modify: `contracts/openapi.yaml`（tags 加 `Qilv`；paths 加 5 端点；schemas 加 Qilv* 系列；TaskKind/TaskEventType/TaskEventEnvelope/TaskSnapshot/FeatureFlags/ApiErrorCode 扩展）
- Modify: `contracts/CHANGELOG.md`（新版本条目）
- Modify: `contracts/mock/scenarios.json`、`contracts/mock/streams/qilv-narrate-success.json`、`contracts/mock/streams/qilv-event-success.json`、`contracts/mock/validate.mjs`
- Modify: `apps/desktop/src/main/__tests__/openapi-contract.test.ts`（fixtures/streams 映射表加 qilv 条目）
- Modify: `backend/src/core/types.ts`、`backend/src/core/tasks/snapshot.ts`、`backend/src/core/tasks/runtime.ts:79`（ID 前缀映射表）
- Test: `backend/test/core/qilv-contract.test.ts`

**Interfaces（后续任务依赖）:**
- 端点：`POST /api/v1/qilv/narrate`（202 QilvTaskCreated, Idempotency-Key, scope `qilv.narrate`）、`POST /api/v1/qilv/journey/plan`（200 QilvJourneyPlanData）、`POST /api/v1/qilv/journey/event`（202 QilvTaskCreated, scope `qilv.event`）、`POST /api/v1/qilv/journey/reply`（200 QilvReplyData）、`POST /api/v1/qilv/journey/arrive`（200 QilvJourneyArriveData）。
- Schemas：`QilvNarrateRequest{sceneId}`；`QilvJourneyPlanRequest{origin,destination,waypoints?,transport:string≤20}`；`QilvJourneyEventRequest{journeyId,legIndex≥0,excludeEventIds?[]}`；`QilvJourneyReplyRequest{journeyId,eventId,choiceId?|text?≤500}`；`QilvJourneyArriveRequest{journeyId}`；`QilvLine{index,text,kind:'fact'|'story'|'link',sourceIds[]}`；`QilvSource`（复用 SourceCard）；`QilvEventData{eventId,theme:'scenery'|'people'|'food'|'condition'|'incident',narrative,options[2-3]{optionId,label},sources}`；`QilvJourneyPlanData{journeyId,distanceKm,daysApprox,waypoints[],transport{raw,category},routeForDisplay{points[][2]},capturedAt,disclaimer}`；`QilvReplyData{reply,nextLegIndex,finished}`；TaskSnapshot 新可选字段 `qilvNarration?:{lines:QilvLine[]}`、`qilvEvent?:QilvEventData`。
- 事件：`qilv.line`（data=QilvLine）、`qilv.sources`（data={sources:[SourceCard]}）、`qilv.event`（data=QilvEventData）；检索进度复用 `search.progress`。
- 错误码新增：`QILV_UNKNOWN_CITY`（404）、`QILV_JOURNEY_NOT_FOUND`（404）、`QILV_EVENT_ANSWERED`（409）。FeatureFlags 加 `qilv`。
- `core/types.ts` 导出：`QilvLine/QilvEventData/QilvJourneyPlanData/QilvReplyData/... = S['...']`；TaskEventPayloads 加三个事件。

- [ ] **Step 1.1** worktree 内安装依赖：`cd /d/kanshan-qilv-backend/backend && npm ci`（先决条件，一次性）。
- [ ] **Step 1.2** 写失败测试 `backend/test/core/qilv-contract.test.ts`：`loadContract` 后断言 ①`contract.validate('QilvJourneyPlanRequest', {...合法})` 通过、非法（transport 21 字）失败 ②`TaskEventEnvelope` 对 `{type:'qilv.line',data:QilvLine 样例}` 通过、`type:'qilv.line'` 带 sourceIds 引用任意字符串也合法（引用真实性在引擎层校验）③`TaskSnapshot` 含 `qilvNarration` 可选字段 ④mock streams `qilv-narrate-success.json`/`qilv-event-success.json` 每帧过 envelope。Run: `npx vitest run test/core/qilv-contract.test.ts` → FAIL（schema 不存在）。
- [ ] **Step 1.3** 改 `contracts/openapi.yaml` + mock（streams 内数据带 `［示意］` 前缀）+ validate.mjs（requiredScenarios 加 `qilv-narrate-success`/`qilv-event-success`；knownEvents 加 `qilv.line/qilv.sources/qilv.event`；路由数组加 5 个 `/api/v1/qilv/...`）+ desktop 映射表 + CHANGELOG。Run: `npm run api:types`（backend）+ `cd ../apps/desktop && npx vitest run src/main/__tests__/openapi-contract.test.ts && npm run mock:check` → PASS。
- [ ] **Step 1.4** `core/types.ts` 导出新类型与 TaskEventPayloads；`snapshot.ts:applyEvent` 加三分支（`qilv.line` 追加去重到 `qilvNarration.lines`；`qilv.sources` 写 `sources`；`qilv.event` 写 `qilvEvent`）；`runtime.ts:79` 改 kind→前缀映射（ask/qilv/decision）。测试（Step 1.2 的 ④已含 streams；补一条 applyEvent 单测进 qilv-contract.test.ts：line 追加、sources 覆写、event 覆写）。Run: vitest → PASS。
- [ ] **Step 1.5** 全量：backend `npm run typecheck && npm test`；desktop `mock:check`。Commit: `feat(contracts)：奇旅 V1.3 接口与 qilv 任务契约冻结（B1）`。

### Task 2（B2）：景点讲解 narration

**Files:**
- Create: `backend/src/features/qilv/scenes.ts`（11 个 sceneId→{name,city,keywords[]} 注册表，数据取自 `apps/qilv-demo/web/src/content.json` 的 scenes 键）
- Create: `backend/src/features/qilv/narration.ts`（引擎 + prompt + parseLines 校验）
- Create: `backend/src/features/qilv/routes.ts`（先只挂 `/qilv/narrate`；`app.ts` 注册插件、FeatureFlags.qilv 映射）
- Modify: `backend/src/core/engines.ts`（QilvNarrationInput 声明）、`core/services.ts`（LiveEngines 槽位 `qilvNarration`）、`core/mock.ts`（MockProfile.qilvNarration 指向 Task1 的 stream）
- Test: `backend/test/features/qilv.test.ts`

**Interfaces:**
- Consumes: `CachedZhihuSearch.search(query, count, signal)`（core/zhihu/search.ts:43）、`ModelPort.chatJson({messages,maxTokens}, signal)`、`sanitizeZhihuUrl/stripZhihuTitleSuffix`（core/zhihu/url.ts）、`toEvidence`（core/decision/evidence.ts:69）、`app.tasks.create({kind:'qilv',...})`、`withIdempotency(req,reply,'qilv.narrate',...)`、`quota.consume({resource:'generalModel'})`。
- Produces: `createQilvNarrationEngine(deps:{search, model, quota, now}): TaskEngine<QilvNarrationInput>`；`SCENES: Record<string,{name,city,keywords:string[]}>`；`parseNarration(raw:string, allowed:Map<string,QilvSource>): QilvLine[] | null`（sourceIds 必须 ⊆ allowed；非法句剔除而非整批失败，全部非法→null）。

- [ ] **Step 2.1** 失败测试（features/qilv.test.ts, describe「景点讲解」）：用 fakes.ts 的 FakeZhihu/FakeModel + makeApp(liveEngines)。用例：①成功：检索 monkey 场景关键词 → 引擎发 `search.progress`+`qilv.line`×N+`qilv.sources`+`task.done`，每句 sourceIds 均在 sources 里，`expectContract(app,res,'QilvTaskCreated')`，快照 `qilvNarration.lines` 与事件一致 ②无检索结果：FakeZhihu 返回空 → 快照 lines 含一句 `kind:'fact'` 文本「没有检索到…」且 sources 为空、任务成功 ③模型引用伪造 sourceId → 修复一次仍伪造 → 该句剔除 ④模型超时 → `task.error` retryable ⑤场景 ID 未知 → POST 400 VALIDATION_ERROR。Run → FAIL。
- [ ] **Step 2.2** 实现 scenes.ts / narration.ts（流程：keywords 拼检索 → search 3 条 → toEvidence 过滤（不可信 URL 整条丢）→ chatJson 让模型挑片段改写成 ≤8 句、输出 `{lines:[{text,kind,sourceIds}]}`、只允许引用给定 id → parseNarration 校验+一次修复（仿 decision/engine.ts:166-179）→ 逐句 emit qilv.line → qilv.sources → done；检索/模型前各扣对应额度）。Run → PASS。
- [ ] **Step 2.3** routes.ts 挂 `/qilv/narrate`（body ref('QilvNarrateRequest')，requireFeature('qilv')，mock 走 script stream、live 走新引擎）+ app.ts/engines/services/mock 注册；app.ts features() 加 `qilv`（mock 恒 true；live=model&&zhihu 配置时 true）。Run: 新增用例 ⑥mock 场景头 `x-kanshan-mock-scenario: qilv-narrate-success` 回放 stream → PASS；全量 backend 测试。
- [ ] **Step 2.4** Commit: `feat(qilv)：景点讲解——知乎检索改写为刘看山台词，逐句可溯源（B2）`。

### Task 3（B3）：旅程规划 journey-plan

**Files:**
- Create: `backend/src/features/qilv/journey-plan.ts`（城市表 + 交通归类 + 模型调用 + 降级 + journey 记录创建）
- Create: `backend/src/features/qilv/journey-store.ts`（提前在本任务建表与最小 API，B5 扩展）
- Modify: `backend/src/features/qilv/routes.ts`（挂 `/qilv/journey/plan`）、`backend/src/app.ts`（store 构造与注入）、`db.ts` 迁移注册（若表定义集中在 db.ts 则在允许清单内改 db.ts）

**Interfaces:**
- Produces: `CITIES: Record<'nanjing'|'hangzhou'|'shanghai',{name,lat,lng,aliases[]}>`；`classifyTransport(raw:string):{raw,category:'ride'|'drive'|'rail'|'bus'|'walk'|'fly'|'other'}`（≤20 字保留原文；超长在契约层 422）；`planJourney(deps,input):Promise<QilvJourneyPlanData>`（模型失败→规则降级：haversine 距离 × 类别系数、天数=距离/日均、途经点=城市表邻近连线）；`JourneyStore.create(ownerKey,plan):string(journeyId)` / `JourneyStore.get(id,ownerKey)`。
- Consumes: ModelPort.chatJson（12s AbortSignal.timeout，仿 planner.ts:150）、withIdempotency scope `qilv.plan`、quota generalModel（仅模型路径扣）。

- [ ] **Step 3.1** 失败测试（describe「旅程规划」）：①南京→杭州骑行 正常（distanceKm 200–400 区间断言、waypoints 非空、transport.category='ride'、routeForDisplay.points 首尾=两城坐标、disclaimer 含"非实时导航"）②同城（origin==destination）→ distanceKm<50、daysApprox≥1 ③未知城市 → 404 QILV_UNKNOWN_CITY ④交通方式超 20 字 → 422 ⑤模型不可用（FakeModel 抛错）→ 仍 200 且数据完整（降级路径）、capturedAt=now。Run → FAIL。
- [ ] **Step 3.2** 实现城市表/classifyTransport/planJourney（模型输出 `{distanceKm,days,waypoints[],routePoints[][]}` JSON 校验失败或超时→降级；路线点仅用于展示，直线/大圆插值即可）+ journey-store 建表（`qilv_journeys`：id/owner_key/origin/destination/transport_raw/transport_category/plan_json/status('active'|'arrived')/created_at/updated_at）。Run → PASS。
- [ ] **Step 3.3** routes 挂载（sync sendOk，scope `qilv.plan`）。全量测试。Commit: `feat(qilv)：旅程规划——距离/天数/途经估算与展示路线，模型不可用规则降级（B3）`。

### Task 4（B4）：路上事件 journey-event

**Files:**
- Create: `backend/src/features/qilv/journey-event.ts`（事件引擎：主题抽样 + 检索 + 叙事/选项生成 + 来源校验 + 授权演示缓存）
- Modify: `routes.ts`（挂 `/qilv/journey/event`）、`engines.ts/services.ts/mock.ts`（QilvJourneyEventInput、LiveEngines.qilvEvent）

**Interfaces:**
- Consumes: JourneyStore.get（校验归属与 active）；CachedZhihuSearch（query=`${transport.label} ${provinceHint} ${themeKeyword}`）；quota：zhihuSearch（缓存命中免扣，由 CachedZhihuSearch 内建）+ generalModel。
- Produces: `createQilvJourneyEventEngine(deps):TaskEngine<QilvJourneyEventInput>`；`THEMES:{key,label,queries[]}[]`（V1.3 §3.2 五类）；`parseEvent(raw,allowed)`（同 Task2 的引用校验；narrative ≤3 句；options 2–3 个）。缓存：`TtlCache`（namespace `qilv-event`，persist→SQLite snapshots，TTL 7d，`storedAt`→capturedAt 如实；demo 会话读缓存即 `dataMode:'cache'` 不冒充 live）。
- 事件落地：引擎成功后把 QilvEventData 写入 `qilv_journey_events`（本任务建表：id/journey_id/leg_index/theme/narrative_json/options_json/sources_json/status('pending'|'answered'|'skipped')/answer_kind/answer_text/reply_text/created_at/answered_at）。

- [ ] **Step 4.1** 失败测试（describe「路上事件」）：①成功：事件含 2–3 选项、narrative 每句可溯源、`expectContract('QilvTaskCreated')`、SSE 收到 `qilv.event`、快照 `qilvEvent` 就位、events 表新增 pending 记录 ②重复事件去重：excludeEventIds 含已生成的 theme+source 组合 → 换主题或换来源，不与排除集重复 ③检索无结果 → task.error retryable（提示稍后再试），不编造 ④额度不足（quota 预置耗尽）→ task.error QUOTA_EXHAUSTED ⑤模型把不可信 URL 写进来源 → sanitize 后丢弃，句子无来源则剔除 ⑥journeyId 跨 ownerKey → 404 QILV_JOURNEY_NOT_FOUND ⑦缓存命中：第二次同 query → FakeZhihu.calls 不增加、capturedAt=首次 storedAt、meta dataMode='cache'。Run → FAIL。
- [ ] **Step 4.2** 实现 journey-event.ts + 注册。Run → PASS；全量。
- [ ] **Step 4.3** Commit: `feat(qilv)：路上事件——知乎真实经历生成叙事与选项，去重与授权演示缓存（B4）`。

### Task 5（B5）：用户回应与旅程状态 journey-reply

**Files:**
- Create: `backend/src/features/qilv/journey-reply.ts`
- Modify: `routes.ts`（挂 `/qilv/journey/reply`、`/qilv/journey/arrive`）

**Interfaces:**
- Consumes: JourneyStore（事务内 `answerEvent(eventId,ownerKey,answer)`：UPDATE ... WHERE status='pending'，影响行数=0 → 409 QILV_EVENT_ANSWERED）；ModelPort.chatJson（回应用户选择/自由文本，≤300 字，12s 超时；模型失败降级为固定模板回应并标 `degraded:true` 字段? —— 不加字段，回应照发，日志记录）。
- Produces: `replyToEvent(deps,{journeyId,eventId,choiceId?,text?}):Promise<QilvReplyData>`（reply 文本、nextLegIndex、finished=最后一 leg 已 answered/skipped）；`arrive(journeyId,ownerKey)`（未答事件批量置 skipped、journey status='arrived'，返回 QilvJourneyArriveData{arrivedAt,answeredCount,skippedCount}）。

- [ ] **Step 5.1** 失败测试（describe「用户回应与旅程状态」）：①选项回应：reply 非空、事件 status='answered'、answer_kind='choice' ②自由文本（≤500）回应同上 kind='text' ③重复提交同一事件 → 409 QILV_EVENT_ANSWERED ④跨会话（另一 ownerKey 的 session）读/答 → 404 ⑤快进 arrive：剩余事件变 skipped、journey='arrived'、再次 arrive 幂等 200。Run → FAIL。
- [ ] **Step 5.2** 实现 journey-reply.ts + 两个路由挂载（reply 不套 withIdempotency——store 单向状态即幂等语义；arrive 幂等）。Run → PASS；全量。
- [ ] **Step 5.3** Commit: `feat(qilv)：事件回应一次有效、旅程状态机与快进到达（B5）`。

### Task 6（B6）：稳定性与集成

**Files:**
- Modify: 上述全部（补集成项）、`backend/src/app.ts`（若 features()/日志需补）
- Test: `backend/test/features/qilv.test.ts`（补集成 describe）+ 既有套件全绿

- [ ] **Step 6.1** 失败测试（describe「稳定性与集成」）：①narrate 幂等重放：同 Idempotency-Key 二次请求 → 同 taskId + `Idempotent-Replayed:true` ②SSE 断线重连：收 2 帧后断开、以 Last-Event-ID 重连 → 不丢不重（沿用 sse 测试手法）③取消：进行中 narrate 任务 cancel → task.error cancelled、无后续 qilv.line ④快照恢复：任务完成后 GET /tasks/:id → qilvNarration/qilvEvent 与 SSE 终态一致（lastEventId 可续订）⑤服务重启：app.close() 后重建 app（同 SQLite 文件）→ 遗留 running 任务被标 task.error('服务重启…')、旅程状态可继续 read/answer ⑥脱敏日志：日志流中不出现 Authorization 与 accessSecret（logStream 断言）。Run → FAIL（缺项）。
- [ ] **Step 6.2** 补齐实现缺口。Run → PASS。
- [ ] **Step 6.3** 全量四件套：`npm run typecheck && npm test && npm run build && npm run check:secrets`（backend）+ desktop `mock:check`。Commit: `test(qilv)：幂等/断线/取消/恢复/重启/脱敏集成（B6）`，推送并开 PR 到 `feat/qilv-demo`（不进 main）。

### Task 7（B7，暂缓——用户指示优先 B2–B6 真实闭环与前后端联调）：动态 TTS 服务端适配

**Files:**
- Create: `backend/src/features/qilv/tts.ts` + routes 挂 `/qilv/tts` + 契约（`QilvTtsRequest{text≤300}`、`QilvTtsData{audioBase64,mimeType,durationMs,words[][3]}`）
- 现状：现有方式是 `apps/qilv-demo/web/scripts/gen_tts.py`（Python edge-tts，WordBoundary 逐词时间轴）。服务端适配 = Node 直连 edge-tts WebSocket 协议或受控子进程调 Python；**先做 30 分钟 spike 定方案**，超时未定则本任务搁置，不阻塞 B1–B6。
- 测试：超时→503 UPSTREAM_UNAVAILABLE、缓存命中（同文本 sha1 键 TtlCache 24h）、文本超限 422、失败时前端可降级为纯文字（契约注明）。

---

## Self-Review 结论

- 覆盖：任务书 B1–B7 全部映射到 Task 1–7；V1.3 §1.3（讲解溯源）、§3.1–3.3（规划/事件/回应/快进）、§5 五接口 + arrive 均有归属。B7 明确可搁置。
- 类型一致性：QilvLine/QilvEventData/JourneyStore 方法名在各任务间已对齐；事件名 `qilv.line/qilv.sources/qilv.event` 全文一致。
- 比例：计划以签名与测试名为主，不含实现体。
- 风险点已入 Review Focus：伪造引用、脏链接、跨会话、模型不可用、重复提交/去重。
