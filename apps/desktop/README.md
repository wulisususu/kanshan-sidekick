# kanshan-desktop · 刘看山 AI 桌面伙伴客户端

Electron + React + TypeScript + Vite（electron-vite），状态管理用 Zustand。
设计依据：`docs/design/`；接口契约：`docs/api/刘看山_统一接口规范_V1.0.md` + 仓库根目录 `contracts/openapi.yaml`；共享 Mock：仓库根目录 `contracts/mock/`；执行计划：`docs/ai/FRONTEND_EXECUTION_PLAN.md`。

## 常用命令

```bash
npm install          # Electron 二进制走 GitHub 下载；有代理时 Node 需 NODE_USE_ENV_PROXY=1
npm run dev          # 开发（热更新）
npm run build        # 构建到 out/
npm start            # 预览构建产物
npm run typecheck    # 主进程 + 渲染进程类型检查
npm test             # Vitest 单元测试
npm run test:e2e     # 构建后用 Playwright 启动 Electron 冒烟测试（Linux 需 X 显示，如 Xvfb）
npm run check:bundle # 检查产物里没有图片素材、密钥特征、本机路径
npm run api:lint      # 校验 OpenAPI 契约
npm run api:types     # 生成 OpenAPI TypeScript 类型
npm run mock:check    # 校验共享 Mock fixtures / SSE 场景
```

## 运行模式

| 环境变量 | 作用 |
|---|---|
| 不设置 | 默认 **Mock 模式**：所有数据 `dataMode=mock`，界面显示“演示数据” |
| `KANSHAN_API_MODE=http` + `KANSHAN_API_BASE=https://…` | 连接真实后端（F8 联调） |
| `KANSHAN_MOCK_SCENARIO=<name>` | 选择 Mock 场景，见仓库根目录 `contracts/mock/scenarios.json`（开发版也可在“设置 › 关于看山”切换） |
| `KANSHAN_ASSETS_DIR=<dir>` | 官方刘看山动作 GIF 所在目录；默认读仓库根目录未入库的 `刘看山素材/刘看山动态` |
| `KANSHAN_AURORA_DIR=<dir>` | 极光套装动作目录；默认读仓库 `assets/aurora`（动画 WebP）。设置 › 看山的套装 可在经典 / 极光间切换，选中的套装缺素材时退回另一套 |
| `KANSHAN_USER_DATA=<dir>` | 隔离本地数据目录（测试用） |

官方素材不进入仓库（F0_DECISIONS D4）；找不到素材时桌宠显示中性占位图。

## 架构

```
src/
  main/       主进程：三窗口、IPC、任务运行时、Mock / HTTP 客户端、本地存储、托盘与快捷键
  preload/    contextBridge：只暴露 DesktopBridge 的具名方法（沙箱、CommonJS）
  renderer/   pet.html（桌宠）· panel.html（面板）· game.html（颠球覆盖层）
  shared/     主进程与渲染进程共用的纯逻辑：契约类型、任务状态模型、SSE 解析、
              动画状态机、命中图、面板几何、文本长度、游戏规则、Mock 数据
```

- **安全边界**：所有窗口 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；渲染进程没有 Node、不直接联网；会话 token 只在主进程；构建产物注入严格 CSP；只允许打开知乎 https 链接。
- **任务在主进程**：`TaskRuntime` 按 `task_id` 持有 SSE 订阅，面板关闭、窗口隐藏、组件卸载都不会取消任务；只有用户点“取消分析 / 停止生成”才调用 API-12。断线只改 Stream State，按 `Last-Event-ID` 重连，游标过期改为快照轮询。
- **三组任务状态**：Task / Stream / Result（`src/shared/task/model.ts`），动画状态机只读不写（`src/shared/pet/animation.ts`，优先级沿用 V1.2 第 10 章）。
- **本地数据**：偏好在 `userData/prefs.json`；看山记得经 `safeStorage` 加密存 `memories.bin`，系统安全存储不可用（含 Linux `basic_text`）时直接报错，不写明文。
