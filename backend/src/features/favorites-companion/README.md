# 主动式收藏陪伴：相似发现（契约 V1.4）

`POST /api/v1/favorites/discover`：桌面端在「主动冒泡」或用户点「找找类似的」时调用，拿 1–3 条收藏摘要，在知乎找 2–3 篇相似 / 互补的真实回答，并附一句桌宠开场白。

## 请求与边界

- 只收收藏的 `title`（≤120）/ `summary`（≤300）/ `url`（知乎 https 或空串）/ `favlistTitle` / `deltaComments`，以及 ≤5 个 `focusKeywords`、≤50 个 `excludeUrls`、`mode`。
- **不收任何知乎凭证**：OAuth token 只在服务端账号表里；用户的个人 Access Secret 只在用户本机，绝不发到这里。
- Schema `additionalProperties: false`，多余字段（例如有人塞 `accessSecret`）直接 400。

## 处理

1. `seedQueries`：兴趣词在前 + 标题去问句开头和标点，截到 30 字；收藏夹名作为第二条检索词。
2. `CachedZhihuSearch`（6 小时 TTL，独立实例）：命中缓存不扣上游额度，`meta.dataMode = cache`；未命中先扣全局 `zhihuSearch`。
3. 过滤：链接用 `sanitizeZhihuUrl` 清洗（去 utm），按「主机 + 路径」去重并排除 `excludeUrls` 与种子本身；丢掉标题 < 4 字、既没摘录也没赞同数的低质项；保留搜索相关性顺序，最多 3 条。第一条检索词够 2 条就不发第二个请求。
4. 文案：有结果且通用模型可用、额度不紧张（同决策计划的 20% 保留线）时，一次 `chatJson`（≤260 tokens，6 秒超时）写 `opener`（≤46 字）/ `reason` / `suggested_prompt`；`parseCopy` 校验长度、不带链接、不带 AI 腔，不合格 / 超时 / 报错一律用规则模板，`generatedBy: template`。

## 额度与限流

- `discoverDevice`：每个计数主体每天 20 次（`QUOTA_DISCOVER_PER_DEVICE`），`scope: device`，出现在 `/usage`；不占 `askDevice` / `planDevice` / `decisionDevice`。
- 另受每 IP 每分钟任务限流（`TASK_RATE_LIMIT_PER_MINUTE`）。

## 失败语义

| 情况 | 响应 | 桌面端 |
| --- | --- | --- |
| 没接入知乎 | 403 `FEATURE_DISABLED` | 有个人密钥则本机直连 `zhihu_search`，否则老收藏回顾 |
| 额度用完 | 429 `QUOTA_EXHAUSTED` | 同上 |
| 第一条检索词搜索失败 | 503 `UPSTREAM_UNAVAILABLE` / 429 | 同上 |
| 旧版服务没有这条路由 | 404 | 同上 |
| 模型失败 / 超时 / 输出不合格 | 200，`generatedBy: template` | 照常展示 |

## 日志

请求体、搜索结果都不进日志；模型降级只记 `{ reason }`（`timeout` / `invalid_output` / 上游错误类别）。测试 `test/features/favorites-companion.test.ts` 用真实日志流断言种子标题、摘要、链接、会话 token 都不出现。
