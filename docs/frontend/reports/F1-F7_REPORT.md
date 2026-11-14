# FRONTEND PHASE REPORT · F1–F7（连续实施）

- 日期：2026-11-14
- 执行依据：队长指示“根据设计稿补齐前端代码”，按 `docs/ai/FRONTEND_EXECUTION_PLAN.md` §13 记录的方式连续实施 F1–F7，阶段之间不停等；F8 待后端就绪后另行启动。
- 契约：`docs/api/刘看山_统一接口规范_V1.0.md`（a5cc803）。规范第 10 节要求的 `openapi.yaml` 与共享 Mock 仓库中尚无，前端按规范自建类型与 Mock Adapter。
- 代码：`apps/desktop/`（说明见其 README）。

## 1. 完成内容

| 阶段 | 内容 | 主要位置 |
|---|---|---|
| F1 工程与安全边界 | electron-vite 工程；Main / Preload / Renderer 隔离（contextIsolation、无 nodeIntegration、sandbox）；具名 DesktopBridge（不暴露 ipcRenderer）；IPC 入参校验；生产 CSP；契约类型；ApiClient（Mock / HTTP）；Vitest、Playwright Electron 冒烟；产物检查脚本 | `src/main/index.ts`、`src/preload/index.ts`、`src/shared/ipc.ts`、`src/main/validate.ts`、`src/shared/api/types.ts` |
| F2 桌面窗口 | 三窗口（A1）；桌宠透明 / 置顶 / 不入任务栏 / 常驻不可聚焦；忽略鼠标 + 转发、Alpha 命中图（动作并集、外扩 8px）、80ms 恢复、2 秒兜底；拖动与吸附、按显示器 + 相对坐标保存；菜单 / 预览卡展开窗口并临时可聚焦（5.1）；拖放文字 + 预览确认（B7 超长提示）；面板定位与小屏收缩（1.1）；右键菜单；托盘；全局快捷键 | `src/main/windows.ts`、`src/renderer/src/pet/`、`src/shared/geometry/panel.ts`、`src/shared/pet/hitmap.ts` |
| F3 动作与气泡 | 六动作；V1.2 优先级 + 只抢占显示（D3）；Task / Stream / Result 映射（9.6）；单次反馈、闲逛 / 瞌睡计时、夜间规则；拖动定格、动画关闭显示静帧；气泡优先级与警告手动关闭；离开 30 分钟回来打招呼 | `src/shared/pet/animation.ts`、`PetApp.tsx` |
| F4 设计系统 | Tokens（白纸墨点）；Button / IconButton / Tag / DataTag / Banner / StateView / Skeleton（300ms）/ Switch / Segmented / ConfirmDialog / Toast / EvidenceRef / EvidenceCard / SourceCard / ProgressTimeline / PanelPage | `src/renderer/src/design-system/` |
| F5 核心业务 | 随手问（流式打字机、来源卡、只答 / 只源 / 降级 / 失败 / 停止生成、按 task_id 恢复会话）；帮我拿主意（检索计划可编辑、证据先行、阶段进度、报告分区、证据抽屉、无效引用提示、深入分析、取消、D9/D10/D11、我更认同本地记录）；今日看山报（实时 / 缓存 / 无缓存 / 空、本地关键词主题 B10、详情、30 秒看懂复用决策计划） | `src/renderer/src/panel/features/` |
| F6 游戏 | 看山颠球覆盖窗口（工作区、几何命中与提前关闭穿透、暂停 / 自动暂停 / 结算、每 10 连击掉落缓存热榜卡、稍后看、退出焦点交还）；高赞猜猜猜（作答前 DOM 不含赞同数、揭晓动画、离线题包、每 10 题小结、成绩只存本机、带入决策台） | `src/renderer/src/game/`、`HighVote.tsx`、`src/shared/game/` |
| F7 记忆与设置 | 看山记得（safeStorage 加密、不可用不降级明文、分组、到期提醒一天一次、自动保存、删除确认）；设置（开机启动失败回位、置顶、动画三档、提醒气泡、复位、快捷键录制与冲突、划词说明、隐私说明、清除本地记录、知乎账号暂未开放、关于 / 演示模式 / Mock 场景） | `Memory.tsx`、`Settings.tsx`、`src/main/store/` |

## 2. 测试与证据（实际命令）

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过（主进程与渲染进程两套 tsconfig，strict） |
| `npm test` | 7 个文件、52 个用例全部通过：任务状态模型、SSE 解析、动画状态机与气泡、面板几何与小屏、B7 文本长度、B10 关键词、高赞规则与防泄露、颠球物理、命中图、看山记得存储（含不可用不写明文）、IPC 校验、TaskRuntime × 13 个 Mock 场景（证据先行、分析失败、断线重连不重复正文、结果未知不判失败、只有 cancel 取消） |
| `npm run test:e2e` | 8 个 Electron 冒烟用例全部通过（Linux + Xvfb）：窗口安全配置、随手问流式与来源、关闭面板不取消并按 task_id 恢复、决策台计划→证据→报告→来源抽屉、看山报筛选与详情、高赞作答前 DOM 无赞同数、设置与看山记得、桌宠菜单开关 |
| `npm run build` + `npm run check:bundle` | 构建成功；产物 892 KB；无图片素材、无密钥特征、无本机路径；HTML 含严格 CSP |
| Lint | NOT RUN：仓库未配置 ESLint，本阶段未引入（避免额外依赖），以 TS strict 代替 |

## 3. 未验证 / 未实现（不得视为已完成）

| 项目 | 状态 | 原因 / 下一步 |
|---|---|---|
| Windows 10/11、macOS 真机 | NOT RUN | 当前环境只有 Linux；INTERACTION_MAP 第 16 节 T1–T8 需按清单在双平台实测 |
| 鼠标穿透与事件转发（T4） | 已实现，未验证 | Electron 的 `forward` 只在 Windows / macOS 生效，Linux 上无法验证 |
| 穿透状态下接收拖放（T5） | 已实现，未验证 | 已知风险；备选方案见第 16 节 |
| 焦点交还（T7、T8） | 已实现，未验证 | 需双平台实测 |
| 快捷键划词（7.1） | 未实现 | 模拟按键需要原生依赖与 macOS 辅助功能权限，按计划先报告再引入；设置里开关禁用并说明 |
| 全屏应用期间不弹气泡、不闲逛 | 未实现 | 跨平台全屏检测需要原生能力，待评估 |
| 安装包（electron-builder）与素材打包 | 未实现 | 属 F8；素材按 D4 只随参赛安装包集成 |
| 真实后端联调 | 未开始 | F8；HTTP 客户端按规范实现，未对真实服务验证 |
| 看山记得在 Linux 测试环境 | 显示“系统安全存储不可用” | Xvfb 下 safeStorage 为 basic_text，按规则拒绝明文；Windows / macOS 走系统钥匙串 |

## 4. 与设计 / 契约的差异与决定

- SSE 事件名按接口规范 V1.0 编码（`task.status`、`decision.*`、`ask.*`、`task.done`、`task.error`），INTERACTION_MAP 9.3 已同步；`404 TASK_NOT_FOUND` 记为结果未知，不判失败。
- DecisionReport、SourceCard 规范未给字段，按 V1.2 §6.2 / §9 暂定（`src/shared/api/types.ts` 标“暂定”），待 `openapi.yaml` 对齐。
- 任务运行时放在主进程而不是面板窗口，原因：面板关闭即销毁（A2 要求任务继续），且会话 token 不进入渲染进程。
- 面板关闭后随手问会话保留，点“新问题”开始新会话（9.7）。
- 颠球发球点暂用工作区右下角（默认桌宠位置），未读取桌宠实际位置。

## 5. BLOCKERS（需要谁确认）

| 问题 | 需要谁 |
|---|---|
| `openapi.yaml`、共享 Mock、DecisionReport / SourceCard 字段 | 队长 / 后端 |
| 接口规范的服务端实现（会话、任务、SSE、取消、快照） | 后端 |
| 划词所需原生依赖（模拟按键）是否引入 | 队长 |

## 6. 新增依赖

| 依赖 | 用途 | 说明 |
|---|---|---|
| electron 45、electron-vite 6、vite 8、@vitejs/plugin-react 6 | 桌面运行时与构建 | 计划指定的 Electron + Vite；electron-vite 负责三段构建与开发热更新 |
| react 19、react-dom 19、zustand 5 | UI 与面板状态 | 计划指定；未引入 XState，避免两套状态管理 |
| typescript 5.9、@types/* | 类型 | strict |
| vitest 5、@playwright/test | 单元测试与 Electron 冒烟 | Playwright 只用其 Electron 驱动，不下载浏览器 |

本报告不代表 F1–F7 已获验收；按执行计划等待队长确认。
