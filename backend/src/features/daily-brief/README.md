# 今日看山报（队友 A）

接口：`GET /api/v1/brief?limit=30`（规范 API-04，契约 `BriefData` / `HotTopic`）。

| 文件 | 说明 |
|---|---|
| `routes.ts` | 已完成：校验 limit（1–30，默认 30），按数据模式选 Mock / Live 服务 |
| `service.ts` | `BriefService` 接口；`MockBriefService` 已完成；**`LiveBriefService` 待实现**，步骤写在类注释里 |
| `deps.ts` | 可用的公共能力：`ZhihuPort.hotList`、`QuotaManager`（资源 `hotList`）、持久化 `TtlCache`、`Clock` |

## 待办（TODO A）

1. 新建 `mapper.ts`：`ZhihuHotListItem → HotTopic`，用 `core/zhihu/url.ts` 清洗 URL、解析 questionId。
2. 在 `LiveBriefService.getBrief` 中接入缓存（5–10 分钟）与降级：缓存命中 → `cache`；失败有旧值 → `cache` + `stale=true`；无缓存 → `BRIEF_UNAVAILABLE`。
3. 把 `test/features/teammate-todo.test.ts` 中「队友 A」的 `it.todo` 改成真实测试（注入假的 `ZhihuPort`）。

不负责：「30 秒看懂」（复用决策接口）、官方分类、AI 摘要。
