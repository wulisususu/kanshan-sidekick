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

## I3 真实 HTTP 联调

### 新增
- **景点实时讲解**（I3-2）：来源抽屉里新增“知乎实时讲解”区块（`stage/LiveNarrationPanel.tsx` + `stage/liveNarration.ts`）。流程是 `/qilv/narrate` → SSE 逐句显示 → 来源卡按 url 对应。只显示文字，不配录音，不拿静态脚本的配音冒充动态台词；原有静态台词、配音和来源列表都没动。状态按场景保存，taskId 记在 sessionStorage，刷新后按 taskId 重新订阅或查快照，不重复创建任务。支持取消；失败、断线结果未知时如实显示。
- **跨真实 HTTP 的联调测试**：`apps/qilv-demo/web/src/integration/qilv.live.test.ts`，运行 `npm run test:integration`。它以子进程启动真实 Fastify（`backend/src/index.ts`），以及 `backend/scripts/fake-upstream.mjs` 上游替身。前端的 `SessionManager → httpTransport → QilvApiClient → JourneyController` 直接用真实 fetch 调用，不经过 mockTransport 和 jsdom。
- **上游替身**：`fake-upstream.mjs` 增加了奇旅讲解、路上事件、回应的 JSON 响应。只引用提示词里给出的来源 url，与后端校验规则一致；规划请求不给估算，用来验证规则降级。
- **浏览器实拍**：`apps/qilv-demo/_e2e/journey-live.mjs`。链路是 Chrome → Vite 5180（`/api/v1` 代理）→ Fastify 8787（mock）。

### 结果（2026-11-18）

`npm run test:integration`：**22/22 通过**（约 18s）。

| 场景 | 后端 | 结果 |
|---|---|---|
| 会话申请（dataMode=mock、features.qilv） | mock | 通过 |
| 讲解 monkey / hz-bridge：taskId → SSE → 来源 url 对应 → 快照一致 | mock | 通过 |
| 旅程 南京→杭州、杭州→南京（骑行）：规划 → 画卷路线 → 事件 → 回应 → 第二段 → 快进 → 服务端确认 → 到达后 409 | mock | 通过 |
| 刷新恢复：新控制器按存储恢复旅程，并按 taskId 取回事件 | mock | 通过 |
| 重复回应（同 key 回放、不同 key 409）、并发到达结果一致 | mock | 通过 |
| 未知城市、无效 Bearer（续期被拒后重新领取）、会话过期续期（继承归属）、他人会话 404 | mock | 通过 |
| SSE 中途断开续传（`task-reconnecting`）、断开且快照不可得（`task-result-unknown`）→ 报错不当成功 | mock | 通过 |
| 游标过期（409）→ 查快照；取消 → cancelled | mock | 通过 |
| 服务重启：生成中的事件被标为失败（可重试）、主题释放后重试成功、会话仍有效 | mock（同一 SQLite 文件） | 通过 |
| 后端不可达：会话失败可见、旅程自动离线并标记 | 无 | 通过 |
| FEATURE_DISABLED：只提供离线演示，不自动切换 | live，未配置密钥 | 通过 |
| live 讲解 / 旅程（规则降级估算）/ 回应 / 到达 | live + 替身 | 通过 |
| 上游模型不可用（UPSTREAM_UNAVAILABLE，可重试） | live + 替身 | 通过 |
| QUOTA_EXHAUSTED：讲解失败、不产出台词 | live + 替身，`QUOTA_GENERAL_MODEL=0` | 通过 |

`node _e2e/journey-live.mjs`：**50 项检查全部通过**。
- 共 20 次 API 调用，全部 2xx：sessions 1、plan 2、event 3、reply 2、arrive 2、narrate 3、SSE 7。
- 页面刷新后复用会话，没有重新申请。
- 没有控制台错误。

截图在 `docs/qilv/screenshots/i3-*.jpg`：
- 南京→杭州：路上、事件卡、刷新后恢复、到达；
- 杭州→南京：事件、到达；
- 猕猴世界、断桥的实时讲解。

### 没有覆盖到的部分
- **没有接真实知乎和 DeepSeek**：本阶段的 live 链路走的是本机上游替身，验证的是协议和代码路径，不代表真实内容质量。用真实凭证联调需要在后端 `.env` 配置密钥后另行执行；按要求，本阶段不上线公网。
- **浏览器里没有模拟断网**：SSE 断线续传、游标过期、服务重启这几项由上面的 node 联调覆盖；浏览器只覆盖了刷新恢复。

### 测试稳定性（前端）
- 偶发的 `Vitest caught 1 unhandled error … ReferenceError: window is not defined`（报错来自 `Sandbox.test.tsx`）：点击不可进入的城市后，Sandbox 起了一个 800ms 的复位定时器，组件卸载时没有清掉。测试环境拆除后定时器才触发，回调里还在更新 React 状态。修复：卸载时清除定时器，并补了单测。修复后在 tsc 和 vite build 并发运行的负载下连续 4 轮全量测试，都没有再出现未处理错误；修复前 2 轮里复现过 1 次。
- 前端新增 `@types/node` 开发依赖，只给 `src/integration`（node 环境的联调测试）做类型检查。这部分有单独的 `tsconfig.integration.json`，Node 的类型不会进入浏览器代码的类型检查。

## I4 完整回归（服务器 afu 的 Docker 容器内执行）

开发机不再跑验收。验收在服务器 124（`ssh afu`）的 Docker 里隔离执行，见 `deploy/qilv-it/`：
- 镜像：`node:22-alpine` + Chromium + 中文字体；
- 限制：`--cpus 2 --memory 1600m`，不映射端口，不读取真实密钥；
- 宿主机上的 `kanshan-backend` 服务全程 `active`，没有被触碰。

2026-11-18 结果（`f22dfb7` + I4 工作区，Node 22.23.3）：**21/21 全部通过，容器退出码 0。**

| 步骤 | 结果 |
|---|---|
| 城市目录校验、`sync --check`、共享 Mock 校验 | 通过 |
| 后端 `api:types`（生成结果与提交一致）、`typecheck`、`npm test`（371 通过 / 4 跳过）、`build`、`check:secrets` | 通过 |
| 前端 `npm test`（357）、`typecheck`（含 node 联调代码）、`build`、`test:integration`（22，真实 Fastify） | 通过 |
| `journey-live.mjs`（真实后端，50 项）：共 20 次 API 调用，全部 2xx | 通过 |
| `walk.mjs`、`walk-qh.mjs`、`sandbox.mjs`（24）、`routes.mjs`（23）、`hangzhou.mjs`（17） | 通过 |
| `journey.mjs`（停掉后端后验证离线降级，26 项） | 通过 |

### 本阶段改动
- **新增 `deploy/qilv-it/`**：`Dockerfile`、`run.sh`（全量验收）、`probe.mjs`（页面加载诊断，也用作 Vite 预热）、`counts.sh`（汇总测试数量）、`README.md`。
- **E2E 脚本**：
  - 新增两个环境变量：`E2E_NAV_TIMEOUT`（导航超时，默认 30s）和 `E2E_SLOW`（固定等待的倍率，默认 1）。容器里 Chromium 是软件渲染，又只分到 2 核，所以容器内分别设为 90s 和 2.5。这只拉长等待时间，断言不变。
  - `journey.mjs` 的前提改为“后端不可达”（经代理返回 5xx，或未配代理时返回 404），并新增一条检查：数据来源必须标为离线演示。
- **容器里浏览器 E2E 用生产构建 + `vite preview`**：preview 同样代理 `/api/v1`。开发服务器在容器里首屏冷启动要 13–18s，生产构建约 6s，也更接近实际部署。
- **`apps/qilv-demo/README.md`**：新增“连接后端（联调）”一节，说明 Mock / 受控 Live / 正式部署 / 后端不可达四种模式，以及测试命令。

### 非阻塞记录
- **刘看山官方 GIF 不在仓库里**（IP 限制，`.gitignore` 已排除）。`walk` / `walk-qh` 会记录 `pet/*.gif` 请求失败，界面显示中性占位，这两个脚本本身照常通过。
- **`apps/qilv-demo/_e2e/package-lock.json` 没有提交**：主工作区里它同样是未跟踪状态，维持原样。
- **验收在服务器上跑一次约 25 分钟**，主要耗时在容器内的浏览器 E2E。

## 合并前补丁：回应幂等 Key 跨刷新保留

**问题**：`JourneyController.replyKeys` 只存在内存里。如果服务端已经处理了回应，但 HTTP 响应在路上丢了，用户刷新页面后再重试，会生成新的 `Idempotency-Key`，结果收到 409 `QILV_EVENT_ANSWERED`，前端和服务端的状态就对不上了。

**修复**（`apps/qilv-demo/web/src/journey/controller.ts`）：
- 尚未确认成功的回应 Key（eventId → Key）写进旅程的持久化状态 `PersistedJourney.replyKeys`。Web 端存在 sessionStorage，和旅程其他状态放在一起。
- 新 Key **在发请求之前就落盘**：即使请求发出后页面立刻被关闭，刷新后也能用同一个 Key 重试。
- 回应确认成功后删除对应的 Key；`reset()` 时清空。
- 旧版存储里没有 `replyKeys` 字段，按空处理，照常恢复。
- Key 是客户端随机生成的请求标识，不是凭据。会话 token 仍然只由 `SessionManager` 保存，不在旅程存储里（有测试断言）。会话与旅程恢复的原有逻辑不变。

**TDD**：
- 单测（`controller.test.ts`）用模拟服务端：按 Key 回放，换 Key 返回 409。修复前用例失败，失败信息是“刷新后必须沿用第一次的 Idempotency-Key”；修复后通过。
- 真实 HTTP 用例（`qilv.live.test.ts`）：第一次回应由真实 Fastify 处理（200），客户端丢掉响应；然后从同一份存储重建控制器，再次回应。修复后第二次请求的 Key 与第一次相同，服务端返回 200 和 `Idempotent-Replayed: true`，界面拿到第一次的回应，旅程继续推进到到达。把修复前的 `controller.ts` 挂进容器跑同一用例会失败（Key 不同），换回修复后通过。

**验收脚本**：
- 新增 `deploy/qilv-it/push.ps1`：用临时索引把工作区（含未提交改动）打包上传，并构建镜像。
- 新增 `deploy/qilv-it/quick.sh`：容器内只跑相关测试的定向验收。
- 排查中发现 `push.ps1` 第一版有两个问题：一是 PowerShell 5.1 把不带 BOM 的 UTF-8 脚本按 ANSI 读，中文注释破坏了引号；二是 `$ErrorActionPreference='Stop'` 让 git 输出的换行符提示中断了 `git add`，导致未提交改动没打进包。现在脚本存为带 BOM 的 UTF-8，并改为逐步检查退出码。

**完整回归**（服务器 afu 的 Docker 内，镜像 `qilv-it:i5`）：21/21 全部通过，容器退出码 0。
- 后端 371 通过 / 4 跳过；
- 前端 361（新增 4 条）、typecheck、build；
- 真实 HTTP 联调 23（新增 1 条）；
- 浏览器 E2E：`journey-live`（50 项）、`walk`、`walk-qh`、`sandbox`（24）、`routes`（23）、`hangzhou`（17），以及停掉后端后的 `journey`（26 项）。

宿主机 `kanshan-backend` 全程 `active`。

本补丁之后，集成阶段不再加新功能，进入合并验收。
