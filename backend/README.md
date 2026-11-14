# 刘看山后端（backend/）

Fastify + TypeScript + SQLite（Node 内置 `node:sqlite`）。实现[接口规范 V1.0](../docs/api/刘看山_统一接口规范_V1.0.md)，请求校验直接使用 [`contracts/openapi.yaml`](../contracts/openapi.yaml)，Mock 数据直接读取 [`contracts/mock/`](../contracts/mock/)，不在后端复制字段。

> 当前状态：**骨架和公共接口已经可以运行和测试**。Mock 模式下全部 12 个接口可用，可以直接和桌面端联调。live 模式下真实知乎接入、随手问引擎和决策引擎尚未实现，相关接口会如实返回错误，不会伪造数据（见下方「完成情况」）。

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
| `ZHIHU_ACCESS_SECRET` / `DEEPSEEK_API_KEY` | — | 上游密钥，**只放在后端环境变量中** |
| `QUOTA_*` | 见 `.env.example` | 每日额度、预留比例和计数时区 |

生产部署在反向代理之后时，只把实际代理的地址或受控网段填入 `TRUSTED_PROXIES`，例如 `127.0.0.1,::1`。代理必须清理或正确追加客户端转发头，并限制后端只能从受信任的代理访问；不要信任可由普通客户端访问的共享网络。没有可信代理时留空即可。

密钥在代码中用 `Secret` 类型包装。序列化、`inspect` 和配置摘要里都只显示 `[secret]`。日志会脱敏 Authorization 头；异常只记录类型、错误码、上游分类和**核验过的**调用栈帧（`core/log.ts` 的 `safeError`），**不记录异常消息**，因为消息里可能有上游请求内容、用户问题或密钥。调用栈先按 `name: message` 精确切掉头部，剩余每行都必须符合 V8 栈帧格式，否则整段不输出（多行消息无法伪造栈帧混进日志）。有测试保证密钥、会话 token 和用户问题不出现在任何响应或日志中。

## 目录与负责人

```text
backend/src/
  index.ts / app.ts        入口与组装（队长）
  contracts/               openapi-typescript 生成的类型（不要手改）
  core/                    队长维护：A/B/C 只调用，不修改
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
    zhihu/port.ts          知乎适配器接口（真实实现待接入）
    zhihu/url.ts           可信链接清洗、问题/回答 ID 解析（A/B/C 共用）
    model/port.ts          通用模型（DeepSeek）接口
    tasks/                 TaskRuntime、事件快照、SSE、Mock 回放引擎
  routes/                  sessions / health / usage / tasks（队长）
  features/
    daily-brief/           队友 A：GET /brief
    high-vote-game/        队友 B：GET /game/high-vote/pack、题包存储与生成
    quick-ask/             队友 C：POST /ask 校验、会话归属、来源卡映射
    decision/              队长：/decision/plan、/decision、/decision/{id}/deepen
```

规范 §1 规定：**A 只改 `features/daily-brief/**`，B 只改 `features/high-vote-game/**`，C 只改 `features/quick-ask/**`**。修改 `core/**`、`contracts/**` 或接口字段时，先走契约变更流程：队长依次更新规范、`openapi.yaml`、Mock 和 CHANGELOG，然后各模块再改代码。

每个模块的说明和待办见各自目录下的 README：[看山报](src/features/daily-brief/README.md)、[高赞题包](src/features/high-vote-game/README.md)、[随手问](src/features/quick-ask/README.md)、[决策台](src/features/decision/README.md)。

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

已完成：

- 工程搭建：TypeScript strict、Vitest，以及启动、构建和测试脚本。
- 配置管理：环境变量和 `.env` 读取、取值校验、Secret 包装；生产环境禁止 mock 模式。
- 统一错误处理：规范 2.2 的全部错误码。请求校验失败时返回 `details[{field, reason}]`；未知异常脱敏后返回。
- 请求 ID 和日志：支持 `X-Request-Id`，日志脱敏 Authorization。
- 健康检查：返回 ok 或 degraded；数据库不可用时返回非 2xx。
- 匿名会话：token 只保存哈希；服务端签发归属凭据，支持携带旧 token 续期（轮换吊销）；live 模式默认拒绝演示会话；功能开关如实反映当前可用能力。
- 额度管理：自建每日计数、20% 预留、设备软上限、按配置时区切分计数日、quota 只能调高的校准。`/usage` 返回这些计数。
- 公共基础：TTL 缓存与请求去重、Idempotency-Key、全局频率限制（429 + Retry-After）。
- 通用任务系统：TaskRuntime（创建、取消、快照、事件持久化、检索完整性、清理、重启恢复）和 SSE（重放、心跳、游标过期，以及 `task-reconnecting` / `task-result-unknown` 两种断线演示）。
- Mock 模式：全部 12 个接口都符合契约，覆盖规范 §10 的所有共享 Mock 场景。用桌面端真实的 `HttpApiClient` 跑过一遍端到端联调，结果正常。
- 预留接口：`ZhihuPort`、`ModelPort`、`QuickAskEnginePort`、`DecisionEnginePort`，以及 A/B/C 各自的服务入口和待办；live 验收清单写成了 `it.todo`。

未完成（按依赖顺序）：

1. **知乎适配器 `HttpZhihuAdapter`**（队长）：鉴权头、超时、错误码映射、字段解析，以及定时 quota 校准。
2. **看山报 live**（A）、**题包生成与每日调度**（B 写 `buildQuestionPack`，队长写调度）、**来源卡映射**（C）：依赖第 1 项。
3. **随手问引擎**（队长）：直答流式输出、设备软上限，以及额度不足时降级到 DeepSeek。依赖第 1 项和 `ModelPort`。
4. **DeepSeek `ModelPort` 实现与决策引擎**（队长）：并发检索、先推证据、结构化分析、证据 ID 校验（最多修复一次），以及深入分析。
5. 部署：HTTPS 反向代理需关闭 SSE 缓冲；单实例部署。
6. OAuth 与个人数据：规范 V1.0 默认关闭，未实现。
7. 桌面端目前只在内存中保留上一个会话 token：同一次运行内会话过期可以续期恢复，**应用重启后还不能恢复旧任务**。需要把 token 存进系统安全存储（Linux 没有安全存储时不保存）。
