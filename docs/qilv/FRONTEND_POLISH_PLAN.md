# 看山奇旅 · 前端第二阶段实施计划（F7–F10）

- 分支：`ai/qilv/frontend-polish`（基于 `origin/feat/qilv-demo` @ `c6879db`，独立 worktree）
- PR 目标：`feat/qilv-demo`（只开 PR，不合并、不部署）
- 边界：不改 `QilvApiClient` / `JourneyController` / OpenAPI / 后端路由与数据库；城市数据只从 `contracts/qilv/catalog.json` 来；不降低已有断言。

## 0. 基线（2026-11-18，Linux + 真实 Chrome 146 headless）

| 检查 | 结果 |
|---|---|
| `npm test` | 23 文件 / 361 用例全过 |
| `npm run typecheck` | 通过 |
| `_e2e/hangzhou.mjs`（Mock 后端 + Vite） | ALL PASS（杭州四景全部走占位） |
| `_e2e/sandbox.mjs` | ALL PASS（底图 / 地标 / pet 全部走占位） |

### 基线截图里发现、但 E2E 没拦住的问题

| # | 现象 | 位置 | 归属阶段 |
|---|---|---|---|
| B1 | A/B 选择卡缩略图在目标景点缺图时显示**浏览器碎图**图标 | `App.tsx` 选择卡 `<img>` 无 `onError` | F7 |
| B2 | 章节卡缩略图缺图时同样碎图 | `App.tsx` 章节卡 `<img>` | F7 |
| B3 | 章节页 `/pet/greet.gif` 缺失时显示碎图 + alt 文字「刘看山打招呼」 | `App.tsx` `.intro-pet` | F7（降级）/ F9（融合） |
| B4 | 从沙盘进杭州，章节选择页的面包屑仍是「南京 / 红山森林动物园 / 猕猴世界」，背景是猴山 | `App.tsx` 开场态沿用默认章节 | F8 |
| B5 | 「过场视频失败 → 静景淡入」层与知识卡大图 `<img>` 也无缺图兜底 | `App.tsx` `.fallback-in`、detail 图 | F7 |

E2E 只检查了主背景占位，所以以上都没暴露。F7 会给这些 `<img>` 统一加兜底，并在 `hangzhou.mjs` 里**新增**「页面上不存在加载失败的可见 `<img>`」断言（只加不减）。

## 1. 素材盘点（F7 前置）

| 目标文件（相对 `web/public/`） | Linux 仓库 / 全盘 | 全部远端分支 | Windows `D:\kanshan-sidekick` |
|---|---|---|---|
| `bg/hz-broken-bridge.jpg` | 无 | 无 | 常见路径无；**无法全盘搜索**（devspace bash 落到 WSL 存根） |
| `bg/hz-su-causeway.jpg` | 无 | 无 | 同上 |
| `bg/hz-three-ponds.jpg` | 无 | 无 | 同上 |
| `bg/hz-leifeng.jpg` | 无 | 无 | 同上 |
| `sandbox/city-hangzhou.png` | 无 | 无 | 同上 |
| `hangzhou-west-lake-final-images.zip` | 无 | — | 根目录、`zhihu-images\` 下无 |

~~结论：正式杭州素材当前不可得~~ → 用户指明位置 `D:\kanshan-sidekick\zhihu-images\杭州西湖\deliverable\`，见下方 F7 记录。

### F7 接入记录（2026-11-18）

素材从 Windows 交付目录无损传到 Linux（Windows 端与仓库内 sha256 逐一核对一致），按原文件名放入，未改 `content.json` 的任何图片引用。

| 文件（相对 `web/public/`） | 真实格式（按文件头） | 尺寸 | 通道 | sha256（前 12 位） |
|---|---|---|---|---|
| `bg/hz-broken-bridge.jpg` | JPEG baseline | 2560×1440 | RGB | `cb714c5f6e6e` |
| `bg/hz-su-causeway.jpg` | JPEG baseline | 2560×1440 | RGB | `628def8e1550` |
| `bg/hz-three-ponds.jpg` | JPEG baseline | 2560×1440 | RGB | `95c5cfb3b59b` |
| `bg/hz-leifeng.jpg` | JPEG baseline | 2560×1440 | RGB | `53aaf6507321` |
| `sandbox/city-hangzhou.png` | PNG | 1600×1600 | RGBA，透明 73.7%，主体 bbox (223,324)–(1380,1288)，无半透明边 | `c12a0b67c645` |

- 未入库：`preview-five-images.jpg`（总览预览，非游戏资源）、`QA-CHECKLIST.md`（要点已并入 `bg/CREDITS.md`）。
- 章节封面 = 断桥（`chapters[HZ-XH].start` 的背景），明信片 = 雷峰塔（`postcard.image`），配置原本就对，E2E 已断言。
- 取景：四张图与舞台都是 16:9，`object-fit: cover` 基本不裁切；`objectPosition` 不需要改。刘看山站位（断桥右 / 苏堤左 / 三潭右 / 雷峰塔左）正好落在每张图 QA 标注的留白一侧。
- 地标：实图主体约占画布 72%，比铺满的占位徽记小一圈。按素材契约的透明安全边距统一放大 1.32 倍（对所有城市的实图生效，不按城市写死），并让地标压在路线之上。
- 浅色水彩天空下“第 N 站”名牌看不清 → 加贴字描边 + 柔和暗晕。

F7 未解决、留给后续阶段：

| 问题 | 归属 |
|---|---|
| 三潭印月：讲解气泡挡住中间石塔底座 | F9（气泡 / 角色避让景点主体） |
| 杭州章节页背后仍是猴山、面包屑仍写南京（B4） | F8 |
| 开场角色缺 GIF 时显示中性占位 + “临时占位”标签（无碎图，但不美观） | F9 |

## 2. 分阶段

### F7 杭州素材接入（素材到位后 1–2h；B1/B2/B3/B5 兜底可先做）
1. 校验素材：真实格式（文件头而非扩展名）、尺寸 2560×1440、地标 PNG 带 alpha，记录到 `bg/CREDITS.md` 与本文件。
2. 按原文件名放入 `public/bg/`、`public/sandbox/`，不改 `content.json` 引用；章节封面复用断桥、明信片复用雷峰塔（已是当前配置，核对即可）。
3. 逐景检查 `objectPosition` 在 16:9 / 16:10 视口下的 cover 裁切，必要时只调 `content.json` 的 `objectPosition`（同步 `transitions/src/stages.json`）。
4. 杭州地标透明留白过多时，按城市在 catalog 增加可选缩放字段或在 CSS 用 `data-city` 局部调整，不影响其他城市。
5. 测试：先写失败断言（缺图时无碎图；有图时四景 `naturalWidth>0`），再实现；浏览器截图四景 + 封面 + 明信片。

### F8 沙盘视觉（2–4h）
- 画卷层次（CSS 远山/水面/雾的占位层，不引入风格不一致的素材）、地标尺寸与重心、可玩/即将开放的区分、悬停/选中反馈、路线与旅行者节奏、镜头推进衔接。
- 修 B4：从沙盘进入某城市时，章节页的面包屑和背景跟随该城市。
- 首屏一句话引导：哪些能进、点了会怎样、怎么开始旅程、怎么回画卷。

### F9 西湖篇场景体验（3–4h），回归南京两章
- 角色位置/尺寸按场景一致、对话框不挡景点主体；中性占位可回退；官方 GIF 不进公开包。
- 点击推进 / 自动播放 / 跳过互不冲突，连点不跳多句，长文本不溢出。
- 断桥→苏堤 / 断桥→三潭 / 苏堤→三潭 / 三潭→雷峰塔：无 MP4 时 CSS 静景交叉淡入。
- 明信片：雷峰塔背景、路线顺序、完成感、重新开始 / 回沙盘。

### F10 体验与稳定性（2–3h）
- 首次引导、进出一致、面板关闭保留进度、刷新恢复、Mock/Live/离线标识、来源卡链接、后端不可用提示、`prefers-reduced-motion`、键鼠。
- 1920×1080 / 1440×900 / 1366×768 / 1280×720 截图验收。
- 全量：`npm ci && npm test && npm run typecheck && npm run build && npm run test:integration`；E2E `hangzhou / sandbox / routes / walk / walk-qh / journey-live`，按各脚本前提分别起 Mock 后端、Vite 或停后端。

每阶段：查现状 → 定边界 → 先补失败测试 → 最小实现 → 测试 → 真浏览器截图 → 独立提交并推送。
