# 看山奇旅 · 最小 Demo（南京篇：红山森林动物园 + 夫子庙—秦淮河）

V1.2 导演流程的最小可玩版本：**动漫化静景 + 刘看山讲解（TTS 配音、逐词字幕）→ 用户选择 → Remotion 预制过场 → 下一站静景**。
两章可玩：红山森林动物园（5 站、5 段过场）、夫子庙—秦淮河（6 站、7 段过场），开场选章节，结尾明信片可进下一章。

> 这是独立网页 demo，**还没接入桌面端菜单，讲解也还没接知乎检索**（台词是人工核对过来源的固定脚本）。
> 下一步方向见 [docs/看山奇旅_V1.3_需求草案_游戏化旅程.md](../../docs/看山奇旅_V1.3_需求草案_游戏化旅程.md)。

## 素材不在仓库里

场景图授权未确认、刘看山官方素材不公开分发，所以 `web/public/`、`transitions/public/` 整个被忽略。本机需要：

| 素材 | 默认位置（仓库根目录，均已忽略） | 环境变量 |
| --- | --- | --- |
| 动漫化场景图 | `zhihu-images/红山森林动物园/`、`zhihu-images/秦淮河/南京夫子庙与秦淮河_动漫化/01_日系手绘插画_独立图/` | `QILV_IMAGES_DIR` |
| 刘看山动作 GIF | `刘看山素材/刘看山动态/` | `KANSHAN_ASSETS_DIR` |

## 从零跑起来

```bash
# 1. 整理素材 -> web/public/bg、web/public/pet、transitions/public/bg
pip install pillow realesrgan-ncnn-py edge-tts     # realesrgan 可选（低清图超分，需 Vulkan 显卡）
python tools/prepare_assets.py

# 2. 配音（免费 Edge 在线神经语音，无需 Key；只合成缺失或改过的句子）
cd web && python scripts/gen_tts.py               # 需要代理时加 --proxy http://host:port（默认读 HTTPS_PROXY）

# 3. 过场视频（Remotion）-> web/public/transitions/*.mp4
cd ../transitions && npm install && node render-all.mjs          # 或指定 id：node render-all.mjs T-QH-bank-boat

# 4. 启动
cd ../web && npm install && npm run dev            # http://127.0.0.1:5180/
```

Windows 上可以直接双击 `启动Demo.cmd`（第 4 步）。两个 `.npmrc` 都指向 npmmirror（境内 npm 官方源不稳定）。
Remotion 在 Windows 上用本机 Chrome 渲染（它自带的 Chrome Headless Shell 下载地址在境内网络不通），路径可用 `REMOTION_CHROME` 覆盖。

操作：空格 / → 下一句（说话中则跳过这句）；右上角开关自动播放、配音，打开「来源」抽屉；过场可跳过。

## 结构

| 路径 | 作用 |
| --- | --- |
| `web/src/content.json` | 多章节脚本：`chapters`（开场、明信片、知乎卡、下一章）、`scenes`（台词、资料类型与来源、追问、选择）、`sources`（逐条核对过的出处与原文摘录） |
| `web/src/audio.json` | 每句配音的逐词时间轴（与 `public/audio/*.mp3` 一起由 `gen_tts.py` 生成） |
| `web/src/App.tsx` | 舞台与状态机：开场选章 → 静景讲解 → 追问 / 选择 → 过场视频 → 下一站 → 明信片；视频失败或「减少动态」时淡入降级 |
| `web/scripts/gen_tts.py` | Edge TTS（默认 `zh-CN-YunxiaNeural`）生成 mp3 + 逐词时间轴，按文本哈希增量合成 |
| `web/scripts/add_qinhuai.py` | 第二章内容的生成脚本（幂等）；改秦淮河台词改这里再跑一遍 |
| `transitions/src/stages.json` | **过场与前端共用的取景参数**（cover + objectPosition），以及过场清单 |
| `transitions/src/SceneTransition.tsx` | 过场：A 缓推 → 遮挡物扫过（`leaves` 树叶 / `bamboo` 竹林 / `lanterns` 红灯笼 / `water` 水中灯影，`dusk` 白天入夜）→ B 从推近回落；首帧 = A 静景、末帧 = B 静景 |
| `tools/prepare_assets.py` | 素材整理与低清图超分 |
| `_e2e/walk.mjs`、`walk-qh.mjs` | puppeteer 走完两章并截图（需先启动 dev；`CHROME_PATH` 指定浏览器） |

改了某个场景的 `objectPosition`，要同时改 `stages.json` 和 `content.json`，并重渲涉及它的过场，否则视频末帧和静景会对不上。

## 内容与已知问题

- 每句台词标了资料类型（官方资料 / 媒体报道 / 第三方攻略 / 物种常识 / 古诗文 / 看山串场 / 资料不足），来源抽屉里能看到出处、日期、原文摘录。查不到可靠来源的，刘看山直接说“还没核实”。
- 「知乎网友怎么说」目前只是待接入卡片 + 少量知乎文章链接（未逐篇审校）；正式版改为“知乎检索 → 大模型摘取润色 → 刘看山讲”，见 V1.3 草案。
- 秦淮河 02–06 是 722 宽的六宫格裁图，现在靠超分顶上；`06_戏台` 画面上的“南京夫子庙”匾额是生图时加的（原照片没有），讲解里已如实说明，重生成时建议去掉。
