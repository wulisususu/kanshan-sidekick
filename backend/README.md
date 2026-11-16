# 刘看山后端（backend/）

Fastify + TypeScript + SQLite（Node 内置 `node:sqlite`）。实现[接口规范 V1.0](../docs/api/刘看山_统一接口规范_V1.0.md)，请求校验直接使用 [`contracts/openapi.yaml`](../contracts/openapi.yaml)，Mock 数据直接读取 [`contracts/mock/`](../contracts/mock/)，不在后端复制字段。

> 当前状态：Mock 模式下全部 12 个接口可用。live 模式下**今日看山报、高赞题包、随手问、帮我拿主意（含 30 秒看懂、高赞题跳转、深入分析）都是正式实现**，接入真实知乎与 DeepSeek，已用真实凭证联调（记录见 [`docs/reference/`](../docs/reference/)）。部署、OAuth、桌面端会话持久化和双平台真机验证还没有做，所以后端与整体产品都不能称为已完成（见下方「完成情况」）。

## 快速开始

需要 Node.js **22.13+**（推荐 24 LTS）和 npm 10+。三处保持一致：`package.json` 的 `engines.node` 为 `>=22.13.0`，`.npmrc` 开启 `engine-strict`（版本不够时 `npm ci` 直接失败），服务启动时也会先检查版本，不满足就退出并说明原因。

```bash
cd backend
npm ci
npm run dev          # tsx watch，默认 mock 模式，监听 http://127.0.0.1:8787
```

验证服务是否启动：

```bash
curl http://127.0.0.1:8787/api/v1/health
```

桌面端连接本地后端：

```bash
cd apps/desktop
KANSHAN_API_MODE=http KANSHAN_API_BASE=http://127.0.0.1:8787 npm run dev
```

契约 V1.0.1 起 `platform` 接受 `linux`，Linux 开发机上的桌面端可以直接连接。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发模式（修改后自动重启） |
| `npm run build` / `npm start` | 编译到 `dist/` 并运行 |
| `npm test` | Vitest：单元测试、契约测试、SSE 集成测试 |
| `npm run typecheck` | TypeScript 严格模式类型检查 |
| `npm run api:types` | 从 `contracts/openapi.yaml` 重新生成 `src/contracts/openapi.generated.ts` |
| `npm run check:secrets` | 扫描仓库中的疑似密钥（提交前执行） |
| `npm run pack:build` | 手动生成一次高赞题包（需 live 模式 + `ZHIHU_ACCESS_SECRET`；每题 1 次知乎搜索） |
| `python3 scripts/with-keyring-secret.py -- <命令>` | Linux 开发机：从系统凭证库（zhihu-cli 保存的条目）临时注入 `ZHIHU_ACCESS_SECRET` 给子进程，不打印、不落盘；凭证库锁定时退出并提示 |
| `node scripts/zhihu-cli-relay.mjs 18932` | 开发机联调中继：后端没有配置知乎密钥时，经 zhihu-cli（密钥留在系统密钥链）取得真实响应；有调用上限，原始响应存到已忽略的 `spike/raw/relay/` |
| `node scripts/fake-upstream.mjs 18931` | 本机上游测试替身（按知乎 / DeepSeek 协议返回标注“［测试替身］”的数据），用于端到端验证 |
| `npx tsx scripts/e2e-desktop-client.ts` | 用桌面端真实 `HttpApiClient` 跑 A/B/C 端到端（`E2E_BASE`、可选 `E2E_UPSTREAM`） |

## 配置

配置只从环境变量读取。也可以在 `backend/.env` 中设置（参考 [`.env.example`](.env.example)，`.env` 不提交）。下表是常用项：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `KANSHAN_MODE` | `mock` | `mock`：所有业务数据来自共享 Mock，`meta.dataMode=mock`；`live`：使用真实适配器。生产环境禁止使用 `mock` |
| `KANSHAN_MOCK_SCENARIO` | `default` | 共享 Mock 场景名。非生产环境下，数据模式为 mock 的请求可以用请求头 `X-Kanshan-Mock-Scenario` 对单次请求覆盖（仅供开发和测试）；生产环境忽略该请求头，演示会话只能用这里配置的场景 |
| `KANSHAN_MOCK_TIME_SCALE` | `1` | Mock 事件时间轴倍率，例如 `0.1` 为 10 倍速 |
| `ALLOW_DEMO_SESSIONS` | `false` | live 模式下是否允许 `demoMode=true` 的会话（这类会话拿到演示数据） |
| `DATABASE_PATH` | `data/kanshan.db` | SQLite 文件路径；测试使用 `:memory:` |
| `SESSION_TTL_MINUTES` / `SESSION_RENEW_GRACE_HOURS` | `120` / `24` | 会话有效期；过期后仍可凭旧 token 续期（继承任务归属）的宽限期 |
| `TRUSTED_PROXIES` | 空 | 可信反向代理的 IP 或 CIDR，逗号分隔；为空时忽略转发头并按直接连接的 IP 限流 |
| `ZHIHU_ACCESS_SECRET` / `DEEPSEEK_API_KEY` | — | 上游密钥，**只放在后端环境变量中**。live 模式下：缺知乎则随手问和帮我拿主意关闭；缺 DeepSeek 则帮我拿主意关闭、随手问没有降级回答 |
| `QUOTA_*` | 见 `.env.example` | 每日额度、预留比例和计数时区 |
| `ZHIHU_API_BASE` / `DEEPSEEK_API_BASE` | 官方地址 | 必须 https；仅 127.0.0.1 / localhost 允许 http（本机测试替身） |
| `BACKGROUND_JOBS` | `true`（test 环境 `false`） | live 模式且配置了知乎时运行题包刷新与 quota 校准 |
| `HIGH_VOTE_REFRESH_HOURS` / `HIGH_VOTE_MAX_QUESTIONS` | `24` / `40` | 题包刷新间隔（0 关闭）、每次最多搜索的问题数 |
| `QUOTA_CALIBRATION_MINUTES` | `30` | 官方 quota 校准间隔（0 关闭） |

经 HTTP 代理出网的服务器，启动时额外设置 `NODE_USE_ENV_PROXY=1`，Node 才会使用 `HTTPS_PROXY`。

生产部署在反向代理之后时，只把实际代理的地址或受控网段填入 `TRUSTED_PROXIES`，例如 `127.0.0.1,::1`。代理必须清理或正确追加客户端转发头，并限制后端只能从受信任的代理访问；不要信任可由普通客户端访问的共享网络。没有可信代理时留空即可。

密钥在代码中用 `Secret` 类型包装。序列化、`inspect` 和配置摘要里都只显示 `[secret]`。日志会脱敏 Authorization 头；异常只记录类型、错误码、上游分类和**核验过的**调用栈帧（`core/log.ts` 的 `safeError`），**不记录异常消息**，因为消息里可能有上游请求内容、用户问题或密钥。调用栈先按 `name: message` 精确切掉头部，剩余每行都必须符合 V8 栈帧格式，否则整段不输出（多行消息无法伪造栈帧混进日志）。有测试保证密钥、会话 token 和用户问题不出现在任何响应或日志中。

## 目录与负责人

```text
backend/src/
  index.ts / app.ts        入口与组装
  contracts/               openapi-typescript 生成的类型（不要手改）
  core/                    公共能力：各业务模块只调用，修改需走契约变更流程
    config.ts              配置与 Secret
    errors.ts              统一错误码 AppError、上游错误 UpstreamError
    http.ts                { data, meta } / { error, meta } 包装
    contract.ts            加载 openapi.yaml，Ajv 2020 请求校验
    session.ts             匿名会话、数据模式、功能开关
    quota.ts               自建每日计数、全局预留、设备软上限、quota 校准
    cache.ts               TTL 缓存 + 并发去重 + 过期兜底 + SQLite 持久化
    idempotency.ts         Idempotency-Key
    engines.ts             QuickAskEnginePort / DecisionEnginePort 及 Mock 实现
    mock.ts                共享 Mock 读取
    zhihu/port.ts          知乎适配器接口
    zhihu/http.ts          HttpZhihuAdapter：鉴权头、超时、错误码映射、字段解析、直答 SSE
    zhihu/search.ts        带额度与缓存的知乎搜索（随手问来源）
    upstream.ts / text.ts  上游 HTTP 与 SSE 工具；不可信文本清洗
    ask/engine.ts          LiveQuickAskEngine：随手问真实引擎（直答流、来源、降级、熔断）
    model/deepseek.ts      DeepSeekModel：通用模型（随手问降级、决策台检索计划与结构化分析）
    decision/              LiveDecisionEngine：检索计划、证据集、结构化分析与校验、深入分析
    zhihu/url.ts           可信链接清洗、问题/回答 ID 解析（A/B/C 共用）
    model/port.ts          通用模型（DeepSeek）接口
    tasks/                 TaskRuntime、事件快照、SSE、Mock 回放引擎
  routes/                  sessions / health / usage / tasks
  jobs/                    题包每日刷新（pack-refresh）、quota 校准、手动生成 CLI
  features/
    daily-brief/           今日看山报：GET /brief
    high-vote-game/        高赞猜猜猜：GET /game/high-vote/pack、题包存储与生成
    quick-ask/             随手问：POST /ask 校验、会话归属、来源卡映射与追问上下文
    decision/              帮我拿主意：/decision/plan、/decision、/decision/{id}/deepen（校验与深入分析前置检查）
```

模块边界（规范 §1）：各业务模块的代码只放在自己的 `features/<模块>/` 目录。修改 `core/**`、`contracts/**` 或接口字段时，先走契约变更流程：依次更新规范、`openapi.yaml`、Mock 和 CHANGELOG，然后各模块再改代码。

每个模块的口径说明见各自目录下的 README：[看山报](src/features/daily-brief/README.md)、[高赞题包](src/features/high-vote-game/README.md)、[随手问](src/features/quick-ask/README.md)、[决策台](src/features/decision/README.md)。

## 公共约定（写业务代码前必读）

- **响应**：成功时用 `sendOk(req, reply, data, dataMode)`；失败时抛 `AppError('CODE')`，由全局错误处理统一包装。不要自己拼 `{ error }`。
- **dataMode 必须如实标注**：现取上游填 `live`；读缓存或存储的快照填 `cache`，如果是失败后兜底的旧值，还要带 `stale=true`；演示数据填 `mock`。
- **缺失值**统一填 `null`，不要用 `""` 或 `0` 代替。作者缺失也保持 `null`，前端会显示为「匿名用户」。
- **知乎链接**一律经过 `sanitizeZhihuUrl` 清洗；问题和回答的 ID 只用 `parseZhihuRef` 从 URL 中解析，禁止用 ContentID 冒充 answerId。
- **调用上游前**先执行 `quota.consume()` 扣额度，并通过 `TtlCache.getOrLoad()` 去重和缓存。不要各自写无限重试；`429/503` 的重试统一由服务端控制。
- **任务**：用 `app.tasks.create({ engine })` 创建，引擎内用 `ctx.emit(type, data)` 推送规范事件，所有上游调用都要传入 `ctx.signal`。非生产环境下每个事件都会按契约校验，字段写错会让任务以 `task.error` 结束。
- **题包等提前生成的快照**填 `cache`，同时给出生成时间和抓取时间；没有数据时返回空列表，不是错误。
- **额度 `remaining`** 是普通用户当前可用额度（`QuotaManager.available()`，已扣除已用量和预留量），不一定等于 `limit - used`。
- **未知路由**返回 404 + `VALIDATION_ERROR`（「接口不存在」），暂不单独设错误码；`/api/v1/` 下先鉴权，未登录返回 401。
- **类型**一律从 `core/types.ts` 引入（来源是生成的 OpenAPI 类型），不要手写同名接口。

## 任务系统（API-10/11/12）

- 任务状态由服务端持有。关闭面板、SSE 断线、客户端离线都**不会**取消任务，只有 `POST /tasks/{id}/cancel` 会取消。取消是幂等的，已结束的任务保持原状态不变。
- 事件按 `seq` 写入 SQLite，事件 ID 格式为 `{taskId}:{seq}`。重连时带上 `Last-Event-ID` 可以续传。任务结束超过 `TASK_EVENT_RETENTION_MINUTES` 后事件日志会被清理，此时续传返回 `409 EVENT_CURSOR_EXPIRED`，客户端应改为查询快照。
- 任务结束超过 `TASK_RETENTION_HOURS` 后会被删除，查询返回 `404 TASK_NOT_FOUND`（客户端应视为「结果未知」，不是失败）。
- **归属**：`deviceId` 是客户端自报的，不是身份凭证。每个会话有一个服务端随机生成、不下发的 `ownerKey`，任务、追问会话、幂等记录都属于它；不属于本归属的任务一律返回 404。
- **跨会话恢复**：`POST /sessions` 时在 `Authorization` 中携带上一个会话 token（同一 deviceId、未吊销、过期后仍在 `SESSION_RENEW_GRACE_HOURS` 内），新会话继承 `ownerKey`。旧 token 在新会话**首次被使用时**才吊销，所以续期响应丢失时可以用旧 token 安全重试（之前未使用的继任会话随之作废）。携带的 token 无法续期时返回 `401`（`details.reason=renewal_rejected`），不会悄悄换成新归属。不带 token 只会得到新归属，知道别人的 deviceId 和 taskId 也无法访问其任务。
- **深入分析**只复用证据完整、且数据模式一致的父任务。「完整」由决策引擎在写完最后一批 `decision.evidence` 后调用 `ctx.markEvidenceComplete()` 显式标记，**不按 `search.progress` 的数字推断**（进度可能先于最后一批证据）。演示任务的证据不能进入真实分析，演示追问会话也不能在真实模式下继续。
- 创建后在引擎启动前就被取消的任务，引擎不会启动；清理只删除已结束的任务。
- 进程重启时，仍在运行的任务会被标记为 `failed`，`retryable=true`，原因如实写明「服务重启，任务已中断」。
- 心跳是注释帧 `: keep-alive`，默认每 15 秒一次。发出终态事件后服务器会主动结束响应。

## 完成情况

已完成（公共能力）：工程搭建、配置与 Secret、统一错误、请求 ID 与脱敏日志、健康检查、匿名会话与续期、额度管理、TTL 缓存与去重、Idempotency-Key、限流、通用任务系统与 SSE、Mock 模式全部接口。

已完成（live 正式实现：今日看山报、高赞题包、随手问）：

1. **知乎适配器 `HttpZhihuAdapter`**：鉴权头、超时、错误码映射、字段解析（空字符串 → null、秒级时间戳 → ISO、实测字段 Headline / CreateTime）、直答 SSE（只认 `finish_reason=stop` / `[DONE]` 为完成）；定时 quota 校准（`jobs/quota-calibration.ts`）。
2. **看山报 live**、**题包生成**与**每日调度**（`jobs/pack-refresh.ts`）、**来源卡映射与追问上下文**。
3. **随手问引擎**：直答流式、设备软上限、30001 熔断、只在有知乎来源时降级到 DeepSeek（依据与展示的来源卡一一对应）。
4. **DeepSeek `ModelPort` 实现**（`streamText` / `chatJson`）。
5. **启动保护**：生产环境拒绝 mock 模式和本机 http 上游（测试替身）；live 模式缺密钥、上游不是官方地址或关闭后台任务时启动日志给出提示，`/health` 为 `degraded`。

已完成（live 正式实现：帮我拿主意，口径见 [决策台 README](src/features/decision/README.md)）：

1. **检索计划**：DeepSeek 拆 2–3 个可编辑角度（超时 / 额度不足 / 输出不合格时改用规则拆分），不搜索、不启动分析；从热榜 / 高赞题进入时第一个角度是原问题。
2. **证据先行**：各角度并发 `zhihu_search`（按查询缓存 6 小时），每个角度完成就推 `search.progress` 与新增 `decision.evidence`；证据去重、可信链接、匿名为 `null`、摘录截断、带真实抓取时间。
3. **结构化分析与校验**：DeepSeek JSON 输出；校验字段、evidenceId、共识 ≥2 条证据、无网址、不拿赞同数当论据，最多修复一次，仍不合格只保留证据卡并 `task.error`。模型输入不含赞同数、作者和网址。
4. **失败处理**：空结果如实成功（无报告）、部分角度失败继续分析并在局限中说明（证据集不完整，不能深入分析）、全部失败 / 额度不足 / 模型异常时保留已得证据；取消后不再调用任何上游。
5. **深入分析**：只复用完整、同数据模式、已结束父任务的证据，不再调用知乎。
6. **语义核对（契约 V1.1）**：结构校验后逐条对照观点与引用的回答，删掉不支持的、标出无法确认的，核对失败如实标“未完成核对”。
7. **相似证据**：同一来源（链接参数不同）只算一条；内容几乎相同的证据分组，共识按不同来源计数（`evidenceGroups`）。
8. **证据完整状态**：决策任务快照与终态事件带 `evidenceComplete`；快照带 `lastEventId` 供重启后续订。

实现经过：A/B/C 最初在 `sample/abc-reference` 分支作为参考实现完成并做真实联调，随后在 `codex/live-abc-implementation` 处理独立复核意见、转为正式实现（对照说明见 [`docs/reference/ABC_参考实现对照说明.md`](../docs/reference/ABC_参考实现对照说明.md)）。

未完成：

1. 部署：HTTPS 反向代理需关闭 SSE 缓冲；单实例部署。
2. 知乎账号绑定与收藏夹：代码、契约 V1.2、Mock 与测试已完成（`src/features/zhihu-account/`），**默认关闭**——缺 App ID / App Key、公网 HTTPS 回调和官方对 `state` 的确认，真实授权未做。方案与开启步骤见 [联调交接](../docs/reference/收藏夹授权联调交接_2026-11-16.md)；配置项见 `.env.example`。
3. 桌面端重启恢复已实现（加密会话记录 + 快照续订），Windows 真机未验证；Linux 无钥匙串时按设计不保存。
4. 决策台的可选能力：`question_answers` 扩展覆盖（可选，未接入）；语义核对由通用模型判断，不是人工审核。
5. Windows / macOS 真机验证。
