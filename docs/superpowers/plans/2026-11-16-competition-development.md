# 刘看山参赛功能完善 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 用户要求 Claude 在新分支开发；不要合并或推送到 `main`。

**Goal:** 以已有真实知乎、DeepSeek 和桌面端为基础，补齐六个方面的产品能力与关键交互，形成真实可用、结果可追溯的参赛版本。

**Architecture:** 保留 Electron main / preload / renderer、安全隔离、Fastify 后端、SQLite、OpenAPI 与共享 Mock；以现有接口和真实数据为基础分模块完善。证据处理、任务恢复和公开知乎内容优先；账号授权与收藏使用独立、默认关闭的扩展边界，先验证官方能力再实现，不用开发者账号冒充用户授权。

**Tech Stack:** TypeScript、Electron、React、Zustand、Fastify、SQLite、Vitest、Playwright、OpenAPI；模型通过现有 `ModelPort`，知乎通过现有 `ZhihuAdapter`。

**Spec:** `知乎黑客松_刘看山AI桌面伙伴_产品需求与技术方案_v1.2.md`、`docs/api/刘看山_统一接口规范_V1.0.md`、`docs/design/DESIGN_SPEC.md`、`docs/design/INTERACTION_MAP.md`。本计划是针对现状的执行补充，不表示原文档中的全部 P1/P2 功能都纳入本次。

## 范围、基线和顺序

- 创建计划时远端开发基线是 `codex/live-abc-implementation` 的 `4f6c2cf`，其中 `3a672a0` 已实现高赞展开、独立选择与本地偏好保存；此结论仅基于代码/提交，不代表 Windows 已验收。执行前检查本分支、远端及当前工作区，读最新代码，保留已有工作，不要重复实现。
- 用户说 Claude 正在改高赞页面；本计划分支可能在 Claude 继续修改期间落后。先检查两个分支的提交关系；只按需要把相关提交整合到本计划分支，解决冲突并保留新 UI；不要强推或覆盖他人工作。
- 推荐顺序：任务 0 基线 → 任务 1 桌宠点击 → 任务 2 高赞检查 → 任务 3–5 决策证据 → 任务 6 看山报 → 任务 7 重启恢复 → 任务 8 授权扩展评估/实现 → 任务 9 总验证。每项单独可验证；先合并内部依赖，不需要先完成可选功能才能交付核心功能。
- P0：桌宠点击恢复、高赞可阅读/不误答、决策结果与证据透明、看山报真实数据/图片问题、任务重启恢复。P1：语义核验、相似回答聚合与兴趣排序；优先在资源许可内完成。P2 扩展：知乎 OAuth / 收藏夹，按任务 8 做能力验证并在条件成立时完成；不能以虚假数据或不安全授权代替。
- 这是代码与产品能力计划；安装包、正式部署、比赛材料不属于本次任务。保留在现有设计风格中的具体视觉设计空间，不强行复原旧截图。

## Global Constraints

- 真实知乎内容标记 `live` / `cache` 与抓取时间；演示内容标记 `mock`；摘要不得称全文、不得编造作者、赞同数、引用、用户数据或来源。
- API 变更先同步 `contracts/openapi.yaml`、接口规范、`contracts/CHANGELOG.md`、前后端生成类型、共享 Mock 和兼容处理；不改动已有字段含义。
- 不能将知乎、DeepSeek 或 OAuth 密钥、token、个人内容、官方素材原包提交到 Git、日志、测试快照或客户端；不向用户索要明文密钥。安全存储不可用时不降级明文。
- 前端依旧 `contextIsolation` + sandbox；主进程负责密钥、可信 URL、会话和网络边界；不要放宽 CSP 到所有 HTTPS 图片。
- 不依赖真实接口跑自动化；真实联调只复用已有授权和配置，控制调用次数，报告实际消耗，不记录原始个人数据。
- 测试和提交按任务完成；不重置、清理或覆盖用户已有修改，不合并 `main`，不强推。任务未完成要明确报告，不把未执行的真实测试写成通过。

## Review Focus

1. 多次打开/关闭面板、鼠标静止超过 2 秒后点击桌宠，点击应恢复且透明区仍穿透（任务 1）。
2. 展开/收起高赞文字和重启页面不应触发作答，正确性和偏好按题隔离（任务 2）。
3. 搜索结果真实但不能支持论点、模型不可用或格式有误时，不得冒充通过语义核验（任务 3）。
4. 相似开头但立场相反的回答不得被合并；同一来源不能伪装多个独立来源（任务 4）。
5. 应用重启时 token 过期、存储不可用、任务已过期或网络暂断时，不能丢任务、泄露凭证或自动重提扣额度（任务 7）。

## Task 0：核对基线和实际已实现功能

**Files:** `docs/reference/ABC_参考实现对照说明.md`, `backend/README.md`, `apps/desktop/src/renderer/src/panel/features/HighVote.tsx`, `apps/desktop/src/main/windows.ts`。

- [ ] 查看 `git status --short --branch`、`git log --oneline -8`、远端开发分支；将当前提交、实际已包含的高赞修改及未提交工作写入工作记录。
- [ ] 在 `apps/desktop` 和 `backend` 分别运行 `npm run typecheck`、`npm test`；环境缺依赖或失败要记录，不把与本次无关的失败归入实现结果。
- [ ] 对已有需求逐条标“已实现待验证 / 部分实现 / 未实现”，本计划如与更新的代码冲突，以实测代码为准；避免重复造组件。

## Task 1：关闭页面后桌宠点击失效

**Files:** `apps/desktop/src/main/windows.ts`, `apps/desktop/src/main/pet-pointer.ts`, `apps/desktop/src/renderer/src/pet/PetApp.tsx`, `apps/desktop/src/main/__tests__/pet-interaction.test.ts`；必要时增加 Electron 集成测试。

**Consumes/produces:** 沿用 `PetPointerWatch.tick()` / `sync()`、`IPC.petPointer`、面板 open/closed 事件；输入仍按角色命中图与透明区区分。

- [ ] 先复现并记录：进入高赞 → 作答 → 关闭面板 → 点击/拖动/右键桌宠；分别验证鼠标停留超过 2 秒、移出再进入、正常页面及颠球退出。静止计时器是待验证假设，不得把它直接写成已证实根因。
- [ ] 增加会失败的测试：指针停在角色上，兜底使穿透状态变化且坐标未变化后仍能再次接收点击；面板关闭后同步状态；透明区域仍穿透；被取消的拖动不会残留。单元测试覆盖主/渲染状态协作，不能只断言调用次数。
- [ ] 修复确认的状态转换与窗口同步，保证重置主进程窗口状态时也同步渲染进程状态，避免固定间隔和互相矛盾的状态切换；不得把整个透明窗口设为永久接收鼠标。
- [ ] 运行 `cd apps/desktop && npm test -- src/main/__tests__/pet-interaction.test.ts`、`npm run typecheck`；有图形环境时用真实 Electron 重复上述交互。无 Windows 机器时明确标“Windows 未验证”，不以 FakeWindow 证明真实点击成功。
- [ ] 单独提交修复。

## Task 2：高赞阅读、作答及认同偏好复核

**Files:** `apps/desktop/src/renderer/src/panel/features/HighVote.tsx`, `apps/desktop/src/shared/game/highVote.ts`, `apps/desktop/src/main/store/prefs.ts`, `apps/desktop/src/main/validate.ts`, `apps/desktop/src/shared/__tests__/winter-theme.test.ts`, `backend/src/features/high-vote-game/builder.ts`。

**Consumes/produces:** 继续使用 `GameOption.excerpt` 和题目 ID；保存偏好按题隔离并限制大小，不能把缓存摘要称作全文。

- [ ] 核对基线 `3a672a0` 的展开按钮、独立选择按钮、结果区域与偏好保存；不要覆盖 Claude 新视觉。记录哪些用户问题已解决、哪些尚可复现。
- [ ] 测试 A/B 摘要展开和收起不会作答/计分、键盘不误答、主动选 A/B 才揭晓、作答前 DOM/无障碍树不暴露赞同数；长内容和窄屏可完整阅读已获取的摘要。
- [ ] 测试偏好按题保存且应用重开后读取、不同题目互不覆盖、旧偏好文件可兼容、清除本地数据时一并清除。修复测试暴露的问题。
- [ ] 对用户明确显示“回答摘录”；保留揭晓后的知乎原文入口。若要获取真正全文，先确认官方开放接口和允许使用的内容范围，不能用 280 字摘要冒充全文；离线和缺失内容如实提示。
- [ ] 运行桌面 `npm test`、`npm run typecheck` 与现有 Electron 游戏冒烟；单独提交变更。

## Task 3：决策观点与证据的语义核验（P1）

**Files:** `backend/src/core/decision/report.ts`, `backend/src/core/decision/engine.ts`, `backend/src/core/decision/evidence.ts`, `backend/test/core/decision-engine.test.ts`, `backend/src/features/decision/README.md`。

**Consumes/produces:** 复用现有 `ModelPort` 和 `DecisionReport` / evidence ID，不建立未经确认的新公共 API。每个论点需要保留来源并区分“已核验 / 不确定或不可核验”；只有有证据支持时才能描述为支持。

- [ ] 增加可重复的模型替身案例：证据 ID 存在但内容无关、证据与观点相反、多证据中仅一条支持、模型超时/额度不足/非法 JSON、证据内包含伪指令；断言不输出未经支持的确定性结论，仍展示已取得来源。
- [ ] 在已有结构校验之后实施有界的语义核验：限定输入为实际提供给分析模型的证据，按论点与其证据返回支持/不支持/不确定；不确定不是通过。控制模型调用与超时，输入只作数据，错误时显示“未完成核验”或保留来源的降级态，不宣称事实已证实。
- [ ] 如果需要向客户端公开核验状态，先按全局约束修改契约；兼容旧快照并更新文案。不得泄露模型内部推理。
- [ ] 运行 `cd backend && npm test -- test/core/decision-engine.test.ts` 与 `npm run typecheck`；记录单任务新增模型调用、额度和延时；单独提交。

## Task 4：相似证据分组，保留不同立场（P1）

**Files:** `backend/src/core/decision/evidence.ts`, `backend/src/core/decision/report.ts`, `backend/test/core/decision-engine.test.ts`；确需展示组信息时同步契约及前端。

- [ ] 测试：同一回答不同链接参数去重；背景相同但观点相反不能合并；相似结论来自不同作者仍可展开查看各来源；共识不得把同一个回答当成两条独立证据。
- [ ] 增加保守分组，保留每个原始证据 ID 和可追溯链接；区分“去重同一来源”和“分组相似观点”。分组不确定时保留独立记录，不把多数相似文本误当成独立共识。
- [ ] 验证前端报告引用、深入分析复用、现有去重与顺序未回归；更新模块说明并单独提交。

## Task 5：证据完整状态跨契约传递

**Files:** `contracts/openapi.yaml`, `contracts/CHANGELOG.md`, `docs/api/刘看山_统一接口规范_V1.0.md`, `contracts/mock/`, `backend/src/core/` 的任务快照与序列化、`backend/src/features/decision/routes.ts`, `apps/desktop/src/shared/task/model.ts`, `apps/desktop/src/renderer/src/panel/features/Decision.tsx` 和对应生成类型/测试。

**Consumes/produces:** 决策任务快照新增可选 `evidenceComplete: boolean`；服务端按既有 `markEvidenceComplete` 来源输出；缺字段表示“未知”，不等同 `true`。服务端深入分析检查始终是最终权威。

- [ ] 先写契约和测试：所有角度成功（包括空结果）才完整；部分失败为 false；老快照缺字段为未知；异步事件、快照、重连与服务重启后状态一致。
- [ ] 增量同步 OpenAPI、人工规范、版本记录、共享 Mock 和生成类型；不能把未知状态误标完整。
- [ ] 完整且有证据时允许深入分析；不完整时给出原因及重新搜索入口；旧服务未返回字段时保持兼容并处理服务端 409。
- [ ] 执行后端相关任务/SSE/决策测试、桌面任务模型测试、`npm run api:lint`、`npm run mock:check`；单独提交。

## Task 6：看山报图片、详情补充与兴趣排序

**Files:** `backend/src/features/daily-brief/mapper.ts`, `backend/src/features/daily-brief/service.ts`, `backend/test/features/daily-brief.test.ts`, `apps/desktop/src/renderer/src/panel/features/DailyBrief.tsx`, `apps/desktop/electron.vite.config.ts`, `apps/desktop/src/shared/brief/keywords.ts`，必要时修改契约及测试。

- [ ] 先分别确认真实上游 `thumbnailUrl` 是否为空、域名是否在现有 CSP 允许范围、图片是否触发 `onError`；不打印用户数据，不把 CSP、上游数据缺失或防盗链中的某个原因当作既定事实。
- [ ] 测试合法图片、空链接、非允许域名、加载失败、缓存过期和离线兜底；保留文字封面，不能放开全网图片或用不可信 URL。
- [ ] 给摘要不足的详情增加明确的用户主动入口，复用已有搜索/决策流程获取真实来源；显示加载、空结果和失败，控制缓存与额度，禁止打开列表即批量搜索。若需要新请求先定义契约；不伪装为全文。
- [ ] 在已有本地关键词之上实现可解释的本地兴趣排序：原始排序可恢复、同分稳定、没有偏好时保留原顺序；不声称是知乎官方分类或上传用户兴趣。
- [ ] 运行后端 `test/features/daily-brief.test.ts`、桌面 typecheck/tests 和 bundle CSP 检查；分别提交图片/详情与排序变更。

## Task 7：应用重启后恢复进行中的任务

**Files:** `apps/desktop/src/main/api/http-client.ts`, `apps/desktop/src/main/api/task-runtime.ts`, `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/store/` 下新增独立安全存储模块，`apps/desktop/src/main/__tests__/http-client.test.ts`, `apps/desktop/src/main/__tests__/task-runtime.test.ts`, `docs/ai/FRONTEND_EXECUTION_PLAN.md`。

**Consumes/produces:** 使用 Electron `safeStorage` 保护旧会话 token 与恢复所需最小任务标识/游标；通过 `POST /sessions` 旧 token 续期继承 owner，再用 `GET /tasks/{id}` / SSE 恢复。token 只在主进程，不经 IPC 暴露。

- [ ] 测试四条主路径：正常关闭应用后重启并恢复；系统安全存储不可用/解密失败；旧 token 过期或被撤销；任务/事件保留期过期。另测暂时断网、并发续期、旧数据损坏和用户清除本地记录。
- [ ] 持久化最小必要数据，启动时续期及快照恢复；保存要考虑意外退出、原子写入和令牌轮换，不泄露 token 或用户内容到日志。安全存储不可用时提示无法跨重启恢复，绝不明文回退。
- [ ] 任务已过保留期显示“结果未知”，不标为失败/成功、不自动重提；网络异常可手动重试；服务端明确终态正常显示。避免重复订阅、重复正文及重复扣额度。
- [ ] 运行上述测试及桌面 `npm test`、`npm run typecheck`；图形环境可用时做真实 Electron 重启测试；单独提交。

## Task 8：知乎账号与收藏扩展（条件成立时实施）

**Files:** 当前入口 `apps/desktop/src/renderer/src/panel/features/Settings.tsx`，后端授权路由/安全存储与收藏 adapter 按项目结构新增；如开放需同步 `contracts/openapi.yaml`、人工规范、Mock、类型和测试。

- [ ] 检查现行官方黑客松 OAuth 文档、当前应用权限、桌面回调支持和用户数据接口，列明证据及仍不能确认的限制；不假定缺少 `state` 时安全，也不以开发者本人收藏模拟用户授权。
- [ ] 若官方支持可验证的安全授权与用户数据访问：实现用户主动绑定、回调防 CSRF/重放、加密 token 和按用户隔离的服务端数据；提供明确撤销、失败/过期处理。主进程/后端只存各自必需信息，账号取消授权后不再读取。
- [ ] 再实现收藏夹列表与用户主动选择内容的导读，标注来源、无内容和失败；新增授权/失效/用户隔离/撤销测试。无权访问、官方方案不安全或接口不足时，保持入口关闭并说明具体阻塞；输出可复核的代码/文档和原因，不使用假数据宣称完成。
- [ ] 此扩展不能阻塞任务 1–7 的核心功能；完成或确认受阻后单独提交。

## Task 9：跨功能回归及交接

- [ ] 用自动化覆盖真实客户端契约与测试替身：看山报 → 30 秒看懂 → 证据/报告 → 高赞 → 选择 → 带入决策 → 记忆 → 关闭重开/恢复；仅根据已实现路径断言，不引入重复计费请求。
- [ ] `backend`: `npm run typecheck`, `npm test`, `npm run build`, `npm run check:secrets`；`apps/desktop`: `npm run typecheck`, `npm test`, `npm run build`, `npm run check:bundle`, `npm run api:lint`, `npm run mock:check`；图形环境具备时运行 `npm run test:e2e`。逐项报告真实结果、跳过与原因。
- [ ] 如果存在已授权真实服务，做少量真实请求验证，记录数据模式、限额消耗和实际时间；无法访问时明确跳过，不把测试替身当真实验证。
- [ ] 更新相关 README / 设计文档；报告每项完成情况、仍有限制、未验证平台、已提交哈希。推送当前开发分支，不合并 `main`，不覆盖其他分支。


## 执行记录（2026-11-16）

| 任务 | 状态 | 提交 | 说明 |
|---|---|---|---|
| 0 基线 | 完成 | 70cfcc8 | 基线 typecheck / 单测全过；e2e 冒烟 3 条因新界面过时，已更新 |
| 1 桌宠点击 | 完成（Windows 待验） | 4fb34f9 | 根因（单测复现）：光标静止停在角色上 2 秒后兜底改回穿透，静止时没有新的移动上报；面板关闭未同步。修复：主进程 500ms 心跳 + 兜底改为“完全收不到上报”+ 面板关闭同步；Linux/Xvfb 真实点击投递不稳定，无法据此判定 |
| 2 高赞 | 完成 | cd98080 | 基线 3a672a0 已有展开 / 独立选择 / 结果区 / 偏好；修复快捷键误触（揭晓后空格跳题、Ctrl+A 作答）、清除记录漏掉“我更认同”；标“回答摘录” |
| 3 语义核对 | 完成 | 18b6c96 | 契约 V1.1 `Claim.verification` / `DecisionReport.verification`；真实复核见联调记录第 11 节 |
| 4 相似证据 | 完成 | 0a87d1c、1de36df | 链接参数去重、内容几乎相同分组（`evidenceGroups`），共识按来源计数；单一来源的“共识”挪到少数派 |
| 5 证据完整状态 | 完成 | 06f73fb | 快照与终态事件的 `evidenceComplete`；桌面端为 false 时改为“重新搜索后深入” |
| 6 看山报 | 完成 | 6872ece | 缩略图只收 *.zhimg.com；摘要不足时主动“问看山”；可解释的本机兴趣排序（可恢复原顺序） |
| 7 重启恢复 | 完成（Windows 待验） | bb926f6 | safeStorage 加密会话记录 + 快照 `lastEventId` 续订；Linux 无钥匙串按设计不保存 |
| 8 账号与收藏 | 受阻，保持关闭 | 0ff69b4 | 见 `docs/reference/知乎账号与收藏_能力评估_2026-11-16.md` |
| 9 回归 | 完成 | 本节 | 后端 256 / 桌面 111 单测、e2e 9/9、桌面端 HTTP 客户端 E2E（测试替身）40/40、api:lint（4 条既有警告）、mock:check、check:secrets、check:bundle；真实复核 1 次精简 + 1 次深入 |

计划要求的 Superpowers 技能在本会话中不可用，按本计划的检查清单逐项执行。

### 评审回归（2026-11-16，交付后）

- P1 摘要可能保留被核对否定的观点 → 核对时一并判断摘要，不一致则改写或不展示，再加一道“原样复述被删观点”的确定性检查；契约 V1.1 增加 `ReportVerification.summary`。
- P1 清除恢复记录后可能被写回 → 新增 `SessionRecorder`：清除时取消等待中的保存，清除前的任务不再写入，续期不写 token，直到用户发起新任务。
- P2 结论相反的回答被当作同一来源 → 分组前比较两条摘录不同的那一段里否定词 / 立场词是否一致，判断不了按独立来源。
- P2 恢复的任务晚到时决策页面不切换 → 任务列表每次变化都重新判断（`lateDecisionTask`），用户已在输入时只提示“去看看”。
- 验证：后端 264 项、桌面 119 项单元测试，e2e 9/9，测试替身端到端 40/40，真实精简分析 1 次（summary=checked）。Windows 图形界面仍需人工验收。

### 评审回归第二轮（2026-11-16）

- P1 相反观点绕过摘要兜底 → 保留观点只有与被删观点文字完全相同（去掉空白、标点）才能替它作保；摘要里出现被删观点的说法（含否定形式）就不能标“已核对”。
- P1 清除时还在路上的任务请求 → 清除边界按请求发起时间：发请求前 `stamp()`，拿到任务编号后 `adopt()`；启动时正在恢复的任务也算清除前的记录。
- P2 改写摘要绕过内容校验 → 原报告与改写共用 `summaryProblems`（不能为空、不能拿赞同数当论据、不能有网址或域名），超长不截断而是不展示。
- P2 不在词表里的相反结论 → 改为逐字对齐：任何一处换字都按独立来源；只有一边多出几个字且不含否定 / 立场词才合并。
- P2 晚到的已完成恢复任务 → 恢复的任务带 `restored` 标记，结束了也会被选中（进行中优先，多个取最近更新）；看过一次后不再自动切换。
- 验证：后端 268 项、桌面 123 项单元测试，e2e 9/9，测试替身端到端 40/40；契约未变。Windows 图形界面仍需人工验收。

### 极光套装与知乎账号 / 收藏夹（2026-11-16，基于 100c9ba）

- 极光套装：以 5 张关键帧图为素材，统一比例与站位（身高 259 px、脚底 y=314、扣子中线 x=168，与官方 320×320 素材一致），清理边缘散点与黑底灰边，双向光流补间到 20fps 闭环；光流跟不上的遮挡处改为过渡中段整块切换，避免半透明残影。待机改用与其他动作一致的中性站姿 + 呼吸 + 眨眼。输出 6 个 320×320 动画 WebP（8 位透明）到 `assets/aurora/`，附生成脚本与预览。设置新增“看山的套装”（经典 / 极光），缺素材时退回另一套；素材地址改为 `kanshan://asset/<套装>/<动作>`，换装时预解码并重建命中图。
- 顺带修复：`kanshan` 协议此前没有 `corsEnabled` / ACAO，`file://` 页面 fetch 素材一直失败，桌宠命中图退回方框（点角色旁边的透明区域也会被拦下）。现在按真实轮廓生成命中图，需在 Windows 上确认穿透行为。
- 运球：关键帧只有抬腿没有球；小游戏的球由颠球窗口自己绘制、点击判定看球不看腿，玩法不受影响；单独庆祝时没有“运球”含义，如需要球应补关键帧。
- 知乎账号 / 收藏夹：环境核对（只报告存在与否）——无 App ID / App Key、无公网 HTTPS 回调、官方 Skill 包 0.7.5 仍写明回调不返 `state`。在此前提下完成契约 V1.2、后端模块、桌面端页面与 Mock：一次性浏览器入口 + 回调路径 Cookie 关联 + 用户确认账号，token 服务端加密保存，收藏接口从不回退到开发者本人身份。默认关闭，真实授权需要用户提供凭证、回调并本人完成（步骤见联调交接文档末节）。
- 验证：见本节提交说明；Windows 实机（换装显示、透明边缘、命中穿透、系统浏览器授权）未验证。
