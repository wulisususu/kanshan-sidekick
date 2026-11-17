# AI-1 前端实施计划：看山奇旅 游戏化旅程

> **基线**：`feat/qilv-demo` @ `0adf2fed33b8`（已核对，构建干净）
> **分支**：`ai/qilv/frontend`（已创建）
> **方法论**：Superpowers `writing-plans` + `test-driven-development` + `verification-before-completion`
> **需求依据**：`docs/看山奇旅_V1.3_需求草案_游戏化旅程.md`
> **计划日期**：2026-11-18

---

## 0. 基线核对结果（写计划前的实测）

| 项目 | 实测结论 |
| --- | --- |
| 基线提交 | `0adf2fe feat(qilv)：动漫化场景图与配音随仓库提交` = `origin/feat/qilv-demo` 分支头 |
| 构建 | `npm install`（69 包）+ `npm run build` 通过，产物 253.68 kB |
| 现有代码 | `web/src/App.tsx` 单文件 544 行，承载全部状态；`styles.css` 874 行 |
| 现有内容 | `content.json`：2 章（NJ-HS 红山 5 站、NJ-QH 秦淮 6 站）、11 场景、16 来源、7 种资料类型 |
| 现有过场 | `transitions/src/stages.json`：11 stage 取景 + 12 段过场（**本计划只读不改**） |
| **测试框架** | ❌ **不存在**。`web/package.json` 只有 dev/build/preview/tts，无 vitest/jest → 新增 F0 前置阶段 |
| **qilv 后端契约** | ❌ **不存在**。`contracts/openapi.yaml` 与 `backend/src/features/` 均无 qilv，只有 daily-brief/decision/high-vote-game/quick-ask/zhihu-account |
| **杭州素材** | ❌ **不存在**。`web/public/bg/` 仅南京 15 张 |
| **中国地图底图** | ❌ **不存在**。`web/public/` 仅 `bg/`、`audio/` |

### 已拍板的 4 项决策

| # | 问题 | 决策 |
| --- | --- | --- |
| D1 | F5 无后端契约 | **按 V1.3 §5 接口表自定义前端 TS 类型 + Mock 传输层**。契约落地后只替换传输层，不动业务代码 |
| D2 | F3 地图底图合规 | **素材组核准的静态插画地图**；仓库暂无 → 占位底图 + `regions.json` 热区坐标，素材到位即生效 |
| D3 | F4 杭州素材 | **只做数据结构 + 降级路径**，素材到位零代码改动生效 |
| D4 | TDD 无框架 | **新增 vitest + @testing-library/react + jsdom**（与 backend / apps/desktop 现有习惯一致） |

### 文件边界（严格遵守）

- ✅ 可改：`apps/qilv-demo/web/src/**`、`apps/qilv-demo/web/package.json`、`vitest.config.ts`、`tsconfig.json`、`web/public/map/**`（新增占位与配置）
- ✅ 可改（F7 限定）：`apps/desktop/src/` 中奇旅入口相关最小改动
- ❌ 禁改：`backend/**`、`contracts/**`、`apps/qilv-demo/transitions/**`、`web/public/bg/**`（背景文件）
- ❌ 禁做：改写后端接口、生成图片 / 视频、为新页面推倒原有播放器

---

## F0（前置，30 分钟）搭建测试基线

> TDD 的前提。没有这一步，后续「先写红测试」无法执行。

### 任务 F0-1：安装测试依赖

- 文件路径：`apps/qilv-demo/web/package.json`
- 执行：
  ```bash
  cd apps/qilv-demo/web
  npm i -D vitest@^3 @vitest/ui@^3 jsdom@^26 @testing-library/react@^16 @testing-library/dom@^10 @testing-library/user-event@^14 @testing-library/jest-dom@^6
  ```
- 在 `scripts` 中加入：
  ```json
  "test": "vitest run",
  "test:watch": "vitest",
  "typecheck": "tsc -p ."
  ```
- 验证：`npx vitest --version` 输出版本号

### 任务 F0-2：配置 vitest

- 文件路径：`apps/qilv-demo/web/vitest.config.ts`（新建）
- 完整内容：
  ```ts
  import {defineConfig} from 'vitest/config';
  import react from '@vitejs/plugin-react';

  export default defineConfig({
    plugins: [react()],
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
    },
  });
  ```
- 文件路径：`apps/qilv-demo/web/src/test/setup.ts`（新建）
  ```ts
  import '@testing-library/jest-dom/vitest';

  // jsdom 不实现 matchMedia，动画降级分支需要它
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }

  // jsdom 不实现 HTMLMediaElement.play / pause
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: () => Promise.resolve(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    value: () => {},
  });
  ```
- 文件路径：`apps/qilv-demo/web/tsconfig.json`
- 把 `"types": ["vite/client"]` 改为 `"types": ["vite/client", "vitest/globals"]`，并把 `include` 改为 `["src", "vite.config.ts", "vitest.config.ts"]`
- 验证：`npm test` 输出 "No test files found"（而非配置报错）

### 任务 F0-3：RED — 写守卫现有内容结构的基线测试

- 文件路径：`apps/qilv-demo/web/src/content.test.ts`（新建）
- 要做的：断言两章存在、11 个场景、每个 choice 的 `to` 指向真实场景、每个 `sources` id 在 `sources` 表里、每个 `kind` 在 `kinds` 表里。
  ```ts
  import {describe, expect, it} from 'vitest';
  import contentJson from './content.json';

  const content = contentJson as any;

  describe('content.json 结构不变式', () => {
    it('包含红山与秦淮两章', () => {
      expect(content.chapters.map((c: any) => c.id)).toEqual(['NJ-HS', 'NJ-QH']);
    });

    it('每章 start 指向真实场景', () => {
      for (const ch of content.chapters) {
        expect(content.scenes[ch.start], `章节 ${ch.id} 的 start`).toBeDefined();
      }
    });

    it('每个 choice.to 指向真实场景', () => {
      for (const [id, scene] of Object.entries<any>(content.scenes)) {
        for (const c of scene.choices) {
          expect(content.scenes[c.to], `场景 ${id} -> ${c.to}`).toBeDefined();
        }
      }
    });

    it('每条台词的 sources 与 kind 都能解析', () => {
      for (const [id, scene] of Object.entries<any>(content.scenes)) {
        const lines = [...scene.lines, ...scene.followups.map((f: any) => f.a)];
        for (const line of lines) {
          expect(content.kinds[line.kind], `${id}/${line.id} 的 kind=${line.kind}`).toBeDefined();
          for (const s of line.sources ?? []) {
            expect(content.sources[s], `${id}/${line.id} 的 source=${s}`).toBeDefined();
          }
        }
      }
    });
  });
  ```
- 验证：`npm test` → **4 个测试全绿**（这是刻画现状的守卫测试，绿是预期；它的价值是在 F1 重构和 F4 加杭州数据时防止破坏结构）
- 提交：`test(qilv)：补 web 测试基线（vitest + jsdom + content 结构守卫）`

---

## F1（2–3h）拆分现有舞台状态

> 目标：把 `App.tsx` 544 行里的播放 / 导航状态抽成可独立测试的模块，行为零变化。

### 任务 F1-1：RED — 为状态机写行为测试

- 文件路径：`apps/qilv-demo/web/src/stage/machine.test.ts`（新建）
- 要做的：针对**还不存在**的 `createStageState` / `stageReducer` 写测试，覆盖：
  1. 初始状态 phase=`intro`、chapterId=第一章
  2. `START_CHAPTER` → phase=`stage`、sceneId=章节 start、lineIndex=0、path=[start]
  3. `NEXT_LINE` 在未说完时 lineIndex+1
  4. `GO` → phase=`leaving`、pending=choice
  5. `ARRIVE` → sceneId=choice.to、path 追加、asked 清空、phase=`stage`
  6. 末尾场景（choices 为空）走完后 phase=`ending`
- 验证：`npm test machine` → **红（模块不存在）**

### 任务 F1-2：GREEN — 实现纯状态机

- 文件路径：`apps/qilv-demo/web/src/stage/machine.ts`（新建）
- 要做的：把 `App.tsx` 第 76–89 行的 `useState` 群收敛为一个 `StageState` + `stageReducer`（纯函数，不碰 DOM / audio）：
  ```ts
  export type Phase = 'intro' | 'stage' | 'leaving' | 'transition' | 'ending';
  export type StageState = {
    phase: Phase;
    chapterId: string;
    sceneId: string;
    lineIndex: number;
    path: string[];
    asked: string[];
    pending: Choice | null;
    videoFailed: boolean;
  };
  export type StageAction =
    | {type: 'START_CHAPTER'; chapterId: string; start: string}
    | {type: 'NEXT_LINE'}
    | {type: 'GO'; choice: Choice}
    | {type: 'TRANSITION'}
    | {type: 'VIDEO_FAILED'}
    | {type: 'ARRIVE'; to: string}
    | {type: 'ASK'; q: string}
    | {type: 'ENDING'}
    | {type: 'BACK_TO_INTRO'};
  export function stageReducer(s: StageState, a: StageAction): StageState { /* ... */ }
  ```
- 验证：`npm test machine` → **绿**

### 任务 F1-3：GREEN — 抽出配音播放 hook

- 文件路径：`apps/qilv-demo/web/src/stage/useNarration.ts`（新建）
- 要做的：把 `App.tsx` 第 100–153 行的 `stopAudio` / `speak` / `revealed` 搬进来，导出 `{talk, shown, speak, stop, setMuted}`。`revealed()` 原样搬运（第 61–73 行），不改算法。
- 文件路径：`apps/qilv-demo/web/src/stage/reveal.test.ts`（新建）
  - 断言：无时间轴时返回全文；ms=0 返回空串；ms≥总时长返回全文
- 验证：`npm test` 全绿

### 任务 F1-4：REFACTOR — App.tsx 改用新模块

- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 要做的：删除已搬走的 state 与函数，改为 `const [state, dispatch] = useReducer(stageReducer, ...)` + `useNarration()`。**JSX 渲染部分（第 268–543 行）保持不动**，只替换状态来源。
- 验证（三重）：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 启动 dev 后 `node _e2e/walk.mjs` 与 `node _e2e/walk-qh.mjs` 均跑完并截图无报错
- 提交：`refactor(qilv)：舞台播放与导航状态抽成独立模块，行为不变`

---

## F2（2h）解决现有体验问题

### 任务 F2-1：RED — 点击推进的命中规则测试

- 文件路径：`apps/qilv-demo/web/src/stage/advance.test.ts`（新建）
- 要做的：针对还不存在的 `shouldAdvanceOnClick(target: HTMLElement): boolean` 写测试：
  - 点 `.stage` 本身 / `.bg` / `.ambient` / `.place-tag` → `true`
  - 点 `button` / `a` / `input` / `textarea` / `.drawer` 内任意元素 / `.choices` 内任意元素 → `false`
  - 点 `.bubble-text`（气泡正文，非按钮）→ `true`
- 验证：`npm test advance` → **红**

### 任务 F2-2：GREEN — 实现命中规则

- 文件路径：`apps/qilv-demo/web/src/stage/advance.ts`（新建）
  ```ts
  const BLOCKING_SELECTOR = 'button, a, input, textarea, select, [role="button"], .drawer, .choices, .skip';
  export function shouldAdvanceOnClick(target: Element | null): boolean {
    if (!target) return false;
    return !target.closest(BLOCKING_SELECTOR);
  }
  ```
- 验证：`npm test advance` → **绿**

### 任务 F2-3：接到舞台上，并防重复推进

- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 要做的：在 `.stage` 容器加 `onPointerDown={(e) => shouldAdvanceOnClick(e.target as Element) && next()}`。
  用 `onPointerDown` 而非 `onClick`，避免与键盘 / 自动播放叠加触发；在 `next()` 内部加「同一句只响应一次」的守卫（当前句 id + state 判重），防止连续快点跳两句。
- 文件路径：`apps/qilv-demo/web/src/stage/machine.test.ts`
- 补测试：连续两次 `NEXT_LINE` 在 speaking 状态下只产生一次状态跃迁
- 验证：`npm test` 全绿

### 任务 F2-4：去掉说话抖动 + 角色落地配置

- 文件路径：`apps/qilv-demo/web/src/styles.css`
- 删除第 224–226 行：
  ```css
  .pet.talking img { animation: talk-bob 0.9s ease-in-out infinite; }
  ```
  同时删除第 246–254 行的 `@keyframes talk-bob`，以及第 814–820 行 `prefers-reduced-motion` 块里的 `.pet.talking img,` 一行。
- 在 `.pet` 规则中把硬编码的 `bottom: -1.2cqw` / `right: 1.5cqw` / `left: 1.5cqw` 改为 CSS 变量驱动：
  ```css
  .pet { bottom: var(--pet-bottom, -1.2cqw); width: var(--pet-width, 21cqw); }
  .pet.side-right { right: var(--pet-inset, 1.5cqw); }
  .pet.side-left { left: var(--pet-inset, 1.5cqw); }
  .pet::after { /* 脚下阴影 */
    content: ''; position: absolute; left: 50%; bottom: var(--pet-shadow-bottom, 6%);
    width: var(--pet-shadow-width, 46%); height: var(--pet-shadow-height, 7%);
    translate: -50% 0; border-radius: 50%;
    background: radial-gradient(ellipse at center, rgba(0,0,0,0.42), rgba(0,0,0,0) 70%);
    opacity: var(--pet-shadow-opacity, 0.85); pointer-events: none;
  }
  ```
- 文件路径：`apps/qilv-demo/web/src/content.json`
- 要做的：给每个场景可选加 `petPlacement`，例如 `"petPlacement": {"bottom": "2%", "inset": "6%", "width": "19cqw", "shadowOpacity": "0.6"}`。**先只给 `qh-boat`（画舫，角色应站在船板上）和 `qh-bank` 两个场景加**，其余场景不写字段走默认值（YAGNI）。
- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 在 `.pet` 的 `style` 上把 `petPlacement` 映射为上述 CSS 变量。
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收清单（逐项目视）：自动播放开 / 关、空格、→、静音、连点 10 次空白处 → 均不重复推进、不跳句
  4. `node _e2e/walk.mjs` + `walk-qh.mjs` 通过
- 提交：`fix(qilv)：点画面推进台词、去掉说话抖动、角色按场景落地`

---

## F3（3–4h）中国地图与城市页

> **合规前提**：公开展示的中国地图禁止自制 / 魔改 GeoJSON。本阶段**不生成任何底图**，只实现容器与热区，底图由素材组交付（须含完整国界、台湾、南海诸岛与审图号）。

### 任务 F3-1：定义地图区域配置

- 文件路径：`apps/qilv-demo/web/src/map/regions.json`（新建）
- 要做的：纯百分比坐标的热区配置（相对底图宽高，与具体底图解耦）：
  ```json
  {
    "_note": "热区坐标为相对底图的百分比。底图须由素材组交付并含审图号，本文件不含任何边界线数据。",
    "baseMap": {"src": "/map/china-base.jpg", "reviewNumber": "待素材组填写", "credit": "待素材组填写"},
    "cities": [
      {"id": "nanjing", "name": "南京", "province": "江苏", "x": 68.5, "y": 45.2, "open": true,
       "chapters": ["NJ-HS", "NJ-QH"],
       "tags": [{"label": "红山看动物", "chapter": "NJ-HS"}, {"label": "夜游秦淮", "chapter": "NJ-QH"}]},
      {"id": "hangzhou", "name": "杭州", "province": "浙江", "x": 70.1, "y": 49.8, "open": true,
       "chapters": ["HZ-XH"],
       "tags": [{"label": "西湖十景", "chapter": "HZ-XH"}]},
      {"id": "shanghai", "name": "上海", "province": "上海", "x": 72.8, "y": 47.5, "open": false,
       "chapters": [], "tags": []}
    ]
  }
  ```
- 验证：下一任务的测试会消费它

### 任务 F3-2：RED — 地图与导航测试

- 文件路径：`apps/qilv-demo/web/src/map/ChinaMap.test.tsx`（新建）
- 测试（针对还不存在的组件）：
  1. 渲染后出现「南京」「杭州」「上海」三个城市热区
  2. `open: false` 的上海热区带 `aria-disabled="true"`，点击**不**触发 `onEnterCity`
  3. 点南京触发 `onEnterCity('nanjing')`
  4. 底图文件不存在时（`img` 触发 `onError`）渲染占位文案「底图待素材组交付」，且热区仍可点击
  5. 悬停南京出现「红山看动物」「夜游秦淮」标签
- 验证：`npm test ChinaMap` → **红**

### 任务 F3-3：GREEN — 实现 ChinaMap 与 CityPage

- 文件路径：`apps/qilv-demo/web/src/map/ChinaMap.tsx`（新建）
  - 底图 `<img src={baseMap.src} onError={...}>`，失败时显示占位层但不隐藏热区
  - 热区按 `x%/y%` 绝对定位；开放城市悬停抬起 + 发光 + 标签卡弹出；未开放城市灰显 + 悬停提示「刘看山还没去过，先听听文字版？」
  - 底图加载成功时在角落渲染审图号与来源（合规要求）
- 文件路径：`apps/qilv-demo/web/src/map/CityPage.tsx`（新建）
  - 城市的章节卡片列表（封面复用 `content.json` 的 `scenes[ch.start].image`、标题、kicker、标签）
  - 顶部「‹ 返回地图」、「回主页」
- 验证：`npm test ChinaMap` → **绿**

### 任务 F3-4：接入路由（启动入口 → 地图 → 城市 → 舞台）

- 文件路径：`apps/qilv-demo/web/src/stage/machine.ts`
- 扩展 `Phase`：`'launch' | 'map' | 'city' | 'intro' | 'stage' | ...`，新增 action `OPEN_MAP` / `ENTER_CITY` / `BACK`
- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 顶层按 phase 分发渲染；`phase='launch'` 时渲染启动卡（3–5 秒刘看山整装待发，可点击跳过，用现有 `greet.gif`，不新增素材）
- 文件路径：`apps/qilv-demo/web/src/stage/machine.test.ts`
- 补测试：`BACK` 从 city 回 map、从 map 回 launch；在 stage 中 `BACK` 回 city
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：刷新页面回到启动页不白屏；浏览器后退键不把应用退出到空白；点上海无反应并给提示；窗口缩到 900px 宽时地图与卡片不溢出
- 提交：`feat(qilv)：启动入口、中国地图与城市页（底图待素材组交付）`

---

## F4（3h）杭州精品章节

> 素材不在仓库，本阶段交付**数据结构 + 降级路径**，素材到位后零代码改动生效。

### 任务 F4-1：RED — 杭州章节结构测试

- 文件路径：`apps/qilv-demo/web/src/content.test.ts`（扩展）
- 补测试：
  1. `chapters` 包含 `HZ-XH`，`city === '杭州'`
  2. 杭州场景数 ≥ 4
  3. 杭州每个 `choice.to` 指向真实场景，最终可达明信片（遍历无死路）
  4. 杭州每条台词的 `kind` 与 `sources` 均可解析
- 验证：`npm test content` → **红**

### 任务 F4-2：GREEN — 写入杭州西湖章节数据

- 文件路径：`apps/qilv-demo/web/src/content.json`
- 新增 `HZ-XH` 章节 + 4 个场景（断桥 → 苏堤 → 三潭印月 → 雷峰塔，含一处 A/B 分支），沿用现有字段结构。
  **内容纪律（继承现有 demo 口径）**：每条事实性台词必须带 `sources`，取自可核对的官方 / 媒体公开资料；查不到的直接用 `kind: "unknown"` 说「还没核实」；不编造知乎用户、引文或赞同数。
- 图片字段按命名约定预留：`hz-broken-bridge.jpg` / `hz-su-causeway.jpg` / `hz-three-ponds.jpg` / `hz-leifeng.jpg`
- 过场 id 预留：`T-HZ-bridge-causeway` 等（**只在 content.json 里登记，不改 transitions/**）
- 验证：`npm test content` → **绿**

### 任务 F4-3：RED+GREEN — 素材缺失降级

- 文件路径：`apps/qilv-demo/web/src/stage/fallback.test.tsx`（新建）
- 测试：背景 `img` 触发 `onError` 时 → 渲染占位层（含场景名与「示意图待素材交付」），**不白屏**；过场视频 `onError` 时 → 走已有 `videoFailed` 淡入路径直达目标场景
- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 给 `.bg` 的 `img` 加 `onError` → 置 `bgFailed` → 渲染占位层。过场降级逻辑已存在（第 318–323 行），只补测试覆盖。
- 文件路径：`apps/qilv-demo/web/src/stage/stages.ts`（新建，只读）
  ```ts
  // 只读消费动画组维护的取景配置，不修改 transitions/
  import stagesJson from '../../../transitions/src/stages.json';
  export const stageFraming = (stagesJson as any).stages as Record<string, {image: string; objectPosition: string}>;
  ```
  （若 tsconfig 的 rootDir 限制导致跨目录导入失败，则改为在 `vite.config.ts` 加 `resolve.alias` 指向该文件，仍为只读）
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：从地图进杭州 → 走完 4 站 → 出明信片；全程背景为占位图但无白屏、无卡死、过场正常降级
- 提交：`feat(qilv)：杭州西湖章节数据与素材缺失降级`

---

## F5（3–4h）后端 API 客户端

> 按 **D1**：依据 V1.3 §5 接口表自定义前端类型，传输层可切换，默认 Mock。契约落地后只替换传输层。

### 任务 F5-1：定义前端侧契约类型

- 文件路径：`apps/qilv-demo/web/src/api/types.ts`（新建）
- 要做的：按 V1.3 §5 五个接口定义入参 / 出参类型，并补任务 + SSE 模型（沿用仓库既有「任务 + SSE + 快照」范式）：
  ```ts
  // 依据：docs/看山奇旅_V1.3_需求草案_游戏化旅程.md §5
  // 注意：后端 qilv 契约尚未落地，本文件是前端侧预定义；契约发布后以 contracts/openapi.yaml 为准。
  export type NarrateLineType = 'fact' | 'experience' | 'interlude';
  export type QilvSource = {id: string; title: string; author: string | null; url: string; publishedAt: string | null; quote: string};
  export type NarrateLine = {id: string; text: string; type: NarrateLineType; sources: string[]};
  export type TaskStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';
  export type QilvEvent =
    | {type: 'narrate.line'; data: NarrateLine}
    | {type: 'narrate.source'; data: QilvSource}
    | {type: 'journey.event'; data: JourneyEvent}
    | {type: 'task.progress'; data: {percent: number}}
    | {type: 'task.done'; data: {status: TaskStatus}}
    | {type: 'task.error'; data: {code: string; retryable: boolean}};
  ```
- 验证：`npm run typecheck` 通过

### 任务 F5-2：RED — 六个验收场景的测试

- 文件路径：`apps/qilv-demo/web/src/api/QilvApiClient.test.ts`（新建）
- 针对还不存在的 `QilvApiClient` 写六组测试（任务单要求逐项覆盖）：
  1. **成功**：创建任务 → 订阅 SSE → 收到 `narrate.line` ×N + `task.done` → `onLines` 拿到全部台词，来源卡正确映射
  2. **空结果**：`task.done` 但零 line → 回调收到空数组且**不报错**（如实成功）
  3. **401**：创建任务返回 401 → 抛可识别错误 `code='UNAUTHORIZED'`，不重试
  4. **额度不足**：返回 `QUOTA_EXHAUSTED` → 暴露 `retryable=false`，调用方可切离线降级
  5. **断网重连**：SSE 中途 error → 按 `Last-Event-ID` 重连一次并续收后续事件（不重复已收事件）
  6. **游标过期**：重连返回 409 `EVENT_CURSOR_EXPIRED` → 自动改为拉快照 `GET /tasks/{id}`，补齐结果
- 验证：`npm test QilvApiClient` → **红**

### 任务 F5-3：GREEN — 实现客户端与 Mock 传输层

- 文件路径：`apps/qilv-demo/web/src/api/transport.ts`（新建）：`QilvTransport` 接口（`post` / `get` / `openStream`）
- 文件路径：`apps/qilv-demo/web/src/api/mockTransport.ts`（新建）：可编程 Mock，支持注入上述六种剧本
- 文件路径：`apps/qilv-demo/web/src/api/QilvApiClient.ts`（新建）：`createTask` / `subscribe` / `snapshot` / `cancel`；重连与游标过期策略内聚在此
- 文件路径：`apps/qilv-demo/web/src/api/httpTransport.ts`（新建）：真实 `fetch` + `EventSource` 实现（契约落地后即可用，默认不启用）
- 验证：`npm test QilvApiClient` → **六组全绿**

### 任务 F5-4：离线降级与显式标识

- 文件路径：`apps/qilv-demo/web/src/api/offlineFallback.ts`（新建）
- 要做的：把现有 `content.json` + `audio.json` 包装成与 API 同形的数据源；启用时在界面显式标注「离线演示脚本（人工核对来源）」。
- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 要做的：数据源优先级 = API 可用 → API；401 / 额度不足 / 断网 → 离线脚本 + 显式标识。**原静态脚本与配音路径完全保留**。
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. `node _e2e/walk.mjs`、`walk-qh.mjs` 在离线降级下仍跑完（证明没破坏原路径）
- 提交：`feat(qilv)：QilvApiClient（任务 + SSE + 快照恢复 + 取消）与离线降级`

---

## F6（3–4h）奇旅交互页面

### 任务 F6-1：RED — 旅程状态机测试

- 文件路径：`apps/qilv-demo/web/src/journey/machine.test.ts`（新建）
- 测试：
  1. 选起点南京 + 终点杭州 + 交通方式自由文本「骑行」→ 状态 `planning`
  2. 收到 plan（距离 / 天数 / 途经省市 / 路线点）→ `onRoad`，路线点数 > 0
  3. 事件推进：收到 event → 用户选项回应 / 文字回应 → 事件入 `completed`，继续下一事件
  4. **返回不丢已完成事件**：`BACK` 再 `RESUME` 后 `completed` 数组不变
  5. **重复点击不重复创建任务**：`PLAN` 在 `planning` 中再次触发 → 忽略（幂等守卫）
  6. 「快进到达」→ 跳过剩余事件直接 `arrived`
- 验证：`npm test journey` → **红**

### 任务 F6-2：GREEN — 实现旅程状态机与页面

- 文件路径：`apps/qilv-demo/web/src/journey/machine.ts`（新建）：纯 reducer，含幂等守卫
- 文件路径：`apps/qilv-demo/web/src/journey/JourneyPage.tsx`（新建）：
  - 起终点选择（复用 `regions.json` 的开放城市）
  - 交通方式自由输入框（文字；语音按 V1.3 §7 问题 4 暂不进比赛版）
  - 路线展示（在 F3 的地图容器上叠加路线折线 + 刘看山小人沿线移动）
  - 事件卡：讲述 + 来源 + 2–3 选项 **或** 自由文字回应
  - 「快进到达」按钮
  - 等待期放「在路上」动画（复用现有 `wander.gif`，不新增素材）
- 验证：`npm test journey` → **绿**

### 任务 F6-3：接 API 与顺路景点

- 文件路径：`apps/qilv-demo/web/src/journey/JourneyPage.tsx`
- 要做的：`QilvApiClient` 驱动 plan / event / reply；路线经过开放城市时插入「要不要顺路去看看？」→ 可进入该城市章节舞台后返回旅程（返回时 `completed` 不丢）
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：南京 → 杭州完整旅程跑通（Mock 数据）；中途返回地图再回来，已完成事件保留；连点「出发」只创建一个任务
- 提交：`feat(qilv)：旅程模式（起终点、交通方式自由输入、路上事件与快进）`

---

## F7（2h）桌面入口与最终回归

> **安全纪律**：复用现有 Electron 窗口安全限制，不在 renderer 存密钥，不放宽导航白名单。

### 任务 F7-1：安全审查（先读后写）

- 要做的：阅读 `apps/desktop/src/main/windows.ts` 的窗口创建选项与导航白名单、`index.ts` 的桌宠菜单构建，确认：
  - `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true` 必须继承
  - 导航白名单当前只允许知乎 https；奇旅页面走**本地打包资源**，不加任意外部网址
  - 会话 token / 体验码只留在主进程
- 产出：在本计划末尾「安全审查记录」补结论（不新建文档）

### 任务 F7-2：RED — 入口与安全不变式测试

- 文件路径：`apps/desktop/src/main/__tests__/qilv-entry.test.ts`（新建）
- 测试：
  1. 菜单项列表包含「看山奇旅」
  2. 奇旅窗口的 `webPreferences` 满足 `contextIsolation && !nodeIntegration && sandbox`
  3. 导航白名单未被放宽（尝试导航到非白名单域被拒）
  4. renderer 侧暴露的 bridge 方法不含任何密钥 / token 字段
- 验证：`cd apps/desktop && npm test qilv-entry` → **红**

### 任务 F7-3：GREEN — 加入菜单入口

- 文件路径：`apps/desktop/src/main/index.ts`、`windows.ts`
- 要做的：菜单加「看山奇旅」项 → 打开奇旅窗口（复用现有窗口工厂与安全选项），支持关闭退出
- 验证：`npm test qilv-entry` → **绿**

### 任务 F7-4：最终回归（verification-before-completion）

- 验证清单（逐项留证据）：
  1. `cd apps/qilv-demo/web && npm test && npm run build` 全绿
  2. `cd apps/desktop && npm test && npm run typecheck` 全绿
  3. `node _e2e/walk.mjs` + `node _e2e/walk-qh.mjs` 两章原流程完成
  4. 桌宠原有功能无回归：看山报 / 随手问 / 帮我拿主意 / 游乐场 / 看山记得 / 设置 逐项打开正常
  5. 奇旅从菜单打开 → 启动页 → 地图 → 南京 / 杭州 → 舞台 → 旅程 → 退出，全程无白屏无死锁
  6. `npm run check:bundle`（桌面端）确认产物不含密钥与未授权素材
- 提交 PR，等待合并

---

## 风险与阻塞登记

| # | 风险 | 影响阶段 | 处置 |
| --- | --- | --- | --- |
| R1 | qilv 后端契约未落地 | F5、F6 | 已按 D1 用前端侧类型 + Mock 隔离；契约发布后只替换 `httpTransport.ts` |
| R2 | 中国地图底图未交付（合规必须素材组核准、含审图号） | F3 | 已按 D2 做占位 + 热区配置；**底图到位前不得对外演示地图页** |
| R3 | 杭州背景图与过场视频未交付 | F4 | 已按 D3 做降级路径；演示时需说明「示意图」 |
| R4 | 跨目录只读导入 `transitions/src/stages.json` 可能受 tsconfig 限制 | F4 | 备选方案已写明（vite alias），仍为只读 |
| R5 | 比赛演示稳定性（V1.3 §4.4） | F5、F6 | 固定演示路线 + Mock 优先；现场检索作为加分项 |

## 安全审查记录

（F7-1 完成后填写）
