# API Contract Changelog
## 2026-11-18 — V1.3.1（看山奇旅联调修订，AI-6）
- `POST /api/v1/qilv/journey/reply` 增加可选 `Idempotency-Key`：响应丢失后同 key 重试返回第一次的回应（`Idempotent-Replayed: true`），不是 409；不同 key / 不带 key 的重复回应仍为 409 `QILV_EVENT_ANSWERED`。
- `POST /api/v1/qilv/journey/arrive`：重复或并发调用返回同一份结果（首次 `arrivedAt`，`skippedCount` 为旅程累计跳过数）。此前第二次调用返回 `skippedCount=0`，与第一次不一致。
- 共享 Mock 修正：`qilv-narrate-success` / `qilv-event-success` 的 `sourceIds` 改为来源卡 url（原为 `src-demo-1`，与来源卡对不上）；`fact` 句补上来源。`validate.mjs` 新增逐句溯源检查。
- 向后兼容：只新增可选请求头，响应结构不变。

## 2026-11-18 — V1.3（看山奇旅：景点讲解与游戏化旅程）
- 新增 tag `Qilv`：`POST /api/v1/qilv/narrate`（202 异步任务）、`POST /api/v1/qilv/journey/plan`（200 同步，创建旅程）、`POST /api/v1/qilv/journey/event`（202 异步任务）、`POST /api/v1/qilv/journey/reply`（200 同步）、`POST /api/v1/qilv/journey/arrive`（200 同步，幂等）。讲解/事件复用既有任务 SSE、取消与快照接口，不新增第二套 SSE。
- 新任务类型：`TaskKind` 增加 `qilv`；新事件 `qilv.line`（逐句台词，`QilvLineEvent`）、`qilv.sources`（来源卡覆盖推送，`QilvSourcesEvent`）、`qilv.event`（路上事件，`QilvEventOccurredEvent`），检索进度复用 `search.progress`；`TaskEventEnvelope.oneOf` 同步扩展。
- `TaskSnapshot` 新增可选 `qilvNarration: QilvNarrationState | null` 与 `qilvEvent: QilvEventData | null`（缺失/`null` 表示非奇旅任务，向后兼容）。
- 新组件：`QilvNarrateRequest`、`QilvJourneyPlanRequest`、`QilvJourneyEventRequest`、`QilvJourneyReplyRequest`、`QilvJourneyArriveRequest`、`QilvTaskCreated`、`QilvJourneyPlanData`（`routeForDisplay` 仅展示用，`disclaimer` 声明非实时导航）、`QilvReplyData`、`QilvJourneyArriveData`、`QilvWaypoint`、`QilvTransport`（原文 ≤20 字保留 + 语义归类）、`QilvLine`/`QilvLineKind`（fact=官方口径/story=网友经历/link=串场）、`QilvEventData`/`QilvEventTheme`（scenery/people/food/condition/incident）。
- `ApiErrorCode` 增加 `QILV_UNKNOWN_CITY`（404）、`QILV_JOURNEY_NOT_FOUND`（404，含不属于当前会话，不泄露存在性）、`QILV_EVENT_ANSWERED`（409，事件只允许一次有效回应）。
- `FeatureFlags.qilv`：Mock 服务为 true；live 服务在模型与知乎检索均配置时为 true。
- 溯源规则（对齐 V1.3 §1.3）：讲解与事件的每句叙事必须能回指真实知乎来源；检索不到如实说明（"暂无可验证资料"），不编造网友、引文或赞同数，也不生成无来源的景点事实；授权演示缓存命中时 `meta.dataMode='cache'` 并带真实 `capturedAt`，不冒充实时。
- Mock：新增场景 `qilv-narrate-success`、`qilv-event-success` 与对应事件流（`streams/qilv-narrate-success.json`、`streams/qilv-event-success.json`，示意数据带 `［示意］` 前缀）。
- 向后兼容：全部为新增端点与可选字段，旧客户端不受影响。
- **2026-11-18 B1 验收修订**：① `QilvEventData.narrative` 与 `QilvEventOccurredEvent.narrative` 由字符串数组改为 `QilvNarrativeItem[]`（`{text, kind, sourceIds}`），逐句可溯源；`QilvLineKind` 增加 `staged`（情境演绎）——未被来源支撑的创作内容必须标 `staged` 且不带 sourceIds。② `QilvJourneyPlanData.distanceKm/daysApprox` 改为可空：没有可信估算时返回 `null`，前端不展示任何里程/天数；`routeForDisplay` 仅示意绘制。③ `ApiErrorCode` 增加 `QILV_JOURNEY_ARRIVED`（409）：旅程快进到达后拒绝再创建事件；同旅程同路段同主题未完成事件重复创建同样 409。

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
