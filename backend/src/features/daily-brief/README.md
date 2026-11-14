# 今日看山报（队友 A）

接口：`GET /api/v1/brief?limit=30`（规范 API-04，契约 `BriefData` / `HotTopic`）。

| 文件 | 说明 |
|---|---|
| `routes.ts` | 校验 limit（1–30，默认 30），按数据模式选 Mock / Live；`createLiveBriefService()` 由 app.ts 建一份，与题包调度共享热榜缓存 |
| `service.ts` | `MockBriefService`（共享 Mock）、`LiveBriefService`（真实热榜 + 缓存 + 降级） |
| `mapper.ts` | `ZhihuHotListItem → HotTopic` |
| `deps.ts` | 可用的公共能力：`ZhihuPort.hotList`、`QuotaManager`（资源 `hotList`）、持久化 `TtlCache`、`Clock` |

## 口径（已实现）

- **映射**：URL 经 `sanitizeZhihuUrl` 去 utm，不可信链接整条丢弃、同链接去重；`questionId` 只从 URL 解析（文章为 `null`）；空摘要、空缩略图（上游给 `""`）为 `null`，缩略图只接受 https；标题与摘要按纯文本处理；`rank` 是过滤后本次列表顺序；最多 30 条。
- **缓存**：共享缓存 10 分钟（规范建议 5–10 分钟，取上限以拉长每天 100 次热榜额度），持久化到 SQLite，重启后仍可兜底；缓存里存完整 30 条，`limit` 只在返回时裁剪；并发请求合并为一次上游调用。
- **dataMode**：本次现取 `live`；TTL 内命中 `cache`（`stale=false`）；上游失败（含额度耗尽、30001、鉴权失败）用 24 小时内的旧缓存 → `cache` + `stale=true`；没有可用缓存 → `503 BRIEF_UNAVAILABLE`（额度 / 鉴权 / 未配置时 `retryable=false`）；上游正常返回空 → `200 items=[]`。
- **额度**：调用 hot_list 前扣 `hotList`；未配置知乎时不扣（调用必然失败）。
- `fetchedAt` 一律取缓存条目的真实写入时间，不会把缓存说成实时。

测试：`test/features/daily-brief.test.ts`、`test/features/teammate-todo.test.ts`（队友 A 部分）。

不负责：「30 秒看懂」（复用决策接口）、官方分类、AI 摘要。
