# kanshan-desktop · 刘看山 AI 桌面伙伴客户端

Electron + React + TypeScript + Vite（electron-vite），状态管理用 Zustand。
设计依据见 `docs/design/`，服务契约见 `contracts/openapi.yaml`。自动化测试夹具位于 `tests/fixtures/` 和仓库根目录的 `contracts/mock/`。

## 常用命令

```bash
npm install          # Electron 二进制走 GitHub 下载；有代理时 Node 需 NODE_USE_ENV_PROXY=1
npm run dev          # 开发（热更新）
npm run build        # 构建到 out/
npm run package:win  # Windows 便携包，自动收录桌宠和小岛素材
npm start            # 预览构建产物
npm run typecheck    # 跨平台大小写重名检查 + 主进程 + 渲染进程类型检查
npm run check:case   # 只跑大小写重名检查（Windows / macOS 文件系统不区分大小写）
npm test             # Vitest 单元测试
npm run test:e2e     # Playwright 通过本机临时 HTTP 服务测试生产构建（会打开 Electron 窗口）
npm run check:bundle # 检查产物里没有图片素材、密钥特征、本机路径
npm run api:lint      # 校验 OpenAPI 契约
npm run api:types     # 生成 OpenAPI TypeScript 类型
npm run mock:check    # 校验共享 Mock fixtures / SSE 场景
```

**文件命名（跨平台）**：同一目录里不要有只差大小写、或去掉扩展名后只差大小写的文件（反例：`markdown.ts` + `Markdown.tsx`）。Linux 上能构建，Windows / macOS 上 `import './Markdown'` 会解析到 `markdown.ts` 直接构建失败。`npm run typecheck` 会先跑 `scripts/check-case-collisions.mjs` 拦住这类重名。

## Windows 便携包

在本目录运行 `npm ci`，然后运行 `npm run package:win`。在仓库的 `release/desktop-packages/` 下找到新目录，保留整个目录并运行其中的 `Kanshan.exe`。

把获准使用的官方 GIF 素材解压到仓库根目录的 `刘看山素材/刘看山动态` 或 `release/materials/刘看山素材/刘看山动态`，也可以设置 `KANSHAN_ASSETS_DIR` 指向该目录。打包会将经典与极光套装、小岛四套序列帧收进包内。没有生成过小岛序列帧时，打包会调用已有的转换脚本，需要 FFmpeg（含 ffprobe）或 Python 3 与 Pillow。已有序列帧可以通过 `KANSHAN_STAGE_DIR` 指定。

打包遇到素材目录不存在、动作缺失或小岛清单无效时会退出并报告具体文件。收到便携包的人直接使用包内素材。

## 服务与运行配置

| 环境变量 | 作用 |
|---|---|
| 不设置 | 默认 **真实服务**：直连内置的 `https://kanshan.wulisu.icu`，匿名 deviceId 自动领会话，不需要体验码；首启不弹向导 |
| `KANSHAN_API_BASE=https://…` | 改连其他后端（联调 / 自建服务器） |
| `KANSHAN_ASSETS_DIR=<dir>` | 官方刘看山动作 GIF 所在目录；默认读仓库根目录未入库的 `刘看山素材/刘看山动态` |
| `KANSHAN_AURORA_DIR=<dir>` | 极光套装动作目录；默认读仓库 `assets/aurora`（动画 WebP）。设置 › 看山的套装 可在经典 / 极光间切换，选中的套装缺素材时退回另一套 |
| `KANSHAN_USER_DATA=<dir>` | 隔离本地数据目录（测试用） |
| `KANSHAN_STAGE_DIR=<dir>` | 「谢邀·入戏」小岛的看山序列帧目录（含 `sheets.json`）；默认读仓库 `apps/xieyao-stage/public/kanshan`（在 xieyao-stage 里跑一次 `npm run kanshan` 生成）。缺素材时小岛画占位轮廓 |

官方素材不进入仓库（F0_DECISIONS D4）；找不到素材时桌宠显示中性占位图。

## 架构

```
src/
  main/       主进程：桌宠 / 面板 / 颠球覆盖 / 水彩小岛窗口、IPC、任务运行时、HTTP 客户端、本地存储、托盘与快捷键
  preload/    contextBridge：只暴露 DesktopBridge 的具名方法（沙箱、CommonJS）
  renderer/   pet.html（桌宠）· panel.html（面板）· game.html（颠球覆盖层）· stage.html（「谢邀·入戏」水彩小岛）
  shared/     主进程与渲染进程共用的纯逻辑：契约类型、任务状态模型、SSE 解析、
              动画状态机、命中图、面板几何、文本长度、游戏规则
```

- **「谢邀·入戏」水彩小岛（V3.0 M5）**：桌宠菜单最上面的入口打开 `stage.html`——独立的**不透明**无边框窗口（WebGL 后期管线绝不放进透明桌宠窗），默认约 760×520（按工作区缩放、挨着桌宠）、最小 460×340，原生拖边缩放，记住位置与大小（`prefs.stageBounds`，只由主进程写），右上角「展开大窗 / 缩回小窗」、最小化、关闭，窗口拖小后界面自动紧凑。小岛本体直接复用 `apps/xieyao-stage/src`（Vite 别名 `@xieyao`，`three` 只打一份桌面端自己的依赖）；`src/renderer/src/stage/` 在加载小岛前 `setHost()`，把第一档宣纸浮层挂成真实的 `QuickAsk` / `DailyBrief` / `HighVote`，第二档剧场挂 `Decision` 和同路人小屋（说说心事 `QuickAsk` / 看山记得 `Memory`），全部走同一个 `DesktopBridge`；颠球最高分写 `prefs.juggleBest`（和桌宠老颠球共用，取较大值），M6 的点球大战 / 红土篮球写 `prefs.penaltyBest / hoopBest`；小岛窗口最小化 / 隐藏时主进程推送可见状态，环境音和轻音乐淡出静音、恢复后淡回。几何规则见 `src/shared/geometry/stage.ts`，E2E 见 `tests/e2e/stage.spec.ts`。
- **安全边界**：所有窗口 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；渲染进程没有 Node、不直接联网；会话 token 只在主进程；构建产物注入严格 CSP；只允许打开知乎 https 链接。
- **任务在主进程**：`TaskRuntime` 按 `task_id` 持有 SSE 订阅，面板关闭、窗口隐藏、组件卸载都不会取消任务；只有用户点“取消分析 / 停止生成”才调用 API-12。断线只改 Stream State，按 `Last-Event-ID` 重连，游标过期改为快照轮询。
- **三组任务状态**：Task / Stream / Result（`src/shared/task/model.ts`），动画状态机只读不写（`src/shared/pet/animation.ts`，优先级沿用 V1.2 第 10 章）。
- **本地数据**：偏好在 `userData/prefs.json`；看山记得经 `safeStorage` 加密存 `memories.bin`，系统安全存储不可用（含 Linux `basic_text`）时直接报错，不写明文。
