---
name: painted-island-3d
description: 「谢邀·入戏」的视觉风格。用 Three.js 把可交互的 3D 场景实时"画"成纸上的水彩加墨线。只要在 apps/xieyao-stage 里新增或修改任何会被渲染的东西，就用这个技能：道具、房子、房间、天气、角色、转场、镜头。有人要"手绘 / 水彩 / 墨线 / 纸感"的 3D 场景时也用它。改编自 painted-animation（MIT）。
---

# 手绘水彩 3D：谢邀·入戏

这套方法让一座**能转、能点、能进屋**的 3D 浮空小岛，看起来像一张纸上手绘的水彩画。几何是真 3D，"画"出来的感觉全靠着色器管线。

- 代码在 `apps/xieyao-stage/`。风格模块是 `src/painted/`，可以单独复用；场景在 `src/scene/`：
  - `terrain.ts` 主岛台地、溪流中线、压平垫、岩崖；`water.ts` 溪流、泉池、瀑布、小桥；`mountains.ts` 远山；
  - `islets.ts` 主题副岛与吊桥；`foliage.ts` 阔叶 / 松 / 垂柳 / 花树、灌木、栅栏、路灯；`buildings.ts` 三间主屋与栈桥；
  - `town.ts` 陪衬屋群（通用民居 + 茶寮 / 水车坊 / 花房 / 书店 / 钟楼 / 桥头亭，自动选址）；`life.ts` 微活物（小猫、撑伞的人）；
  - `shapes.ts` 圆润岩块、浮石、云团；`island.ts` 总装（布局常量、石径石阶、林海分区、灯串、云海）。
- 运行：`cd apps/xieyao-stage && npm install && npm run kanshan && npm run dev`，然后打开 http://127.0.0.1:5190。
  - `npm run kanshan` 会把本地的刘看山官方 GIF 转成序列帧，放进已 gitignore 的 `public/kanshan/`。没有素材时会显示一个占位轮廓。
- 调试参数：`?w=storm|drizzle|dusk|night` 选初始天气，`?freeze=3.2` 冻结时间，`?q=low` 低画质，`?boil=1` 打开原技能的 12 fps 动态手抖（对比用），`?boil=0` 连静态毛边也关掉。
- 控制台钩子：`__stage.meshes()` 网格数、`__stage.fps()`、`__stage.gpu()`、`__stage.rooms()` 三间屋的屏幕坐标、`__stage.holdTween(k)` 把进出屋转场停在进度 k（截图用，`null` 恢复）。

## 三个目标（沿用原技能，改成可交互）

- **手作感**：颜料晕边、在纸纹里沉积、干后留水痕；墨线有笔压、偶有断笔；颜色和墨线各自带一层**固定在纸面上**的毛边位移（颜料不完全填满墨线）；最后整张乘上纸纹。
- **活着，但不晃**：活物在动：云在漂、树在摇、浮石在浮、雨在落、灯在缓缓呼吸、船在晃。**画面本身静止时纹丝不动**：不做全屏 12 fps 重画，主岛不上下浮，镜头不自动旋转。理由：这是会被长时间静看的交互场景，全屏抖动的体感是"页面在震动"（实测：12 fps 手抖让相邻两帧 7% 的像素在跳，静态毛边只有 0.5%，都来自真正的活物）。
- **一体**：一个世界、一套调色板。天气就是色彩弧，进屋和出屋都有转场。

## 规则

1. **只用手绘材质。** 网格一律用 `paintMesh(geo, {color, cls, flat, emissive, sway})` 创建。
   - 不用 `MeshStandardMaterial`、不加载模型和贴图、没有高光和 PBR。
   - 分类型选上色方式：
     - 实体（房子、树、道具）用 `CLS.wash`；
     - 背景（岩体、云海、草地）用 `CLS.fill`，颜色更晕、颗粒更重、墨线更淡；
     - 不要墨线的东西用 `CLS.bare`。
   - 块面感的东西（屋顶、岩石）加 `flat: true`。有机物（树冠、云）用圆团：参考 `island.ts` 的 `blob()`。
   - **不要用 0 级二十面体当树冠**，那一眼就是低多边形游戏的画风。
2. **墨线由管线自动画，别自己描。** 轮廓来自深度二阶差和法线差。法线通道永远用平滑法线。
   - 如果三角面内部也出了线，说明该修几何（合并顶点、提高细分），不要去调阈值。
3. **光只用加法。** 会发光的东西走 `GlowLayer.add()`，星星也放在辉光层里。
   - `emissive` 只决定窗户、灯罩本身的颜色。
   - 不要用亮色颜料去"画"光：颜料是减法混色，黄色盖在蓝色上会变绿。
4. **没有纯黑纯白。** 最暗是 `PAL.ink`，最亮是 `PAL.cream`，合成最后一步会把颜色夹在这两者之间。
   - 阴影是带色的，颜色来自天气预设里的 `shadow`。
5. **3D 世界里不写字。** 戏名、知友原话、按钮、提示全部放在 HTML 纸片层里（见 `style.css` 的纸卡样式）。
   - 知乎的真实内容**绝不能**画进 3D 场景：它必须可选中、可点开原文、可追溯。
6. **天气就是色彩弧。** 换天气只调用 `Weather.set(id)`，它会在 2.5 秒内渐变 `WORLD` 里的光、天空、雾、阴影色。
   - 物体的固有色不随天气改。
   - 雨、星、闪电都是强度值，同样渐变。
   - 新天气写进 `palette.ts` 的 `WEATHER`。
7. **转场不硬切。** 进出房间用 `uWipe`（带毛边的圆形收口，收到纸色），配合镜头推拉。
   - 新增其他场景切换时，也要先想好用什么转场。
8. **刘看山用官方序列帧做纸片人。** 用 `Kanshan` 类，类型是 `CLS.bare`：素材自带墨线，不要再描一遍。要"动"（跑、踢、跳）时用 `KanshanPuppet`：把官方**无球**待机帧剪成身子 + 两条腿三块纸片，各自绕髋关节转（皮影原理，造型一笔不改）。**绝不播放 `运球.gif`**（那张图里画着一颗粘在肚子上的假球）。
   - **不要自建 3D 刘看山模型，也不要改配色**（IP 规则：只能加装饰，不能改核心造型）。要做 3D 模型，先找主办方确认。
   - 素材不进仓库。
9. **静止时不抖。** 不往合成着色器里加随时间变化的屏幕空间噪声（`uBoilOn` 默认 0）；不给大块静物（主岛、建筑）加持续的亚像素位移或缩放脉动，否则墨线会持续"爬"。悬停反馈用平滑过渡后停住的形式。
10. **随天气的东西接 `WORLD`，不写死颜色。** 云团、炊烟用 `cloudTint`（PaintKit / paintMesh 选项），雨丝和水花用 `WORLD.uRainCol`，饱和度走 `WORLD.uSat`。在夜里出现一团奶白色，就是有东西写死了颜色。
11. **远景靠大气透视，不靠细节。** 远山用 `haze`（雾距离乘数）+ `peakClear`（山顶透出云雾）+ `moonlit`（夜里雪面泛银光），颜色全由天气的光、雾驱动。远处的东西只给大块形和色，不加小件。
12. **先登记平地再放东西。** 建筑、广场用 `addPad()` 压平地面；所有摆放一律 `topY(x, z)` 取高；种树走 `blocked()`，避开屋、路、溪、岛沿，以及**门前视线走廊**（进屋镜头从这里推进）。
13. **陪衬不抢主角。** 陪衬屋的细节密度明显低于三间主屋（屋顶是两块色面 + 几道瓦痕，不逐片画）；屋顶用更沉更灰的一组色，不用主屋的陶红、暮紫、青碧；窗大多不亮，亮的用暗一档的暖色，且不登记墙面回弹。微活物要安静：小猫只呼吸，撑伞的人只在雨天出来慢走。
14. **远山不勾线。** 远山用 `CLS.bare`（没骨画法，只靠色块和大气透视），山脚用 `mistBase` 融进云色：否则云海平面和山体相交处会出现一条水平硬直线。
15. **确定性。** 搭场景和写着色器时都不用 `Math.random()`，用 `h3 / n3 / lcg / hash12`。（小游戏的运行时随机落点不算：那是玩法，不是场景。）
   - 这样同一份代码永远是同一座岛，`?freeze=` 截图可以直接对比。
16. **交互分档，不是每栋屋都能点。** 全岛只有 6 处地标 + 运动副岛可点（暖灯 + 悬停反馈），其余屋子只管烟火气。第一档 `overlay`（不转场：轻滑镜 + 半透明宣纸浮层，背景照常运转）、第二档 `room`（推门 + 毛边转场；同路人小屋是心事剧场，剧场里「去听雨亭」直接转镜到陪坐）、`sit`（滑镜陪坐，不弹窗；只浮固定文案的小气泡，不调模型、不计时）、第三档 `play`（两段式：直达切岛运镜 `islandFlight()` 上岛 → 轨道旋转中心切到副岛中心、自由 360° 漫游 → 再点设施才切观赛机位开玩；退出球局回漫游，左上角或点远处主岛飞回）。新增地标就往 `island.landmarks` 里加一项并写明 `tier`；副岛上的新设施往 `sports.facilities` 里加一项（`ready: false` 只出提示）。
17. **场地和玩法解耦。** 运动副岛（`scene/sports.ts`）只提供 `Venue`（场心、轴向、边界、地面高度、观赛机位、灯塔、预留空地 `slots`）；具体玩法写成 `SportGame`（`games/*`），共用 `Hud`、`Particles`、`Sfx`。二期篮球半场直接挂到 `venue.slots.court`（漫游入口已在 `facilities` 里占好：`court`）。
18. **脚和球必须同一帧对上。** 小游戏里球心严格从 `puppet.footContact()` 的世界坐标起飞（脚背 + 球半径）；输入按事件时间戳落到对应的物理子步里判定；看山提前跑到用**同一个积分器**预判出的落点。不要"球在附近就算踢到"。
19. **看山跑动只用纸偶双腿。** 跑步全程是两条腿反相正弦摆动（步频随速度 3–7 步/秒、轻微前倾、落脚小颠），起跑急停用 `runK` 平滑过渡；不要在跑动里切序列帧（截帧硬切循环 + 模式来回闪 = 抽搐）。转身让 `pose.facing` 连续过 0（纸片翻面），击球那一刻再钉回 ±1。

## 速查

| 想做 | 用 | 位置 |
|---|---|---|
| 一个手绘物体 | `paintMesh(geo, opts)` | `painted/materials.ts` |
| 一盏灯 / 一扇亮窗 | `glows.add(pos, r, color, base, flicker)` + `emissive: 1` | `painted/effects.ts` |
| 雨、水花、风雾 | `makeRainSystem({ quality, topY, rimR, shelters })`，放进 `fxScene`；`shelters` 是檐下不下雨的区域 | `painted/effects.ts` |
| 星 | `makeStars()`，放进 `glows.scene` | `painted/effects.ts` |
| 圆润岩块 / 浮石 / 云团 | `roundRock()`、`floatingIslet()`、`cloudPuffGeometry()`，配 `keepColors: true` 加进 PaintKit | `scene/shapes.ts` |
| 批量小件 | `new PaintKit()` → `box / cyl / add(...)` → `finish(group)`：按着色参数合并成少数网格 | `painted/kit.ts` |
| 换天气 | `weather.set('night')` | `painted/weather.ts`、`palette.ts` |
| 全局光、雾、时间 | `WORLD.*`（所有材质共享） | `painted/materials.ts` |
| 调画风 | `pipeline.composite.uniforms`：`uWobble` 手抖、`uLineW` 线宽、`uEdgeDark` 晕边、`uGran` 颗粒、`uPaperK` 纸感 | `painted/pipeline.ts` |
| 转场 | `uWipe` 0→1 收口，`uWipeCenter` 设为屏幕坐标 | `painted/pipeline.ts`、`main.ts` |
| 地面高度 | `topY(x, z)`：放东西前先取地面高度；`addPad(x, z, r)` 压一块平地；`riverDist(x, z)` 离溪多远 | `scene/terrain.ts` |
| 水面 | `waterMaterial({ flow, fall, length })`，几何要带 uv（u 横向 0..1，v 顺流长度） | `painted/materials.ts`、`scene/water.ts` |
| 远山 | `buildMountains({ base })`：两圈山脉面片，每圈一张网格 | `scene/mountains.ts` |
| 副岛 / 吊桥 | `floatingIslet()` + `isletTopLocal()` 取顶面高度；`ropeBridge(kit, a, b, sag)` | `scene/islets.ts` |
| 陪衬屋 | `buildTown(glows, site, bridgeHead)`：在 `PLAN` 里加一项（类型 + 大致位置 + 半径），`site.ok()` 负责避让 | `scene/town.ts` |
| 微活物 | `buildCat()`、`buildWalkers(routes, topY)` | `scene/life.ts` |
| 树种 | `addPaintedTree`（可传 `FLOWER_PALETTES` 变花树）、`addPineTree`、`addWillowTree` | `scene/foliage.ts` |
| 截图机位 | `__stage.view(距离, 俯仰, 方位)`；`__stage.stats()` 网格数与三角面数 | `main.ts` |
| 可点击的地标 | 往 `island.landmarks` 里加一项（`tier`、`pick` 射线对象、`front` 朝向、`box` 包围盒）；`room` 档进屋镜头 `roomShot()`，`overlay` 档 `glanceShot()` 会避开遮挡从正面略高处看 | `scene/island.ts`、`main.ts` |
| 宣纸浮层 | `PaperOverlay.show('ask' \| 'brief' \| 'vote')`；M5 在 `.paper__body` 挂真实 React 组件 | `ui/paper.ts` |
| 运动副岛 / 球场 | `buildSportsIslet(glows, shadows)` → `{ venue, bridgeEnd, pick, orbit, facilities, update }`（`orbit` = 漫游旋转中心与初始机位）；灯塔暴雨 / 深夜自动亮（光晕 + 回弹 + 草面光池） | `scene/sports.ts` |
| 小游戏 | `GameFactory(venue, { camera, hud, fx, sfx, exit, result })` → `SportGame`（`present(on)` 上岛就站在场上、`start()` 先把球带回开球点、`stop()` 退出球局不瞬移）；颠球见 `createSoccerJuggle`；观赛机位由 `main.ts` 的 `playShot()` 按画幅把整片球场 + 球的活动边界装进画面 | `games/types.ts`、`games/soccerJuggle.ts` |
| 看山纸偶 | `new KanshanPuppet(size)`：`pose`（puppet / frame、腿角、形变、前倾、蹦跳、朝向）→ `apply()`；`footContact()` / `headContact()` 给出世界坐标 | `scene/kanshanPuppet.ts` |
| 粒子 / 音效 / 计分 | `Particles.burst({ kind: 'star' \| 'grass' \| 'water' })`（fxScene）、`Sfx.kick()`（WebAudio 合成）、`Hud.pop()` / `result()` | `games/fx.ts`、`games/audio.ts`、`games/hud.ts` |
| 音景 | `soundscape.setWeather / setSport / setPref('ambient'\|'music')`、`update(weather.strike(), t)`；总线在 `audio/hub.ts`（sfx / ambient / music 三路 + 各自受开关控制的混响送出口，`setHidden()` 淡出挂起） | `audio/soundscape.ts`、`audio/hub.ts`、`ui/sound.ts` |
| 运动公园玩法 | `ParkGame`（`present / start / stop / view() / pointer?() / restart?()`）；`PuppetRig` 共用纸偶身体（跑 / 跳 / 出脚 / 欢呼 / 懊恼）；`AimLine` 手绘虚线弧；足球场 `Venue.netHit()` 撞网鼓起，篮球场 `CourtVenue`（篮筐 / 篮板 / 投篮点 / `netKick()`） | `games/types.ts`、`games/rig.ts`、`games/aim.ts`、`games/penalty.ts`、`games/hoopShot.ts` |
| 宿主嵌入 | `setHost({ mountPaper, mountRoom, juggleBest, assetBase, heart, lamps, startAt })`（必须在加载 `main.ts` 之前）：桌面端把真实页面挂进 `.paper__body` / `.room__body`，小岛只负责镜头和收放 | `host.ts`、`apps/desktop/src/renderer/src/stage/` |
| 心事剧场（M7） | `new HeartTheatre(stage, back)`：同路人小屋推门后挂进 `.room__body`；分寸逻辑（危机词、热线、天色跟时间、后来呢、记忆灯）全在 `heart/logic.ts`，纯函数，桌面端单测直接测；切幕走 `paint(html, after)`（出幕 → 换内容 → 错峰入幕，`enterDelays()`） | `ui/heart.ts`、`heart/logic.ts`、`heart/samples.ts` |
| 深度遮挡材质 | 自定义着色器的网格挂 `userData.depthMat`；`depthRole(userData, mat)` 决定 own / skip / solid；`__stage.depthRoles()` 验收 | `painted/pipeline.ts`、`scene/kanshan.ts`、`scene/kanshanPuppet.ts` |
| 听雨亭轻陪伴 / 记忆灯 | `SitCompanion`（固定文案气泡 + 角落小灯）；`MemoryLamps(glows, island.lampSpots)`（只用辉光精灵） | `ui/sitCompanion.ts`、`scene/memoryLamps.ts` |
| 脚本调试 | `__stage.open(id)` 触发地标（`sports` 进漫游）、`__stage.facility('soccer')` 漫游时点设施、`__stage.home()`、`__stage.back()`、`__stage.mode()`、`__stage.game.state()`；`game.manual = true` + `game.step(1/60, n)` 按固定 60fps 手动推进并返回逐帧姿态（软件渲染机上验步态）；`game.auto = true` 自动颠、`game.freezeOnHit = true` 冻在触球帧；无 GPU 截图机加 `?dtmax=1` | `main.ts` |

## 工作流：改完一定要"看"

你没法靠读代码看出画面效果。每次改动都按这个流程走：

1. `npx tsc --noEmit`
2. 在 5190 端口开着 dev server 的情况下，运行 `npm run shots`：四种天气各截一张图到 `shots/`。
   - 截图用无头 Chrome 加 SwiftShader（软件 WebGL）。
   - **Claude 桌面应用的浏览器面板禁用了 WebGL，看不到 3D 画面**，不要用它验收画面。
3. 用 Read 工具逐张打开截图，对照下面的检查清单。
4. 交互要用脚本验证：Playwright 配合同样的 SwiftShader 启动参数，模拟悬停、点击进屋、返回、换天气，并检查控制台没有报错。
5. 改了再截图，直到清单全过。

### 检查清单

- [ ] 第一眼读起来是"手绘水彩"，不是"带描边的低多边形游戏"（最常见的失败）
- [ ] 墨线只出现在轮廓和真正的折角，树冠、云、岩石内部没有三角面网格线
- [ ] 颜料略微溢出或没填满墨线；色块边缘有深色堆积；暗处能看到纸纹颗粒
- [ ] 没有纯黑纯白，没有高饱和的数码色；阴影带天气的色调
- [ ] 光只有暖色加法光晕，没有发灰、发绿的"颜料光"
- [ ] 每种天气的主体（岛、三间屋、刘看山）都读得清；远处更淡、更偏天色
- [ ] 刘看山没有被描两遍，大小足够在第一眼找到
- [ ] 世界里没有文字；文字都在纸卡上，并且能选中
- [ ] 转场全程没有残留的碎片；转场中和结束后控制台都没有报错
- [ ] 竖屏（390×844）下岛完整、按钮不挡主体、没有横向滚动

## 性能预算

- 每个网格每帧要画 4 遍（主通道、法线通道、辉光遮挡、雨雾遮挡），所以**网格总数尽量控制在 250 个以内**，越少越好。静态小件一律进 PaintKit；会整体一起动的东西（整片云海）也合成一张网格再整体转。
- M6 / M7 基线：主场景 169 个网格（M7 的 7 盏记忆灯并进现有合批，没有新增网格）；需求书上限 200。
- 当前基线（M4 运动副岛）：主场景 155 个网格、约 26.7 万三角面（M3 是 123 个网格，M2 是 93 个，M1 是 69 个）。需求书上限 180 个网格。三角面大头是树冠圆团（每团 320 面）和云团；远处的云团已降到低细分。再加东西时先看 `__stage.stats()`。
- 暖灯回弹上限 `MAX_LAMPS = 20`（现在用了 18 盏：其中 4 盏是夜场灯塔，按天气改半径开关，`registerWorldLamp` 返回槽位下标）。超出的灯只有光晕没有墙面回弹。
- 像素比上限 1.5；`?q=low` 时为 1。合成着色器大约 20 次采样。
- 目标：集成显卡、1080p 下 60 fps。**这一条还没在 Windows 真机上测过**，需要在评委同类的机器上实测。
- 如果要嵌进桌宠，放在单独的不透明窗口里，不要放进透明的桌宠窗口：透明窗口加后期处理，会让开销和兼容性风险都翻倍。
- WebGL 创建失败时页面会显示"小岛暂时浮不起来"的纸卡，不能留白屏。

## 已知坑

- 共享的 `VERTEX_BODY` 里用到的 uniform 都必须在顶点着色器里声明。漏掉一个 `uTime`，所有手绘材质都会静默编译失败，整座岛直接消失。
- 法线通道用了分面法线，会让每个三角面都出墨线。
- 俯视镜头几乎看不到地平线以上的天空：天空渐变、云带和星星都要铺到地平线以下。
- 小亮点（星星）放在主通道，会被水彩晕边压成黑圈，所以要放进辉光层。
- 转场半径收到 0 时，毛边噪声会在中心留下碎片，所以半径要收到负值。
- CSS 给元素设了 `display` 后，HTML 的 `hidden` 属性就失效了，样式表里需要 `[hidden] { display: none !important; }`。
- 雨丝的世界宽度在 30 单位外只有零点几像素，会被光栅化直接丢掉（"细雨看不见"）。顶点着色器里按到相机的距离把线宽保底到 ~1.3 像素；颜色必须比天空深（浅天）或比天空亮（深天）。
- 墨线轻重如果只看当前像素的类别，物体贴着天空的外轮廓那一圈像素属于天空（权重最重），云和岛体就会被描成粗黑的贴纸边。要取两侧非天空类别里较重的那个。
- 首屏机位（距离 67、俯仰 1.35）要同时装下：雪山、小镇、两侧副岛与吊桥、瀑布、码头。再往岛外加东西时，先确认它还在首屏里。
- 树和屋子抢地：先放屋、再种树时，树会被挤掉一大片。种树的区域要在屋群之间和岛沿另外补，`scatter()` 的尝试次数也要够。
- 远山要能被看见：默认镜头的视野上沿要高过地平线一点（现在俯仰 1.35 弧度），山顶才不会被画框切掉；山脚埋进云海，看不见的部分不用做细。
- 峰的宽度太窄（高斯宽度 < 0.2 个半宽）会长成尖刺石笋；近圈的峰要比远圈更宽更矮。
- 进屋镜头不能沿直线推到"焦点前 N 米"：建筑一变大就会穿进屋顶。按包围盒算距离、从门口方向进，镜头走球坐标弧线，中途用射线检查有没有别的东西挡住。
- 球场白线不能用 `CLS.bare`：不同类别相邻会被当成轮廓描成黑边（夜里尤其明显）。白线和草皮同为 `CLS.fill`，略带 `emissive` 让它在夜场灯下依然是浅色。
- 割草条纹不要一道一块平面：硬色边会被水彩晕边描成一道道墨线。整张草皮一个网格，条纹交界留 0.3 米的顶点色过渡。
- 纸偶镜像（朝左）时面片绕序反了，材质要 `DoubleSide`；球要放在立牌前方（球半径 + 一点），不然会和纸片相交被切掉一半。
- 软件渲染（SwiftShader）一帧要一两秒，`dt` 被截到 0.1 秒后小游戏会慢十倍：脚本测试加 `?dtmax=1`。
- `rAF` 首帧的时间戳可能早于脚本初始化时记的 `performance.now()`，`dt` 会是负数：一律夹到 `[0, 0.1]`。
- 草上滚动只用指数阻力（`v·e^{-kt}`）时尾巴极长，一颗慢球要滚好几秒才停：加一个恒定滚动摩擦，球在有限时间停稳；拨球初速度按这条阻力方程反解。
- 观赛机位别写死距离：换个画幅（4:3、竖屏）球门就被切。按画幅二分出最近距离，再把框住的范围挪到画面中央；球的活动边界也要收进取景范围，漏球才不会滚出画。
- 跑动朝向按横向速度判断时要有死区：纵深方向跑时 x 分量很小，正负来回跳，纸偶会左右狂翻。
- 飞行途中重算落点时，站位朝向要和"这一球已经选好的朝向"比，不能和看山此刻的朝向比：跑起来朝向跟着速度变，最优站位会在球两侧来回翻，看山左右横跳、玩家点了也踢不到。触球判定也两个朝向都试一下（顿帧里转身）。
- 头球这类"要卡准时机"的彩蛋必须有预按缓冲和明确提示：只认起跳顶点那一瞬的点击，玩家几乎接不到。
- 雷声别靠"采样到闪光那一帧"来触发：闪光只亮 0.2 秒，低帧率（软件渲染一帧一两秒）时整道都会被跳过。按 `Weather.strike()` 的时刻表排雷声。
- 混响要按音轨分送出口：和声垫 / 风铃直接接进同一个混响，会绕过开关，关掉以后还剩 -40 dB 的尾巴。
- 世界暖灯（`MAX_LAMPS = 20`）已经用满：再加灯塔要么复用现有灯位，要么先确认 `__stage.lamps()` 还有空位；超出的灯 `registerWorldLamp` 会返回 -1（只剩光晕，不照地面）。
- E2E（Electron + 软件渲染）里小游戏默认每帧最多走 0.1 秒、慢十倍：用 `__stage.setDtMax(1)`（等同 `?dtmax=1`）。
- 动态推拉机位：拉远要比推近快（球飞出去先保住视野），推近要有下限（不比整场距离的六成更近），否则镜头一直在抽。
- 观赛机位"站在投篮者身后、往一侧偏"时，偏向要朝球场里侧：往场外偏，镜头会落到场边灯塔、凉棚头顶，灯杆立在主角和目标之间、棚顶切进画角。高的场边设施放在目标背后（底线后），别放在机位的视线走廊里；改完用 `__stage.sightline()` / `__stage.clutter()` 逐个机位量，不要只凭一两张截图。
- 取景上沿要按计分条的实际像素高度留白：窗口一小，计分条占画面的比例变大，固定留 10% 会让篮板躲到计分条后面。
- 固定定位的 flex 小控件在媒体查询里换锚点（`bottom` → `top`）时，要同时把另一边设成 `auto`；更高优先级的规则（`body.playing .sound`、宿主页面的覆盖样式）也要一起改，否则 `top` + `bottom` 同时生效，控件被竖着拉满全屏。
- 循环底噪别把首尾音量乘到 0 当"交叉淡化"：每圈都会塌出一个空拍（缓冲越短越明显）。多生成一段尾巴，用等功率曲线叠混进开头；`loopStart` 保持 0，用 `start(t, offset)` 错开各层相位。
- 切岛 / 长距离运镜不要插经过近处物体的中间控制点：镜头会先贴近再猛地拉远。注视点直线移动、视距在对数空间插值，全程单调。
- HTML 纸卡的类名先 grep 一遍再起：M6 计分条的小爱心叫 `.heart`（红字），心事剧场根节点一开始也叫 `.heart`，整张剧场的字都被染成了红色。新模块用带前缀的根类名（`.heart-theatre`）。
- 纸卡的入场动画从 `opacity: 0` 开始时，**必须有脚本兜底落到最终态**：软件渲染下主循环一帧一两秒，CSS 动画 / 过渡可能停在第 0 帧，整幕内容就是透明的（截图里一片空白）。心事剧场的做法：`.is-entering` 摆好起点 → 强制回流后撤掉 → 过渡该结束时（总时长 + 120ms）给子项设 `transition: none` 再撤掉入场类，直接跳到终点；真机上这时早已走完，看不出变化。跟着 3D 物体走的小气泡，淡入淡出在帧循环里按时间算。
- 异步换幕（先出幕再换内容）后，不要在 `paint()` 之后同步去找新节点挂监听：输入、回车用容器上的事件委托，聚焦 / 滚动放进 `paint(html, after)` 的回调。出幕中旧内容设 `inert`，连点时取消上一次的定时器、只认最后一次。E2E 等 `heart().moving === false` 再读 DOM。
- 换幕（`innerHTML` 整块替换）后把滚动位置放回顶部：点了下面的卡片再换幕，容器还停在原来的 `scrollTop`，新内容在可视区外面。
- **辉光 / 雨雾通道的深度遮挡不能用全局 `scene.overrideMaterial`**：它会盖掉自定义着色器的 `discard` 和顶点变形。刘看山立牌是一整张方形面片，靠 alpha 裁出轮廓，被盖掉后整张方块写进深度，身后的路灯光晕、窗光、雨雾被裁出一块"方形贴纸暗影"。自定义裁剪 / 变形的网格要带 `userData.depthMat`（`colorWrite: false`，顶点变换与裁剪和主着色器一模一样）；半透明不写深度的网格在遮挡预渲染里跳过；见 `pipeline.ts` 的 `depthRole()`。新加纸片类角色、带 `discard` 的面片时一并补 depthMat。
- 新加的小摆件（记忆灯的木桩 + 纸罩）用已有的 `CLS.detail` 参数加进 `env` 合批：着色参数相同就并进现有网格，网格数一个不涨；会亮的部分只走 `GlowLayer`，不要再占 `MAX_LAMPS`。

## 与原技能的差异

| painted-animation | 本技能 |
|---|---|
| 逐帧离线渲染成视频，约 1.5 s/帧 | 实时渲染，目标 60 fps，可交互 |
| 只许 2D，禁止 3D 投影 | 3D 几何，"手绘感"由着色器合成 |
| `paint()` / `inkLine()`（p5.brush） | `paintMesh()` 加合成管线里的晕边、颗粒和自动墨线 |
| 帧是时间的纯函数 | 画面是时间的纯函数；交互状态（镜头、悬停）照常 |
| 不写字 | 世界里不写字，文字放在 HTML 纸卡层 |
| 主角 Clawd | 刘看山官方序列帧纸片人；运动时剪成三块纸偶（不改造型） |

来源与许可见 `THIRD_PARTY.md`。
