# API Contract Changelog

## 2026-12-03 — V1.4 主动式收藏陪伴（相似发现）

- 新增 tag `Favorites Companion`：`POST /api/v1/favorites/discover`。请求 `FavoritesDiscoverRequest`（1–3 条收藏摘要 `seeds`、≤5 个 `focusKeywords`、≤50 个 `excludeUrls`、`mode: proactive | chat-recall`），响应 `FavoritesDiscoverData`（`opener` / `reason` / `suggestedPrompt` / ≤3 条真实知乎 `items` / `queries` / `generatedBy: model | template`）。
- 不传任何知乎凭证；搜索走既有 6 小时缓存；模型可选（超时降级为模板），失败不整条报错。
- 新增设备级额度 `discoverDevice`（默认每天 20 次，`QUOTA_DISCOVER_PER_DEVICE`），出现在 `GET /usage` 的 `resources` 里（`scope: device`），不占 `askDevice` / `planDevice` / `decisionDevice`。
- 向后兼容：只新增路由与可选资源。旧服务返回 404 时，桌面端退到个人 Access Secret 本机直连或老收藏回顾。

## 2026-12-03 — V1.3 决策报告跟进动作

- `DecisionReport.followUp?`：`{ kind: 'clarify', questions: string[1..3], source?: 'tradeoff' | 'analysis' }` 或 `{ kind: 'search', subQuestion }`。一个报告最多一个动作；缺失表示照常展示（旧快照、旧服务）。
- 动作只是建议：客户端带用户回到可编辑问题 / 检索计划，确认后照常 `POST /decision/plan`、`POST /decision`，服务端不自动检索。向后兼容：旧客户端忽略该字段即可。

## 2026-12-03 — 真实服务数据

- 响应的 `meta.dataMode` 只取 `live` 或 `cache`。
- 兼容旧客户端传 `demoMode=false` 领取会话。请求 `demoMode=true` 返回 `403 FEATURE_DISABLED`。
- `ZhihuBindStart.openUrl` 固定返回系统浏览器打开的授权入口。

## 2026-11-29 — V1.2.1（公开免码，只改说明与默认值，接口形状不变）
- 服务端 `REQUIRE_ACCESS_CODE` 默认改为 false：不带 `accessCode` 也能 `POST /sessions`；体验码保留为应急收紧开关。
- 创建 AI 任务的接口（`POST /ask`、`/decision/plan`、`/decision`、`/decision/{taskId}/deepen`）在真实数据下按计数主体（有体验码按体验码，否则按 deviceId）扣单设备每日额度、按出口 IP 扣每日总数，并单独每 IP 每分钟限流；超出返回已文档化的 429 `QUOTA_EXHAUSTED` / `RATE_LIMITED`。
- `GET /usage` 新增设备级资源 `askDevice`、`planDevice`、`decisionDevice`（`scope: device`）；IP 级计数不在 `/usage` 里出现。向后兼容：旧客户端按 key 取用，忽略不认识的资源即可。

## 2026-11-16 — V1.2（知乎账号绑定与收藏夹）
- 新增 tag `Zhihu Account`：`GET/DELETE /api/v1/zhihu/account`、`POST /api/v1/zhihu/account/bind`、`POST /api/v1/zhihu/account/confirm`、公开的 `GET /api/v1/zhihu/oauth/begin`（302）与 `GET /api/v1/zhihu/oauth/callback`（HTML）、`GET /api/v1/zhihu/favlists`、`GET /api/v1/zhihu/favlists/{favlistId}/items`、`GET /api/v1/zhihu/collections/recent`。
- 新组件：`ZhihuAccountStatus`、`ZhihuAccount`、`ZhihuAccountData`（含 `lastFailure`、`remoteRevoke`）、`ZhihuBindStart`、`ZhihuConfirmRequest`、`ZhihuFavlist(s)Data`、`ZhihuFavItem`、`ZhihuFavItemsData`；响应 `ZhihuNotBound`。
- `ApiErrorCode` 增加 `ZHIHU_NOT_BOUND`、`ZHIHU_AUTH_EXPIRED`（均 409，不复用 401，避免客户端误以为应用会话失效而重新领取会话）。
- `FeatureFlags.oauth`：Mock 服务为 true（示意数据，`contracts/mock/fixtures/zhihu-favorites.json`）；live 服务只有配置齐全并 `ZHIHU_OAUTH_ENABLED=true` 才为 true。
- 收藏夹 ID（官方 Int64 `UrlToken`）与分页偏移以字符串传递，避免精度丢失。
- 访问控制：`SessionRequest.accessCode?`（体验码）；新错误码 `ACCESS_CODE_REQUIRED`（403），`POST /sessions` 增加 403 响应。服务端开启体验码（生产默认）时必填；停用后其会话访问需授权接口返回 403。
- 授权回调默认必须带回与本次尝试一致的 `state`，缺失即拒绝；只有服务端显式 `ZHIHU_OAUTH_ALLOW_MISSING_STATE=true` 才放宽。
- 向后兼容：旧客户端不调用新路由即可；未开启体验码的服务端行为不变。

## 2026-11-16 — V1.1（参赛功能完善）
- 决策报告语义核对：`Claim.verification?: supported | uncertain`；`DecisionReport.verification?: { status: checked | unavailable, removed, uncertain }`。核对判定不支持的观点直接删除；`verification.summary?: checked | revised | withheld | unchecked` 表示顶部摘要与核对后观点是否一致（用到被删观点时改写或不展示，见 ReportVerification）；缺失字段表示未核对（旧报告或核对未完成），前端不得显示为已核对。均为可选字段，向后兼容。
- `DecisionReport.evidenceGroups?: string[][]`：内容几乎相同（转载、搬运后小改）的证据组；组内每条仍保留自己的 ID 和链接，但只算一条独立来源，共识至少来自 2 个不同来源。缺失表示没有这样的组。
- 证据完整状态：决策任务的 `TaskSnapshot.evidenceComplete?: boolean` 以及终态事件 `task.done` / `task.error` 的 `evidenceComplete?: boolean`。每个检索角度都搜索成功（空结果也算）为 true；有角度失败或检索中途停止为 false；缺失表示未知（旧服务 / 非决策任务），不能当 true。服务端深入分析的 409 仍是最终依据。
- `TaskSnapshot.lastEventId?: string | null`：快照已包含到哪个事件（格式同 SSE id）。客户端用快照恢复后以它续订 SSE，避免重复追加正文（应用重启恢复任务时使用）。

## 2026-11-14 — V1.0.1（队长批准，PR #2 评审）
- `SessionRequest.platform` 增加 `linux`，仅用于开发与测试环境；桌面端在 Linux 开发机上发送 `linux`。
- `POST /sessions` 的 `security` 改为可选 bearer：携带上一个会话 token 可续期并继承任务归属。旧 token 在新会话首次使用时才吊销，续期响应丢失可用旧 token 安全重试；无法续期返回 401（`details.reason=renewal_rejected`），不悄悄签发新归属。
- 明确 `deviceId` 不是身份凭证：任务、追问会话和幂等记录按服务端签发的归属判断，不按 `deviceId`。
- 深入分析只复用证据完整（引擎显式标记）且数据模式一致的父任务；演示追问会话不能在真实模式下继续。
- 未知路由：404 + `VALIDATION_ERROR`，message「接口不存在」，`details` 为 `path/not_found`；暂不单独设错误码。`/api/v1/` 下未携带有效会话先返回 401。
- 高赞题包：真实服务返回 `dataMode=cache`（提前生成并保存的快照），同时提供 `generatedAt` 与 `capturedAt`；无题包返回空列表。
- 额度 `remaining`：普通用户当前可用额度，已扣除已用量和预留量，不一定等于 `limit - used`（例：100 / 已用 32 / 预留 20 → 48）。共享 Mock `usage-normal` 示例相应改为 48。
- `X-Kanshan-Mock-Scenario`：仅在非生产环境、且请求数据模式为 mock 时生效；生产环境忽略，不能由请求头切换演示场景。
- 字段与响应结构不变；不携带旧 token 的客户端行为与 V1.0 相同（只是不能跨会话恢复任务）。

## 2026-11-14 — KANS-API-001 V1.0 machine-readable baseline
- Added OpenAPI 3.1.0 for all V1.0 REST endpoints and task SSE payloads.
- Added shared Mock scenario registry, DTO fixtures and representative SSE scripts.
- Electron Mock adapter now reads DTO fixtures, scenario profiles and ask/decision event scripts from shared contract files.
- No backend implementation or production endpoint is implied.

## Review notes
- Human V1.0 restricts SessionRequest.platform to windows|macos, while current Electron Platform type also contains linux. OpenAPI follows human V1.0 pending confirmation.
- Electron Mock adds kind: ask to ask task-created payload; OpenAPI documents it as optional.
- Deepen task creation includes parentTaskId; backend should return it.
- V1.0 does not set a length limit for decision-plan questions; OpenAPI does not invent one.
- 共享事件脚本由 Electron 实际回放；补齐响应示例和断线配置，按 OpenAPI 校验样例，并将事件类型绑定到对应 payload。
- DecisionReport、SourceCard 仍是依据现有前端暂定的字段，须由团队确认；生成的 TypeScript 文件尚未替换全部手写类型。
