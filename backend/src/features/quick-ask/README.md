# 随手问（队友 C + 队长）

接口：`POST /api/v1/ask`（规范 API-06，契约 `AskRequest` / `AskTaskCreated`）；结果通过通用任务接口（快照 / SSE / 取消）读取，**C 不写第二套 SSE**。

| 文件 | 负责人 | 说明 |
|---|---|---|
| `routes.ts` | C | 契约校验 → `normalizeQuestion` → 会话归属 → `tasks.create`；Idempotency-Key；`createQuickAskHooks()` 把来源映射和追问上下文交给引擎 |
| `validate.ts` | C | 去首尾空白后按码点计 4–2000 |
| `conversations.ts` | C | conversationId 只能由创建它的应用会话归属（ownerKey，不是 deviceId）继续追问；保存已完成的问答供追问，24 小时后清理 |
| `migrations.ts` | C | `conversation_turns` 表 |
| `sources.ts` | C | `mapSources()`：`ZhihuSearchItem → SourceCard` |
| `core/ask/engine.ts` | 队长 | `LiveQuickAskEngine`：直答流、来源搜索、额度、降级、`ask.*` 事件 |

## 口径（已实现）

- **来源卡**：URL 清洗（去 utm、只认 https 知乎域名），不可信丢弃、按 URL 去重；标题去标签和“ - 知乎”，为空丢弃；作者为空保持 `null`；赞同数缺失为 `null`（0 保留为 0）；摘录去标签、截断到 120 字，空为 `null`；`capturedAt` 是这批搜索结果真实的抓取时间（命中缓存时是缓存时间）；保持搜索顺序，最多 3 条。
- **追问**：同一会话最近 4 轮**已完成**的问答（回答截断到 1200 字）按顺序带给直答 / 通用模型；失败或只有来源的轮次不进入上下文。别人的 conversationId、演示会话的 conversationId 在真实模式下都按不存在处理（400）。
- **引擎（队长）**：来源与回答两条链路独立。直答 `zhida-fast-1p5` 流式（首块不合并，立即推送）；设备 5 次软上限 / 全局预留不足、30001 熔断中、或在输出任何正文前失败 → 降级到 DeepSeek，**只在拿到至少一条知乎来源时**降级并标 `answerProvider=general-model`；已输出正文后失败 → 保留已有部分并标 `failed`，不换模型重答。两者都失败 → `task.error`（额度原因 `QUOTA_EXHAUSTED`，否则 `UPSTREAM_UNAVAILABLE`）。直答 30001 后暂停直答 15 分钟、鉴权失败暂停 1 小时。来源搜索按规范化查询缓存 1 小时。思考片段与提示词从不进入事件或快照。
- **完成判定**：直答 / DeepSeek 的流只有收到 `finish_reason=stop` 或 `[DONE]` 才算 completed；提前断流或被截断 → 保留已输出内容、标 failed、不进入追问上下文。
- **降级依据**：DeepSeek 只看到展示给用户的来源卡（最多 3 张，顺序一致），不使用界面上没有的搜索结果。
- **追问搜索词**：当前问题优先完整保留，剩余空间（100 字上限内）再放上一轮问题的开头。

测试：`test/features/quick-ask.test.ts`、`test/core/ask-engine.test.ts`、`test/features/teammate-todo.test.ts`（队友 C 部分）。

未配置 `ZHIHU_ACCESS_SECRET` 时 live 模式下 `features.quickAsk=false`，`POST /ask` 返回 `403 FEATURE_DISABLED`。
