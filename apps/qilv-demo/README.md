# 看山奇旅 · 最小 Demo（南京篇：红山森林动物园 + 夫子庙—秦淮河）

V1.2 导演流程的最小可玩版本：**动漫化静景 + 刘看山讲解（TTS 配音、逐词字幕）→ 用户选择 → Remotion 预制过场 → 下一站静景**。
两章可玩：红山森林动物园（5 站、5 段过场）、夫子庙—秦淮河（6 站、7 段过场），开场选章节，结尾明信片可进下一章。

> 这是独立网页 demo，**还没接入桌面端菜单，讲解也还没接知乎检索**（台词是人工核对过来源的固定脚本）。
> 下一步方向见 [docs/看山奇旅_V1.3_需求草案_游戏化旅程.md](../../docs/看山奇旅_V1.3_需求草案_游戏化旅程.md)。

## 哪些素材在仓库里

| 素材 | 在仓库里？ | 说明 |
| --- | --- | --- |
| 动漫化场景图 `web/public/bg/*.jpg`（15 张，约 9.5MB） | ✅ | 前端静景与 Remotion 过场共用同一份；来源与授权状态见 [`web/public/bg/CREDITS.md`](web/public/bg/CREDITS.md) |
| 配音 `web/public/audio/*.mp3`（62 句，约 2.9MB） | ✅ | 与 `web/src/audio.json` 的逐词时间轴配套 |
| 刘看山官方动作 GIF `web/public/pet/` | ❌ | 知乎 IP，仅授权比赛使用、不公开分发；本机从 `刘看山素材/刘看山动态/`（或 `KANSHAN_ASSETS_DIR`）整理 |
| 过场视频 `web/public/transitions/*.mp4`（12 段，约 90MB） | ❌ | 体积大，用 Remotion 重渲 |

换场景图时，把新的动漫化原图放进仓库根目录 `zhihu-images/`（不要提交原图；或用 `QILV_IMAGES_DIR` 指定别处），再跑 `tools/prepare_assets.py`。

## 从零跑起来

```bash
# 1. 刘看山动作 GIF -> web/public/pet（场景图已在仓库里；有 zhihu-images/ 时会顺带重新整理场景图）
pip install pillow realesrgan-ncnn-py edge-tts     # realesrgan 可选（低清图超分，需 Vulkan 显卡）
python tools/prepare_assets.py

# 2. 配音已在仓库里；改了台词才需要重跑（免费 Edge 在线神经语音，无需 Key；只合成改过的句子）
cd web && python scripts/gen_tts.py               # 需要代理时加 --proxy http://host:port（默认读 HTTPS_PROXY）

# 3. 过场视频（Remotion）-> web/public/transitions/*.mp4
cd ../transitions && npm install && node render-all.mjs          # 或指定 id：node render-all.mjs T-QH-bank-boat

# 4. 启动
cd ../web && npm install && npm run dev            # http://127.0.0.1:5180/
```

Windows 上可以直接双击 `启动Demo.cmd`（第 4 步）。两个 `.npmrc` 都指向 npmmirror（境内 npm 官方源不稳定）。
Remotion 在 Windows 上用本机 Chrome 渲染（它自带的 Chrome Headless Shell 下载地址在境内网络不通），路径可用 `REMOTION_CHROME` 覆盖。

操作：空格 / → 下一句（说话中则跳过这句）；右上角开关自动播放、配音，打开「来源」抽屉；过场可跳过。

## 连接后端（联调）

前端只通过 `/api/v1` 访问后端，会话由后端签发（`POST /api/v1/sessions`），前端不内置 token，也不打包任何密钥。

| 模式 | 后端 | 前端 | 界面标识 |
|---|---|---|---|
| Mock 后端 | `cd backend && npm run dev`（默认 `KANSHAN_MODE=mock`，127.0.0.1:8787） | `npm run dev`，Vite 把 `/api/v1` 代理到 8787 | 「Mock 后端（［示意］数据）」 |
| 受控 Live 测试 | 后端 `.env` 配 `KANSHAN_MODE=live` 与知乎 / DeepSeek 密钥（只放后端），或接本机替身 `backend/scripts/fake-upstream.mjs` | 同上；后端不在 8787 时设 `QILV_PROXY_TARGET=http://127.0.0.1:<端口>` | 「实时服务（知乎检索）」 |
| 正式部署 | nginx 同源转发 `/api/`（见 `deploy/china/`） | `npm run build`，`dist/` 与 API 同源；分域部署时构建前设 `VITE_QILV_API_BASE=<后端公开地址>` | 同 live |
| 后端不可达 | — | 旅程自动走离线示意脚本 | 「离线演示脚本（来源已人工核对，非实时检索）」 |

后端返回的业务错误（额度、功能关闭、模型不可用等）会如实显示，不会自动切成离线；只在用户点「用离线演示继续」时才进入离线演示。

测试：

```bash
npm test                    # 单元 / 组件测试（jsdom）
npm run typecheck           # 含 src/integration 的 node 类型检查
npm run test:integration    # 跨真实 HTTP：启动真实 Fastify 子进程（需先在 backend/ npm ci）
# 浏览器 E2E（_e2e/）：journey-live.mjs 需后端 mock + npm run dev；journey.mjs 在后端停止时验证离线降级
```

整套验收（单测、联调、全部浏览器 E2E）也可以在 Docker 里隔离运行，见 `deploy/qilv-it/`。城市扩展流程见 `docs/qilv/ADD_CITY.md`。

## 结构

| 路径 | 作用 |
| --- | --- |
| `web/src/content.json` | 多章节脚本：`chapters`（开场、明信片、知乎卡、下一章）、`scenes`（台词、资料类型与来源、追问、选择）、`sources`（逐条核对过的出处与原文摘录） |
| `web/src/audio.json` | 每句配音的逐词时间轴（与 `public/audio/*.mp3` 一起由 `gen_tts.py` 生成） |
| `web/src/App.tsx` | 舞台与状态机：开场选章 → 静景讲解 → 追问 / 选择 → 过场视频 → 下一站 → 明信片；视频失败或「减少动态」时淡入降级 |
| `web/scripts/gen_tts.py` | Edge TTS（默认 `zh-CN-YunxiaNeural`）生成 mp3 + 逐词时间轴，按文本哈希增量合成 |
| `web/scripts/add_qinhuai.py` | 第二章内容的生成脚本（幂等）；改秦淮河台词改这里再跑一遍 |
| `transitions/src/stages.json` | **过场与前端共用的取景参数**（cover + objectPosition）和过场清单；Remotion 的 publicDir 指向 `web/public`，两边读同一份静景 |
| `transitions/src/SceneTransition.tsx` | 过场：A 缓推 → 遮挡物扫过（`leaves` 树叶 / `bamboo` 竹林 / `lanterns` 红灯笼 / `water` 水中灯影，`dusk` 白天入夜）→ B 从推近回落；首帧 = A 静景、末帧 = B 静景 |
| `tools/prepare_assets.py` | 素材整理与低清图超分 |
| `_e2e/walk.mjs`、`walk-qh.mjs` | puppeteer 走完两章并截图（需先启动 dev；`CHROME_PATH` 指定浏览器） |

改了某个场景的 `objectPosition`，要同时改 `stages.json` 和 `content.json`，并重渲涉及它的过场，否则视频末帧和静景会对不上。

## 内容与已知问题

- 每句台词标了资料类型（官方资料 / 媒体报道 / 第三方攻略 / 物种常识 / 古诗文 / 看山串场 / 资料不足），来源抽屉里能看到出处、日期、原文摘录。查不到可靠来源的，刘看山直接说“还没核实”。
- 「知乎网友怎么说」目前只是待接入卡片 + 少量知乎文章链接（未逐篇审校）；正式版改为“知乎检索 → 大模型摘取润色 → 刘看山讲”，见 V1.3 草案。
- 秦淮河 02–06 是 722 宽的六宫格裁图，现在靠超分顶上；`06_戏台` 画面上的“南京夫子庙”匾额是生图时加的（原照片没有），讲解里已如实说明，重生成时建议去掉。
