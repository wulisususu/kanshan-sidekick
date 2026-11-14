# 高赞猜猜猜（队友 B）

接口：`GET /api/v1/game/high-vote/pack?limit=20`（规范 API-05，契约 `GamePack` / `GameQuestion`）。

| 文件 | 说明 |
|---|---|
| `routes.ts` | 已完成：校验 limit（1–50，默认 20）；Mock 读共享题包；live 只读 `PackStore` 最新题包（`dataMode=cache`），**GET 绝不调用知乎** |
| `store.ts` | `PackStore.latest()/save()`、`toGamePack()`（只返回 `qualityStatus=valid`、按 limit 裁剪） |
| `migrations.ts` | `game_packs` 表；新增字段请追加新迁移 |
| `builder.ts` | **`buildQuestionPack()` 待实现**，步骤写在文件注释里；每日调度由队长接入 |

## 待办（TODO B）

1. 实现 `buildQuestionPack()`：选题 → `zhihu_search` → URL 解析同题回答 → 3 倍与 ≥20 过滤 → 产出 `StoredPack`。
2. 补齐 `test/features/teammate-todo.test.ts` 中「队友 B」的用例。
3. 如需题包版本、淘汰率统计等字段，在 `migrations.ts` 追加迁移。

不需要：计分 / 排行榜 HTTP 接口（成绩只存本地）。
