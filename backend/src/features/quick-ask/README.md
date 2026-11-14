# 随手问（队友 C + 队长）

接口：`POST /api/v1/ask`（规范 API-06，契约 `AskRequest` / `AskTaskCreated`）；结果通过通用任务接口（快照 / SSE / 取消）读取，**C 不写第二套 SSE**。

| 文件 | 负责人 | 说明 |
|---|---|---|
| `routes.ts` | C | 已完成：契约校验 → `normalizeQuestion` → 会话归属 → `tasks.create`；支持 Idempotency-Key |
| `validate.ts` | C | 已完成：去首尾空白后按字符计 4–2000 |
| `conversations.ts` | C | 已完成：conversationId 只能由创建它的应用会话归属（ownerKey，不是 deviceId）继续追问 |
| `sources.ts` | C | **`mapSources()` 待实现**：`ZhihuSearchItem → SourceCard` |
| `core/engines.ts` | 队长 | `QuickAskEnginePort`：真实引擎（直答流、降级、额度、`ask.*` 事件）待实现；它会调用 `hooks.mapSources` |

## 待办（TODO C）

1. 实现 `mapSources()`（规则见文件注释），并补齐 `test/features/teammate-todo.test.ts` 中「队友 C」的用例。
2. 与队长确认 `SourceCard` 字段（目前按桌面端暂定字段，见 contracts/CHANGELOG）。

真实引擎接入前，live 模式下 `features.quickAsk=false`，`POST /ask` 返回 `403 FEATURE_DISABLED`。
