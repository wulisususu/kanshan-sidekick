# 高赞猜猜猜（队友 B）

接口：`GET /api/v1/game/high-vote/pack?limit=20`（规范 API-05，契约 `GamePack` / `GameQuestion`）。

| 文件 | 说明 |
|---|---|
| `routes.ts` | 校验 limit（1–50，默认 20）；Mock 读共享题包；live 只读 `PackStore` 最新题包（`dataMode=cache`），**GET 绝不调用知乎** |
| `store.ts` | `PackStore.latest()/save()/prune()`、`toGamePack()`（只返回 `qualityStatus=valid`、按 limit 裁剪） |
| `builder.ts` | `buildQuestionPack()`：选题 → 搜索 → URL 解析同题回答 → 校验 → 配对过滤 → `StoredPack` |
| `classics.ts` | 经典问题清单：真实问题 ID + 标题（从真实搜索响应取得，按 ID 精确匹配；不要手写猜测的标题） |
| `migrations.ts` | `game_packs` 表 |

每日调度在 `src/jobs/pack-refresh.ts`（队长）：没有题包或最新题包超过 24 小时就生成一次；新题包没有合格题时**保留旧题包**；只保留最近 7 个。手动生成：`npm run pack:build`。

## 口径（已实现）

- **选题**：热榜问题（复用看山报缓存，只取 URL 里有问题 ID 的）最多占一半，其余用经典问题；按问题 ID / 标题去重。每题 `zhihu_search` ×1，先扣 `zhihuSearch` 额度。
- **同题关系**：只用 `parseZhihuRef` 解析 `/question/{qid}/answer/{aid}`，`ContentID` 永不当 `answerId`；热榜问题与经典问题都按问题 ID 精确匹配（只给标题、没有 ID 的候选才按标题精确匹配）。真实联调中猜测的经典标题 0/4 匹配，改用真实问题 ID 后 5/5。
- **淘汰**：URL 不可信、不是同题回答（文章、`/answer/` 无问题段）、缺赞同数、摘录不足 30 字、重复回答（同 ID 或摘录前 60 字相同）、差距不够。
- **配对**：较高赞 ≥ 20 **且** ≥ 较低赞 × 3（含等号）；同题最多 3 条回答 → 最多 3 组，默认每个问题最多出 2 道；题目在问题之间交错排列。M0 实测数据（5 题 15 组）按此规则得到 10 组，与报告一致。
- **题目**：A/B 顺序随机，`correctOptionId` 指向高赞；摘录去标签、截断到 280 字；保留作者（空为 `null`）、`authorHeadline`（实测字段 Headline）、`createTime`（实测字段 CreateTime）；`capturedAt` 为该题那次搜索的真实时间，题包 `capturedAt` 取最早一次，`generatedAt` 为生成完成时间。
- **额度纪律**：本地额度耗尽、上游 30001 / 20001、未配置时立即停止整轮生成；其他单题错误跳过该题。生成报告（`BuildReport`）记录各类淘汰数，写入服务日志。

测试：`test/features/high-vote-game.test.ts`、`test/features/teammate-todo.test.ts`（队友 B 部分）、`test/core/jobs-and-raw.test.ts`（本地真实响应）。

不需要：计分 / 排行榜 HTTP 接口（成绩只存本地）。
