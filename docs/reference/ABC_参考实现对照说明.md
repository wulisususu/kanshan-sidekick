# A / B / C 实现对照说明（参考实现 → 正式实现）

> **经过**：A / B / C 最初在 `sample/abc-reference` 分支（基于 `main` 的 `5e84492`）作为参考实现完成，当时的用途是与队友 A / B / C 自己实现的版本逐项比较，并在该分支上做了两轮真实知乎联调。
> 2026-11-15 决定不再等待队友分别开发：在 `codex/live-abc-implementation`（基于 `sample/abc-reference` 的 `2d9f55a`）处理独立复核意见、补齐上线检查，作为**正式实现**经 PR 合入 `main`（见第 6 节）。`sample/abc-reference` 保留原样，不再修改。
> 契约（规范 V1.0.1、`openapi.yaml`、共享 Mock）**没有改动**。本文写作时决策引擎尚未实现；之后已在同一分支实现（见第 7 节与 [决策台 README](../../backend/src/features/decision/README.md)）。

## 1. 分工对应与代码位置

| 分工 | 规范 | 实现位置 | 测试 |
|---|---|---|---|
| **A 今日看山报** | API-04 | `backend/src/features/daily-brief/mapper.ts`、`service.ts`（`LiveBriefService`）、`routes.ts` | `test/features/daily-brief.test.ts`、`abc-acceptance.test.ts`（看山报） |
| **B 高赞猜猜猜** | API-05 | `backend/src/features/high-vote-game/builder.ts`、`classics.ts`、`store.ts`（`prune`） | `test/features/high-vote-game.test.ts`、`abc-acceptance.test.ts`（题包） |
| **C 随手问业务** | API-06 | `backend/src/features/quick-ask/sources.ts`、`conversations.ts`（追问上下文）、`migrations.ts`、`routes.ts`（`createQuickAskHooks`） | `test/features/quick-ask.test.ts`、`abc-acceptance.test.ts`（随手问） |
| 公共：知乎适配器 | — | `src/core/zhihu/http.ts`、`src/core/upstream.ts`、`src/core/text.ts` | `test/core/upstream-adapters.test.ts` |
| 公共：通用模型 | — | `src/core/model/deepseek.ts` | 同上 |
| 公共：随手问引擎 | API-06/11 | `src/core/ask/engine.ts`、`src/core/zhihu/search.ts`、`src/core/engines.ts`（`QuickAskHooks` 扩展） | `test/core/ask-engine.test.ts` |
| 公共：题包调度、quota 校准 | — | `src/jobs/pack-refresh.ts`、`quota-calibration.ts`、`build-pack-cli.ts`；装配在 `src/app.ts` | `high-vote-game.test.ts`（调度）、`test/core/jobs-and-raw.test.ts` |
| 端到端 | — | `backend/scripts/fake-upstream.mjs`（测试替身）、`scripts/e2e-desktop-client.ts`（桌面端 `HttpApiClient`） | 手动运行，见第 4 节 |

骨架阶段 `teammate-todo.test.ts` 的 14 条 `it.todo` 已全部改成真实测试，条目名称不变；正式分支上该文件更名为 `abc-acceptance.test.ts`。

## 2. 关键选择（对照时重点看）

### A 今日看山报
- 缓存 **10 分钟**（规范 5–10 分钟取上限：热榜每天 100 次、预留 20%）；缓存存完整 30 条，`limit` 只在返回时裁剪，所以不同 `limit` 共用一次上游调用。
- 缓存持久化到 SQLite，重启后仍能做旧缓存兜底；旧缓存最长可用 **24 小时**。
- `rank` 是**过滤不可信链接之后**的连续序号；同一链接去重；缩略图只接受 https。
- 额度耗尽 / 30001 / 鉴权失败也走“旧缓存 → stale”，没有缓存时一律 `503 BRIEF_UNAVAILABLE`（额度、鉴权、未配置时 `retryable=false`）。未配置知乎时**不扣额度**。
- 空列表也会被缓存（它是真实结果）。

### B 高赞猜猜猜
- 同题判定：热榜问题与经典问题都按 URL 里的**问题 ID** 精确匹配；只有给了标题、没有 ID 的候选才按标题精确匹配（只忽略“ - 知乎”、空白和句末标点），同名多题时取回答最多的那组。
- 规则 `hi ≥ 20 && hi ≥ 3 × lo`（含等号，0 赞可做低赞方）。用 M0 实测数据验证：5 题 15 组 → **10 组合格**，与报告一致（本地 `spike/raw` 测试）。
- 每个问题默认最多出 **2** 道（规范允许 3 组），题目在问题之间交错排列，避免连续同题。
- 摘录不足 **30** 字淘汰，展示截断到 **280** 字；摘录前 60 字相同视为重复回答。
- 题包 `capturedAt` 取**最早**一次搜索时间（题包里没有更旧的数据）。
- 选题：热榜最多一半（只取有问题 ID 的），其余经典问题。经典问题清单是**真实问题 ID + 标题**（2026-11-15 联调时从真实搜索响应取得），按 ID 精确匹配；最初用猜测的标题，真实搜索 0/4 匹配，已改正。扩充时同样从真实搜索结果取 ID。
- 调度：新题包为空时**保留旧题包**；同时只跑一个生成任务；保留最近 7 个题包；30001 / 20001 / 本地额度耗尽时整轮立即停止。

### C 随手问
- 来源卡最多 **3** 条、摘录 **120** 字、保持搜索相关性顺序；`voteUpCount=0` 保留为 0，缺失才是 `null`。
- 来源卡的 `capturedAt` 由引擎传入搜索结果的真实抓取时间（**命中缓存时是缓存时间**），为此把钩子签名扩展为带 `capturedAt` 参数（正式分支上钩子改为 `selectSources`，见第 6 节）。
- 追问上下文：同一会话最近 **4** 轮**已完成**问答，回答截断 1200 字；失败或只有来源的轮次不进入上下文；保存 24 小时。为此新增可选钩子 `history` / `recordTurn`（兼容原有只实现 `mapSources` 的引擎）。
- 追问的来源搜索词：**当前问题优先**完整放入（末尾常是限定条件），100 字上限里剩下的空间再放上一轮问题的开头（剩余不足 8 字就不带）。联调发现追问单独搜索会返回无关来源；评审发现最初“上一轮在前、整体截断”会截掉当前问题末尾的条件，已改正。

### 公共能力（A/B/C 的直接依赖）
- 随手问降级**只在拿到至少一条知乎来源时**才用 DeepSeek（`answerProvider=general-model`）；没有来源时不做“通用聊天”，直接 `answerStatus=failed`。这是对 V1.2 §4.3 的保守解读。
- 直答在输出正文**之前**失败 → 降级；已输出正文后失败 → 保留已有部分、标 `failed`，不换模型重答。
- **流必须正常结束才算完成**：直答与 DeepSeek 都要求收到 `finish_reason=stop` 或 `[DONE]`；连接在半句话处断开、或 `length` / `content_filter` 等非正常结束，一律报错 → 保留已输出内容、`answerStatus=failed`、不写入追问上下文（评审发现：最初 DeepSeek 不检查结束标记，直答适配器甚至在断流时补发“完成”）。
- **降级回答只依据展示给用户的来源卡**：提示词里的 [来源1–3] 与界面上的 3 张来源卡一一对应（评审发现：最初最多给模型 5 条搜索结果，第 4、5 条用户看不到；独立复核又发现按 URL 回查原始条目可能取到被过滤的重复条目、没有摘录的卡会让编号错位，正式分支已改正，见第 6 节）。
- 直答 30001 → 全局暂停直答 15 分钟（30001 也可能只是频率限制，不按“当日耗尽”处理）；鉴权失败暂停 1 小时。熔断在进程内、所有设备共享。
- 直答大块推送**不合并**（首块立即发出）；DeepSeek 逐 token 推送按 24 字 / 300 ms 合并，减少事件写入。
- 来源搜索按规范化查询缓存 1 小时；并发请求共享一次上游调用，一个任务取消不会连带别的任务失败。
- 搜索词截断到 100 字（拖入的长文不能原样当搜索词）。
- 上游地址必须 https，只有回环地址允许 http（供测试替身使用）；mock 模式绝不构造真实适配器。

## 3. 数据标识
- 看山报：现取 `live`、命中缓存 `cache`、失败兜底 `cache + stale=true`；`fetchedAt` 一律是缓存条目的真实写入时间。
- 题包：真实服务固定 `cache`，带 `generatedAt` / `capturedAt`。
- 随手问：任务 `dataMode=live`；来源卡 `capturedAt` 为真实抓取时间；降级回答标 `general-model`。
- 演示会话、mock 模式仍走共享 Mock（`mock`），测试里断言了不会触发真实上游。
- 测试替身数据全部带“［测试替身］”字样，只在测试和本机端到端脚本中使用。

## 4. 验证情况

| 项目 | 结果 |
|---|---|
| 后端 `npm run typecheck` / `npm run build` | 通过 |
| 后端 `npm test` | 15 个文件、199 个测试全部通过（2026-11-15 正式分支 Linux 结果；参考分支评审修复后为 188 个，样品最初为 178 个，骨架阶段为 88 个 + 14 todo）。其中 4 个测试依赖仓库外的本地 `spike/raw` 真实响应，没有这些文件时自动跳过 |
| 桌面端 `npx vitest run`、共享 Mock 校验 | 59 个测试通过；`contracts/mock/validate.mjs` 通过 |
| `npm run check:secrets` | 通过 |
| 端到端（Linux）：测试替身上游 → live 后端（`dist/`）→ 桌面端 `HttpApiClient` | 正式分支 22/22 项通过（参考分支最初 20/20）：A 实时 / 缓存、B 只读快照且 GET 不触发搜索、C 流式 + 来源 + 追问 + 取消 + 直答 429 降级 + 搜索失败；每个响应和 SSE 事件按 OpenAPI 校验；日志中没有密钥和用户问题 |
| 真实 DeepSeek（`DeepSeekModel`） | `streamText` 与 `chatJson` 各 1 次最小调用成功 |
| **真实知乎上游**（2026-11-15） | 第一轮经本机中继 `scripts/zhihu-cli-relay.mjs`：A 9/9、B 两轮各 5/5、C 16/16。第二轮用 `scripts/with-keyring-secret.py` 从系统凭证库临时注入密钥，**后端直连知乎**：鉴权、A、B、C（E2E 16/16）与直答多轮上下文全部通过。两轮合计真实调用 hot_list 2、搜索 22、直答 4、DeepSeek 2。正式分支第三轮复验：B 3/3、E2E 16/16、真实 DeepSeek 降级 2/2，调用 hot_list 1、搜索 7、直答 2、DeepSeek 2。详见 [真实知乎联调记录](真实知乎联调记录_2026-11-15.md) |

复现端到端：

```bash
cd backend && npm ci && npm run build
node scripts/fake-upstream.mjs 18931 &
export KANSHAN_MODE=live ZHIHU_API_BASE=http://127.0.0.1:18931 DEEPSEEK_API_BASE=http://127.0.0.1:18931 \
       ZHIHU_ACCESS_SECRET=fake-upstream-placeholder DEEPSEEK_API_KEY=fake-upstream-placeholder \
       DATABASE_PATH=/tmp/kanshan-e2e.db PORT=8788
npm run pack:build:dist          # 先生成题包
npm start &                      # live 后端
E2E_BASE=http://127.0.0.1:8788 E2E_UPSTREAM=http://127.0.0.1:18931 npx tsx scripts/e2e-desktop-client.ts
```

接真实知乎时：在 `backend/.env` 或进程环境里配置 `ZHIHU_ACCESS_SECRET`（以及可选的 `DEEPSEEK_API_KEY`），`KANSHAN_MODE=live npm start`，再运行 `npm run pack:build` 与不带 `E2E_UPSTREAM` 的 E2E 脚本（只跑正常路径，不为构造故障浪费真实额度）。

## 5. 尚未实现（参考实现阶段）
- 决策引擎（`DecisionEnginePort` 真实实现）：当时 live 模式下 `403 FEATURE_DISABLED`（已在第 7 节实现）。
- OAuth / 个人数据、部署、桌面端会话 token 持久化。
- 契约变更：无。

## 6. 转为正式实现（`codex/live-abc-implementation`）

### 6.1 独立复核三项（每项都有修复前失败、修复后通过的回归测试：`test/core/stream-review-regressions.test.ts`，9 条中 7 条在旧代码上失败，2 条为守护用例）
1. **stop 后仍等后续数据**：DeepSeek 与知乎直答收到 `finish_reason=stop` 后立即停止读取。之前上游发完 stop 不关连接时，会一直等到超时并被判为失败。没有 stop / `[DONE]` 的悬挂连接仍按超时处理。
2. **同帧正文 + `length` 被丢弃**：直答解析改为 `parseChatFrame()`，先产出本帧正文、再处理结束原因；回答保留全部已收到文字，标 `answerStatus=failed`，不进入追问上下文，也不换模型重答。
3. **降级依据与来源卡错位**：钩子由 `mapSources` 改为 `selectSources`，返回“卡片 + 生成它的那一条原始结果”，引擎不再按 URL 回查（之前可能取到被来源卡过滤掉的同 URL 重复条目）；没有摘录的卡保留编号并注明“没有可用摘录”（之前直接跳过，后面的 [来源N] 与界面错位）；所有卡都没有正文时不降级。

### 6.2 上线检查
- 生产环境（`NODE_ENV=production`）拒绝 mock 模式（原有）和指向本机 http 的上游地址（新增）：测试替身的数据不能以 `live` / `cache` 的名义进入生产库。
- live 模式启动时，缺知乎或 DeepSeek 密钥、上游不是官方地址、关闭后台任务都会写 warn 日志，说明哪些功能受影响；`/health` 在缺密钥时为 `degraded`（原有）。
- 数据标识复查：看山报 `live` / `cache`（+`stale`），题包固定 `cache`，演示会话与 mock 服务 `mock`；未接入知乎时随手问 `403 FEATURE_DISABLED`、看山报只用旧缓存或 `503`，不会返回演示数据。
- 文档与注释去掉“样品 / 队友待实现”的说法；`teammate-todo.test.ts` 更名为 `abc-acceptance.test.ts`。

### 6.3 仍未完成（转正时）
- **决策引擎**（帮我拿主意、看山报「30 秒看懂」、高赞题跳转）：当时 live 模式下 `403 FEATURE_DISABLED`（已在第 7 节实现）。
- 部署（HTTPS 反向代理关闭 SSE 缓冲、单实例）、OAuth、桌面端会话 token 持久化、双平台真机联调。

## 7. 帮我拿主意真实引擎（同一分支，后续提交）

- 代码：`backend/src/core/decision/`（`engine.ts` / `planner.ts` / `evidence.ts` / `report.ts`），在 `app.ts` 中只有知乎和 DeepSeek 都配置时接入；路由与深入分析前置检查仍在 `features/decision/routes.ts`。口径与失败矩阵见 [决策台 README](../../backend/src/features/decision/README.md)。
- 契约**没有改动**。发现并按契约修正的一处前端偏差：桌面端检索计划页允许删到只剩 1 个角度、主进程 IPC 校验也接受 1 个，而规范 / OpenAPI 要求 2–3 个（少于 2 个服务端返回 400）。已改为至少保留 2 个。
- 测试：`test/core/decision-engine.test.ts`（26 条）；`chatJson` 截断输出的回归测试在 `upstream-adapters.test.ts`（修复前失败）。测试替身 E2E 40/40，真实联调见[联调记录第 9 节](真实知乎联调记录_2026-11-15.md)。
- 独立评审修复（1 个 P1、4 个 P2）：
  - 去重不再只比较前 60 字，开头相同、结论不同的回答都保留；
  - 命中搜索缓存时桌面端显示“缓存”；
  - 长问题的检索角度保留首尾限定条件；
  - 证据不完整时不提示深入分析；
  - 取消在没有其他等待者时中止知乎搜索。

  复核中另外加了 30001 重试一次。见[联调记录第 10 节](真实知乎联调记录_2026-11-15.md)。契约仍未改动；建议给任务快照增加 `evidenceComplete`，待契约确认后再做。
- 仍未完成：部署、OAuth、桌面端会话 token 持久化、双平台真机；决策台的可选 `question_answers` 扩展、语义核验（P1）、相似回答聚合。

