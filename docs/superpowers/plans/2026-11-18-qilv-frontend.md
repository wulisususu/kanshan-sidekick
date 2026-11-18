# AI-1 前端实施计划：看山奇旅 游戏化旅程

> **基线**：`feat/qilv-demo` @ `0adf2fed33b8`（已核对，构建干净）
> **分支**：`ai/qilv/frontend`（已创建）
> **方法论**：Superpowers `writing-plans` + `test-driven-development` + `verification-before-completion`
> **需求依据**：`docs/看山奇旅_V1.3_需求草案_游戏化旅程.md`
> **计划日期**：2026-11-18
> **修订 R1（2026-11-18）**：产品方案确认——**原「动漫化中国地图选城」整体替换为「动漫旅行沙盘 + 冒险路线」**。
> 本次修订：删除行政区交互地图 / 省份 SVG / 地图 SDK 相关任务；F3 重写为沙盘，新增 F3B 冒险路线，F6 收敛为沙盘上的旅途事件；
> 保留 F0 测试基线、F1 状态拆分、F2 体验修复、F4 杭州章节、F5 API 客户端、F7 桌面入口。

---

## 0. 基线核对结果（写计划前的实测）

| 项目 | 实测结论 |
| --- | --- |
| 基线提交 | `0adf2fe feat(qilv)：动漫化场景图与配音随仓库提交` = `origin/feat/qilv-demo` 分支头 |
| 计划提交 | `1da8f96`（本文件 R0 版）在本地分支 `ai/qilv/frontend`，工作区干净，未推送 |
| 构建 | `npm install`（69 包）+ `npm run build` 通过，产物 253.68 kB |
| 现有代码 | `web/src/App.tsx` 单文件 544 行，承载全部状态；`styles.css` 874 行 |
| 现有内容 | `content.json`：2 章（NJ-HS 红山 5 站、NJ-QH 秦淮 6 站）、11 场景、16 来源、7 种资料类型 |
| 现有过场 | `transitions/src/stages.json`：11 stage 取景 + 12 段过场（**本计划只读不改**） |
| **测试框架** | ❌ **不存在**。`web/package.json` 只有 dev/build/preview/tts，无 vitest/jest → 新增 F0 前置阶段 |
| **qilv 后端契约** | ❌ **不存在**。`contracts/openapi.yaml` 与 `backend/src/features/` 均无 qilv，只有 daily-brief/decision/high-vote-game/quick-ask/zhihu-account |
| **杭州素材** | ❌ **不存在**。`web/public/bg/` 仅南京 15 张 |
| **沙盘素材** | ❌ **不存在**。`web/public/` 仅 `bg/`、`audio/` → 由图片 AI 按 §0.4 契约交付 |
| **刘看山 GIF** | ❌ **不在仓库**（`web/public/pet/` 缺失，知乎 IP 不公开分发）→ 本机从 `刘看山素材/` 整理 |
| **过场视频** | ❌ **不在仓库**（`web/public/transitions/*.mp4` 约 90MB，需 Remotion 重渲） |

> ⚠️ 后两项意味着**降级路径是当前唯一可跑通的路径**，因此「素材缺失降级」在本计划中不是兜底任务，而是 P0 主路径（见 F4-3、F3-5）。

### 已拍板的决策

| # | 问题 | 决策 |
| --- | --- | --- |
| D1 | F5 无后端契约 | **按 V1.3 §5 接口表自定义前端 TS 类型 + Mock 传输层**。契约落地后只替换传输层，不动业务代码 |
| D2 | ~~地图底图合规~~ | **R1 作废**。改为动漫旅行沙盘，见 D5 |
| D3 | F4 杭州素材 | **只做数据结构 + 降级路径**，素材到位零代码改动生效 |
| D4 | TDD 无框架 | **新增 vitest + @testing-library/react + jsdom**（与 backend / apps/desktop 现有习惯一致） |
| **D5** | **沙盘 vs 行政区地图** | **R1 新增**：采用**艺术化旅行画卷**，城市按真实地理**大致方位**布局、不要求精确比例；**不绘制国界 / 省界，不标注行政区划，不冒充精确中国地图**；因此不受地图服务商合规约束，也不需要审图号。禁止引入 Three.js / Cesium / 地图 SDK |
| **D6** | **路线真实性** | **R1 新增**：路线为**示意性路径**，不展示真实里程 / 耗时 / 导航。若后端未提供估算，界面只显示「示意路线」，不编造数字 |

### 文件边界（严格遵守）

- ✅ 可改：`apps/qilv-demo/web/src/**`、`apps/qilv-demo/web/package.json`、`vitest.config.ts`、`tsconfig.json`
- ✅ 可新建：`apps/qilv-demo/web/public/sandbox/**`（仅占位素材与 README 契约说明；正式图由图片 AI 覆盖同名文件）
- ✅ 可改（F7 限定）：`apps/desktop/src/` 中奇旅入口相关最小改动
- ❌ 禁改：`backend/**`、`contracts/**`、`apps/qilv-demo/transitions/**`、`web/public/bg/**`（正式图片源文件）、`web/public/audio/**`
- ❌ 禁做：改写后端接口、生成 / 修改正式图片与视频、为新页面推倒原有播放器、引入重量级 3D / 地图依赖

### 0.4 跨 AI 协作契约（前端定义，他方交付）

> 原则：**同名文件覆盖，不跨角色改对方文件**。前端只产出占位文件与本契约；正式素材由对应 AI 覆盖同名路径，前端零代码改动生效。

#### 给图片 AI 的素材契约

| 文件路径 | 规格 | 用途 | 缺失时前端行为 |
| --- | --- | --- | --- |
| `web/public/sandbox/world.jpg` | 16:9，≥2560×1440，JPG | 沙盘底图（远景山水画卷，温暖动漫风） | 渲染 CSS 渐变占位画卷，热点仍可用 |
| `web/public/sandbox/world-far.png` | 同上，带透明通道 | 远景层（视差，可选 P1） | 跳过该层，不报错 |
| `web/public/sandbox/world-near.png` | 同上，带透明通道 | 近景层（视差，可选 P1） | 跳过该层，不报错 |
| `web/public/sandbox/city-nanjing.png` | 正方形 ≥512×512，透明底 | 南京地标（秦淮灯火、画舫、牌坊元素） | 渲染 CSS 绘制的占位灯笼徽记 |
| `web/public/sandbox/city-hangzhou.png` | 同上 | 杭州地标（西湖、断桥、三潭元素） | 渲染 CSS 绘制的占位水波徽记 |
| `web/public/sandbox/city-shanghai.png` | 同上 | 上海地标（P1，未开放态灰显） | 同上 |

**硬约束**：底图与地标**不得包含国界线、省界线、行政区划名称、经纬网格**；不烧录文字标签、UI 与刘看山（角色与城市名由前端叠加层渲染）。

#### 给动画 AI 的素材契约

| 文件路径 | 规格 | 用途 | 缺失时前端行为 |
| --- | --- | --- | --- |
| `web/public/pet/walk.gif` | 透明底，侧向行走循环 | 刘看山沿路线行进（P1 精细动画） | 回退到现有 `wander.gif`；再缺失则用**可见的中性占位角色**（见下方 D7） |
| `web/public/pet/{idle,greet,wander}.gif` | 现有官方动作 | 舞台与沙盘待机 | 回退到**可见的中性占位角色**（见下方 D7） |
| 过场视频 | 复用 `transitions/` 现有 12 段 | 城市转场 | 已有 `videoFailed` 淡入降级 |

**约定**：动画 AI 不改 `transitions/src/*`（由其自身流程维护），前端只负责播放控制、状态同步与降级。

#### D7：pet 素材缺失时的中性占位纪律（硬约束）

知乎刘看山是受版权保护的 IP 素材，不入库。但**缺素材不等于缺角色**：

- 沙盘、路线、景点舞台三处，在 `pet/*.gif` 全部缺失时**必须渲染可见的中性角色占位**，不得只剩一个脚下阴影或空白。
- 占位由前端用 CSS 绘制（纯色/渐变的简化旅行者剪影 + 行囊），**不得模仿刘看山的造型、配色或五官**。
- 占位必须带 `data-pet-placeholder="true"` 与可见徽标文案（如「临时占位」），在界面上与正式素材明确区分；正式 GIF 到位后自动让位，无需改代码。
- 该降级要有测试覆盖：断言素材缺失时占位元素存在且可见面积 > 0。

#### 给后端 AI 的数据契约 —— 以 `contracts/openapi.yaml` 为准（已落地）

> **R2 更新**：后端 B1–B6 已完成。本节原「建议契约」已作废，下列字段来自
> `ai/qilv/backend` 分支 `contracts/openapi.yaml`，契约基准提交 `9592496`。
> 前端**不得再自造字段名**；以下为实际 schema。

**端点**（全部 `/api/v1/qilv/…`）：

| 方法 | 路径 | 请求 | 响应 |
| --- | --- | --- | --- |
| POST | `/qilv/narrate` | `{sceneId}` | `202` `QilvTaskCreated` |
| POST | `/qilv/journey/plan` | `{origin, destination, waypoints?, transport}` | `200` `QilvJourneyPlanData`（同步） |
| POST | `/qilv/journey/event` | `{journeyId, legIndex, excludeEventIds?}` | `202` `QilvTaskCreated` |
| POST | `/qilv/journey/reply` | `{journeyId, eventId, choiceId?, text?}` | `200` `QilvReplyData` |
| POST | `/qilv/journey/arrive` | `{journeyId}` | `200` `QilvJourneyArriveData` |

```ts
// 均为 {data, meta} 信封；以下只写 data 部分
type QilvTaskCreated = {
  taskId: string;
  status: 'submitting';      // const
  kind: 'qilv';              // const
  createdAt: string;         // date-time
  journeyId: string | null;  // 讲解任务为 null
};

type QilvJourneyPlanData = {
  journeyId: string;
  distanceKm: number | null;   // 无可信估算时为 null → 前端不展示任何里程
  daysApprox: number | null;   // 同上 → 不展示天数
  waypoints: {name: string; lat: number; lng: number}[];
  transport: {raw: string; category: 'ride'|'drive'|'rail'|'bus'|'walk'|'fly'|'other'};
  routeForDisplay: {points: [number, number][]};  // [经度, 纬度]，≥2 点，仅用于画线
  capturedAt: string;
  disclaimer: string;
};

type QilvReplyData = {reply: string; nextLegIndex: number; finished: boolean};
type QilvJourneyArriveData = {arrivedAt: string; answeredCount: number; skippedCount: number};
```

**SSE**：`GET /api/v1/tasks/{taskId}/events`，事件类型 `qilv.line` / `qilv.sources` / `qilv.event`
（与既有 `task.status` / `search.progress` / `task.done` 同流）。

```ts
type QilvLineKind = 'fact' | 'story' | 'link' | 'staged';  // staged = 情境演绎，无来源，必须明示
type QilvNarrativeItem = {text: string; kind: QilvLineKind; sourceIds: string[]};

type QilvLineEvent = {index: number; text: string; kind: QilvLineKind; sourceIds: string[]};
type QilvSourcesEvent = {sources: SourceCard[]};           // 覆盖式推送完整列表
type QilvEventOccurredEvent = {
  eventId: string;
  theme: 'scenery' | 'people' | 'food' | 'condition' | 'incident';
  narrative: QilvNarrativeItem[];                          // 1–3 句，逐句溯源
  options: {optionId: string; label: string}[];            // 2–3 个
  sources: SourceCard[];
};
type SourceCard = {
  title: string; url: string;
  authorName: string | null; voteUpCount: number | null;
  excerpt: string | null; capturedAt: string | null;
};
```

**传输硬约束**：SSE 需要 `Authorization: Bearer` 与断线续传的 `Last-Event-ID` 请求头，
原生 `EventSource` **无法附加任意 header**，因此必须用 `fetch` + `ReadableStream`
手工解析 `text/event-stream`。心跳为注释帧 `: keep-alive`，不是业务事件；
游标过期返回 `409 EVENT_CURSOR_EXPIRED`，前端改查任务快照。

**真实性纪律（与后端 9592496 对齐）**：
- `distanceKm` / `daysApprox` 为 `null` 时，界面**不得渲染任何数字**，只显示「示意路线」。
- `kind: 'staged'` 的句子必须在界面上明示为「情境演绎」，且不展示来源角标。
- 到达后创建事件返回 `409 QILV_JOURNEY_ARRIVED`，前端据此锁定事件入口而非重试。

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

## F3（3–4h）动漫旅行沙盘与城市选择

> **R1 重写**。原「中国行政区交互地图」已废弃（不再做省份 SVG、行政区热区、地图 SDK）。
> 本阶段做**艺术化旅行画卷**：城市按真实地理大致方位布局，用动漫地标场景代替文字按钮。
> **纪律（D5）**：不绘制国界 / 省界，不标注行政区划，不冒充精确中国地图。

### 任务 F3-1（约 1h）定义沙盘配置与素材契约

- 文件路径：`apps/qilv-demo/web/src/sandbox/sandbox.json`（新建）
- 要做的：归一化坐标（0–1，相对底图宽高，与底图分辨率解耦）的城市热点配置：
  ```json
  {
    "_note": "艺术化旅行画卷的城市热点。坐标为归一化 x/y（0-1），按真实地理大致方位布局，不代表精确比例，不含任何行政区划或界线数据。",
    "world": {
      "base": "/sandbox/world.jpg",
      "layers": {"far": "/sandbox/world-far.png", "near": "/sandbox/world-near.png"}
    },
    "cities": [
      {
        "id": "nanjing", "name": "南京", "x": 0.42, "y": 0.46,
        "landmark": "/sandbox/city-nanjing.png", "placeholderMotif": "lantern",
        "status": "open", "tagline": "秦淮灯火与红山的动物们",
        "intro": "六朝烟水气，夜里最好看。",
        "chapters": ["NJ-HS", "NJ-QH"]
      },
      {
        "id": "hangzhou", "name": "杭州", "x": 0.52, "y": 0.58,
        "landmark": "/sandbox/city-hangzhou.png", "placeholderMotif": "ripple",
        "status": "preview", "tagline": "一湖春水，断桥残雪",
        "intro": "西湖边走一走，四季都不一样。",
        "chapters": []
      },
      {
        "id": "shanghai", "name": "上海", "x": 0.60, "y": 0.50,
        "landmark": "/sandbox/city-shanghai.png", "placeholderMotif": "tower",
        "status": "coming-soon", "tagline": "即将开放",
        "intro": "刘看山还在收拾行李。",
        "chapters": []
      }
    ]
  }
  ```

> **R2 城市状态三态**（新增，纠正 F3 阶段的越界风险）：
> - `open`：可悬停、可进入舞台。F3 阶段只有**南京**是 `open`（`NJ-HS` / `NJ-QH` 已存在）。
> - `preview`：**可看不可玩**。展示地标、悬停放大发光、城市名/tagline/简介齐全，
>   但点击与 Enter/Space **不进入舞台**，改为提示「章节制作中」。
>   F3 阶段**杭州**为此态——`HZ-XH` 舞台尚未创建，进入会撞上不存在的场景。
>   **F4 完成杭州章节后，由 F4 将其改回 `open` 并补 `chapters: ["HZ-XH"]`。**
> - `coming-soon`：灰显，连地标细节都不强调。**上海保持此态不变**。
>
> 纪律：`preview` 与 `coming-soon` 的 `ENTER_CITY` 必须被 reducer 拒绝，
> 且必须有测试断言「点杭州不会把 sceneId 切到不存在的场景」。
- 文件路径：`apps/qilv-demo/web/public/sandbox/README.md`（新建）
- 要做的：把 §0.4 的图片 AI 素材契约表写进去（尺寸、透明度、命名、禁止烧录文字 / 界线），供图片 AI 直接按表交付覆盖同名文件。
- 验证：`npm test sandbox` 在下一任务中消费该配置

### 任务 F3-2（约 0.5h）RED — 沙盘交互测试

- 文件路径：`apps/qilv-demo/web/src/sandbox/Sandbox.test.tsx`（新建）
- 测试（针对还不存在的 `Sandbox` 组件）：
  1. 渲染后出现「南京」「杭州」「上海」三个城市热点
  2. 南京、杭州坐标落在**各自配置的归一化位置**上（断言 inline style 的 left/top 百分比），且南京在杭州的**左上方**（验证相对方位合理）
  3. `status: 'coming-soon'` 的上海带 `aria-disabled="true"`、显示「即将开放」，点击**不**触发 `onEnterCity`
  4. 点南京触发 `onEnterCity('nanjing')`
  5. 悬停南京出现城市名、tagline 与简介
  6. **键盘可达**：Tab 聚焦到南京热点后按 Enter / Space 触发 `onEnterCity`；方向键在开放城市间移动焦点
  7. 底图 `onError` 时渲染 CSS 占位画卷，**热点仍可点击**
  8. 地标图 `onError` 时按 `placeholderMotif` 渲染 CSS 占位徽记
  9. **杭州 `preview` 态可看不可玩**：地标、城市名、tagline、简介均渲染且悬停有放大反馈，
     但点击与 Enter **都不触发** `onEnterCity`，改为显示「章节制作中」
  10. **中性角色占位**：`pet/*.gif` 全部缺失（`onError`）时，沙盘仍渲染
     `[data-pet-placeholder="true"]` 的可见占位角色，不得只剩阴影
- 验证：`npm test Sandbox` → **红（组件不存在）**

### 任务 F3-3（约 1.5h）GREEN — 实现 Sandbox 组件

- 文件路径：`apps/qilv-demo/web/src/sandbox/Sandbox.tsx`（新建）
- 要做的：
  - 画卷容器 `container-type: size`，底图 `<img onError>` → 失败置 `baseFailed` 渲染 CSS 渐变占位（暖色远山剪影，纯 CSS，不引素材）
  - 城市热点按 `left: x*100%` / `top: y*100%` 绝对定位，`<button>` 承载（天然键盘可达 + `aria-disabled`）
  - 开放城市：悬停 / 聚焦时 `scale(1.08)` + `filter: drop-shadow` 发光 + 信息卡弹出（城市名、tagline、简介、「可游玩」标识）
  - 未开放城市：灰度 `filter: grayscale(1) opacity(.6)`，角标「即将开放」，`aria-disabled="true"` 且 `onClick` 直接 return
  - 方向键在开放热点间移动焦点（按 x 坐标排序取相邻）
  - 可选视差层 `far` / `near`：加载失败则跳过（不阻断）
- 文件路径：`apps/qilv-demo/web/src/sandbox/sandbox.css`（新建，或并入 styles.css）
- 验证：`npm test Sandbox` → **绿（8 项全通）**

### 任务 F3-4（约 0.5h）镜头推进转场与返回

- 文件路径：`apps/qilv-demo/web/src/stage/machine.ts`
- 扩展 `Phase`：新增 `'launch' | 'sandbox' | 'zooming'`；新增 action `OPEN_SANDBOX` / `ENTER_CITY` / `ZOOM_DONE` / `BACK_TO_SANDBOX`
- 要做的：点城市 → `zooming`（CSS `transform: scale()` 以该城市热点为 `transform-origin` 推进 + 云雾淡出，约 700ms）→ `ZOOM_DONE` → 进入该城市章节选择 / 舞台。
  `prefers-reduced-motion` 时跳过推进直接淡入（复用现有降级惯例）。
- 文件路径：`apps/qilv-demo/web/src/stage/machine.test.ts`
- 补测试：`ENTER_CITY` → phase=`zooming` 且记录 cityId；`ZOOM_DONE` → phase=`intro`；`BACK_TO_SANDBOX` 从 stage / intro 回 `sandbox`；未开放城市的 `ENTER_CITY` 被 reducer 拒绝（状态不变）
- 验证：`npm test machine` → 绿

### 任务 F3-5（约 0.5h）接入 App 与降级主路径

- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 要做的：顶层按 phase 分发：`launch`（启动卡，可跳过）→ `sandbox` → `zooming` → `intro`（该城市章节选择）→ `stage`。
  顶栏加「‹ 返回沙盘」。**原有舞台渲染 JSX 完全不动**。
- 验证（三重）：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：沙盘在**无任何 sandbox 素材**时仍可完整操作（占位画卷 + 占位徽记 + 热点可点可键控）；进南京 → 走原两章 → 返回沙盘 → 进杭州；窗口缩到 900px 宽不溢出
  4. `node _e2e/walk.mjs` + `walk-qh.mjs` 两章原流程不受影响
- 提交：`feat(qilv)：动漫旅行沙盘与城市选择（占位素材可跑通）`

---

## F3B（3–4h）冒险路线

> **R1 新增**。在沙盘上叠加「选起点 → 选终点 → 示意路线 → 刘看山沿线行进」的旅行玩法。
> **纪律（D6）**：路线为示意性路径；无真实服务时不显示里程 / 耗时 / 导航。
> **数据与视觉分离**：路线几何由 `routes.ts` 纯函数算出，视觉层只消费 SVG path 字符串。

### 任务 F3B-1（约 1h）RED+GREEN — 路线几何纯函数

- 文件路径：`apps/qilv-demo/web/src/sandbox/routes.test.ts`（新建）
- 测试（针对还不存在的 `buildRoutePath` / `pointAtProgress`）：
  1. 两城市归一化坐标 → 返回合法 SVG path 字符串（以 `M` 开头，含二次贝塞尔 `Q`，弯曲而非直线）
  2. 路径起点等于起点城市坐标、终点等于终点城市坐标（容差 0.001）
  3. 多段路线（南京→杭州→上海）返回分段数组，段数 = 城市数-1
  4. `pointAtProgress(path, 0)` 返回起点、`(path, 1)` 返回终点、`(path, 0.5)` 在两者之间（用于刘看山沿线移动）
  5. 起点终点相同时返回 `null`（不画退化路径）
- 文件路径：`apps/qilv-demo/web/src/sandbox/routes.ts`（新建）
- 要做的：纯函数，无 DOM 依赖：
  ```ts
  export type Pt = {x: number; y: number};
  // 二次贝塞尔：控制点取中点并沿法线偏移，形成自然弯道
  export function buildRoutePath(from: Pt, to: Pt, curvature = 0.18): string | null;
  export function buildRouteSegments(cities: Pt[]): string[];
  export function pointAtProgress(from: Pt, to: Pt, t: number, curvature?: number): Pt;
  ```
- 验证：`npm test routes` → 先红后绿（5 项）

### 任务 F3B-2（约 0.5h）RED — 路线交互与起终点选择测试

- 文件路径：`apps/qilv-demo/web/src/sandbox/RouteLayer.test.tsx`（新建）
- 测试：
  1. 选中起点后该城市热点带 `data-role="origin"`
  2. 再选终点后渲染 `<svg>` 内 `<path data-testid="route-path">`，`d` 属性非空
  3. 终点未选时**不**渲染路线
  4. 点「清除路线」后路线消失、起终点标记清空
  5. 未开放城市不能作为起点或终点
  6. `estimate: null` 时**不显示**任何里程 / 天数文案，只显示「示意路线」标识（D6 守卫）
  7. `estimate` 有值时显示数字并同时显示 `disclaimer`
- 验证：`npm test RouteLayer` → **红**

### 任务 F3B-3（约 1h）GREEN — 实现 RouteLayer

- 文件路径：`apps/qilv-demo/web/src/sandbox/RouteLayer.tsx`（新建）
- 要做的：
  - `<svg viewBox="0 0 100 100" preserveAspectRatio="none">` 覆盖画卷，消费 `routes.ts` 的 path
  - 路线样式：发光轨迹（`stroke-dasharray` 虚线 + `filter: drop-shadow` 暖光）+ 流动动画（`stroke-dashoffset` 位移）
  - 起终点徽记（旗帜 / 终点标记，纯 CSS/SVG 绘制，不依赖素材）
  - 「示意路线」水印标识常驻；`estimate` 为 null 时**不渲染任何数字**
  - `prefers-reduced-motion` 时关闭流动动画，保留静态路线
- 文件路径：`apps/qilv-demo/web/src/sandbox/Sandbox.tsx`
- 要做的：热点点击改为可配置行为——「进入城市」或「设为起点 / 终点」（由上层 `mode` 决定），避免与 F3 的进城冲突
- 验证：`npm test RouteLayer` → **绿（7 项）**

### 任务 F3B-4（约 1h）刘看山沿线行进与降级

- 文件路径：`apps/qilv-demo/web/src/sandbox/Traveler.tsx`（新建）
- 要做的：
  - 按 `pointAtProgress` 把角色定位到路线上，`progress` 由上层状态驱动（0→1）
  - 动作素材优先级：`walk.gif` → `wander.gif` → **CSS 平移的静态占位图**（三级降级，对应素材现状）
  - `prefers-reduced-motion` 时不做逐帧移动，直接跳到目标点
- 文件路径：`apps/qilv-demo/web/src/sandbox/Traveler.test.tsx`（新建）
- 测试：`progress=0/0.5/1` 时定位正确；`walk.gif` 加载失败回退 `wander.gif`；两者都失败时仍渲染占位且位置正确（不消失）
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：选南京为起点、杭州为终点 → 出现弯曲发光路线 → 刘看山沿线移动 → 到达后可进入杭州舞台；全程**无 sandbox 与 pet 素材**时仍可完成
- 提交：`feat(qilv)：冒险路线（SVG 示意路径、起终点选择、刘看山沿线行进）`

---

## F4（3h）杭州精品章节

> 素材不在仓库，本阶段交付**数据结构 + 降级路径**，素材到位后零代码改动生效。
>
> **R2 新增职责**：F3 把杭州设为 `preview`（可看不可玩）。本阶段创建 `HZ-XH` 章节后，
> **必须由本阶段**把 `sandbox.json` 中杭州的 `status` 改回 `"open"` 并补 `chapters: ["HZ-XH"]`，
> 同时把 F3 中「点杭州不进舞台」的测试改为「点杭州进入 HZ-XH」。
> 上海保持 `coming-soon` 不变。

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
  3. 手动验收：从沙盘进杭州 → 走完 4 站 → 出明信片；全程背景为占位图但无白屏、无卡死、过场正常降级
- 提交：`feat(qilv)：杭州西湖章节数据与素材缺失降级`

---

## F5（3–4h）后端 API 客户端

> **R2 重写**。后端 B1–B6 已完成，契约以 `ai/qilv/backend` 分支 `contracts/openapi.yaml`
> （基准 `9592496`）为准。**不再自定义前端侧临时字段**；类型按真实 schema 落。
> 传输层仍可切换（Mock / HTTP），但字段名与事件名必须与契约一致。

### 任务 F5-1：按真实契约定义类型

- 文件路径：`apps/qilv-demo/web/src/api/types.ts`（新建）
- 要做的：照抄 `contracts/openapi.yaml` 的 Qilv* schema，不改名、不增删字段：
  ```ts
  // 依据：ai/qilv/backend@9592496 contracts/openapi.yaml
  export type QilvLineKind = 'fact' | 'story' | 'link' | 'staged';
  export type QilvEventTheme = 'scenery' | 'people' | 'food' | 'condition' | 'incident';
  export type TransportCategory = 'ride' | 'drive' | 'rail' | 'bus' | 'walk' | 'fly' | 'other';

  export type SourceCard = {
    title: string; url: string;
    authorName: string | null; voteUpCount: number | null;
    excerpt: string | null; capturedAt: string | null;
  };
  export type QilvNarrativeItem = {text: string; kind: QilvLineKind; sourceIds: string[]};

  export type QilvTaskCreated = {
    taskId: string; status: 'submitting'; kind: 'qilv';
    createdAt: string; journeyId: string | null;
  };
  export type QilvJourneyPlanData = {
    journeyId: string;
    distanceKm: number | null;   // null → 界面不得显示任何里程
    daysApprox: number | null;   // null → 不显示天数
    waypoints: {name: string; lat: number; lng: number}[];
    transport: {raw: string; category: TransportCategory};
    routeForDisplay: {points: [number, number][]};   // [经度, 纬度]
    capturedAt: string; disclaimer: string;
  };
  export type QilvReplyData = {reply: string; nextLegIndex: number; finished: boolean};
  export type QilvJourneyArriveData = {arrivedAt: string; answeredCount: number; skippedCount: number};

  // SSE 事件（与 task.status / search.progress / task.done 同流）
  export type QilvStreamEvent =
    | {type: 'qilv.line'; data: {index: number; text: string; kind: QilvLineKind; sourceIds: string[]}}
    | {type: 'qilv.sources'; data: {sources: SourceCard[]}}
    | {type: 'qilv.event'; data: {
        eventId: string; theme: QilvEventTheme;
        narrative: QilvNarrativeItem[];
        options: {optionId: string; label: string}[];
        sources: SourceCard[];
      }}
    | {type: 'task.status'; data: {status: string}}
    | {type: 'task.done'; data: {status: string}};
  ```
- 验证：`npm run typecheck` 通过；字段名与 `openapi.yaml` 逐项比对无差异

### 任务 F5-2：RED — 六个验收场景的测试

- 文件路径：`apps/qilv-demo/web/src/api/QilvApiClient.test.ts`（新建）
- 针对还不存在的 `QilvApiClient` 写六组测试（请求体与事件名均用契约真名）：
  1. **成功**：`POST /api/v1/qilv/narrate {sceneId}` → `202 QilvTaskCreated` → SSE 收 `qilv.line` ×N + `qilv.sources` + `task.done` → 台词按 `index` 有序，`sourceIds` 能在 `sources` 中解析
  2. **空结果**：`task.done` 但零 `qilv.line` → 回调收到空数组且**不报错**
  3. **401**：创建任务返回 401 → 抛 `code='UNAUTHORIZED'`，不重试
  4. **额度不足**：`429` / `QUOTA_EXHAUSTED` → 暴露 `retryable=false`，调用方可切离线降级
  5. **断网重连**：SSE 中途断开 → 带 `Last-Event-ID` 重连并续收，不重复已收事件
  6. **游标过期**：重连返回 `409 EVENT_CURSOR_EXPIRED` → 自动改拉快照 `GET /api/v1/tasks/{taskId}`
- 另补两条契约专属守卫：
  7. `distanceKm` / `daysApprox` 为 `null` 时，客户端暴露 `showEstimate === false`（D6）
  8. 到达后创建事件返回 `409 QILV_JOURNEY_ARRIVED` → 暴露 `journeyArrived=true`，**不重试**
- 验证：`npm test QilvApiClient` → **红**

### 任务 F5-3：GREEN — 实现客户端与两套传输层

- 文件路径：`apps/qilv-demo/web/src/api/transport.ts`（新建）：`QilvTransport` 接口（`post` / `get` / `openStream`）
- 文件路径：`apps/qilv-demo/web/src/api/mockTransport.ts`（新建）：可编程 Mock，支持注入上述八种剧本
- 文件路径：`apps/qilv-demo/web/src/api/QilvApiClient.ts`（新建）：`createTask` / `subscribe` / `snapshot` / `cancel`；重连与游标过期策略内聚在此
- 文件路径：`apps/qilv-demo/web/src/api/sseParser.ts`（新建）：手工解析 `text/event-stream`
  —— 逐帧切 `\n\n`，取 `id:` / `event:` / `data:`，忽略注释心跳帧 `: keep-alive`
- 文件路径：`apps/qilv-demo/web/src/api/httpTransport.ts`（新建）：真实实现。
  **SSE 必须用 `fetch` + `ReadableStream`，不得使用原生 `EventSource`**——
  契约要求 `Authorization: Bearer` 与 `Last-Event-ID` 请求头，`EventSource` 无法附加任意 header。
  ```ts
  const res = await fetch(`${base}/api/v1/tasks/${taskId}/events`, {
    headers: {Authorization: `Bearer ${token}`, Accept: 'text/event-stream',
              ...(lastEventId ? {'Last-Event-ID': lastEventId} : {})},
    signal,
  });
  const reader = res.body!.getReader();   // 手工解析，心跳帧丢弃
  ```
- 验证：`npm test QilvApiClient` → **八组全绿**

### 任务 F5-4：离线降级与显式标识

- 文件路径：`apps/qilv-demo/web/src/api/offlineFallback.ts`（新建）
- 要做的：把现有 `content.json` + `audio.json` 包装成与契约同形的数据源；启用时在界面显式标注「离线演示脚本（人工核对来源）」。
- 文件路径：`apps/qilv-demo/web/src/App.tsx`
- 要做的：数据源优先级 = API 可用 → API；401 / 额度不足 / 断网 → 离线脚本 + 显式标识。**原静态脚本与配音路径完全保留**。
- 另：`kind: 'staged'` 的句子界面须标「情境演绎」且不显示来源角标。
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. `node _e2e/walk.mjs`、`walk-qh.mjs` 在离线降级下仍跑完（证明没破坏原路径）
- 提交：`feat(qilv)：QilvApiClient（契约对齐 + fetch SSE + 快照恢复）与离线降级`

---

## F6（3–4h）旅途事件与旅程闭环

> **R1 改写**。原 F6「起终点选择 + 路线展示」已移入 **F3B**（视觉与几何），本阶段只做**事件玩法与旅程状态**，避免重复开发。
> 依赖：F3B（路线已可展示）、F5（API 客户端与 Mock）。

### 任务 F6-1（约 0.5h）RED — 旅程状态机测试
- 文件路径：`apps/qilv-demo/web/src/journey/machine.test.ts`（新建）
- 测试：
  1. 选起点南京 + 终点杭州 + 交通方式自由文本「骑行」→ 状态 `planning`
  2. 收到 plan → `onRoad`，`waypoints` 非空；`distanceKm` 与 `daysApprox` 为 `null` 时 `showEstimate === false`（D6 守卫）
  3. 事件推进：收到 event → 选项回应（`choiceId`）**或** 自由文字回应（`text`）→ 事件入 `completed`，`nextLegIndex` 前进
  4. **返回不丢已完成事件**：`BACK_TO_SANDBOX` 再 `RESUME` 后 `completed` 数组不变
  5. **重复点击不重复创建任务**：`PLAN` 在 `planning` 中再次触发 → 忽略（幂等守卫）
  6. 「快进到达」→ 跳过剩余事件直接 `arrived`；到达后再创建事件须被拒（对应后端 `409 QILV_JOURNEY_ARRIVED`）
  7. `narrative` 中 `kind === 'staged'` 的句子暴露 `needsStagedBadge`（界面须标「情境演绎」且不显示来源角标）
- 验证：`npm test journey` → **红**

### 任务 F6-2（约 1.5h）GREEN — 实现旅程状态机与事件卡

- 文件路径：`apps/qilv-demo/web/src/journey/machine.ts`（新建）：纯 reducer，含幂等守卫
- 文件路径：`apps/qilv-demo/web/src/journey/EventCard.tsx`（新建）：
  - 事件讲述（逐句 `QilvNarrativeItem`）+ 来源卡（复用 F5 的 `sourceIds` → `SourceCard` 映射）
  - 2–3 选项按钮（`optionId`）**或** 自由文字输入（`options` 为空时自动切换，提交 `text`）
  - `kind === 'staged'` 的句子显示「情境演绎」角标，且**不显示来源角标**
  - 「快进到达」按钮
- 文件路径：`apps/qilv-demo/web/src/journey/JourneyPanel.tsx`（新建）：
  - 交通方式自由输入（文字；语音按 V1.3 §7 问题 4 不进比赛版）
  - 叠加在沙盘之上，复用 F3B 的 `RouteLayer` 与 `Traveler`，**不重复实现路线**
  - 等待期显示「在路上」提示（复用 `Traveler` 的行进动画）
- 验证：`npm test journey` → **绿（7 项）**

### 任务 F6-3（约 1h）接 API、顺路景点与降级

- 文件路径：`apps/qilv-demo/web/src/journey/JourneyPanel.tsx`
- 要做的：
  - `QilvApiClient` 驱动 plan / event / reply
  - 路线经过开放城市时插入「要不要顺路去看看？」→ 进入该城市舞台后返回旅程（`completed` 不丢）
  - **网络失败 / 动画缺失降级**：API 不可用时用内置 Mock 事件脚本（显式标注「离线演示」）+ 静态路线 + 纯文字事件完成全流程
- 文件路径：`apps/qilv-demo/web/src/journey/fallback.test.ts`（新建）
- 测试：API 抛错时旅程仍可从 plan 走到 arrived，且界面标识为离线
- 验证：
  1. `npm test` 全绿
  2. `npm run build` 通过
  3. 手动验收：南京 → 杭州完整旅程跑通（Mock）；中途返回沙盘再回来，已完成事件保留；连点「出发」只创建一个任务；断网下仍能走完
- 提交：`feat(qilv)：旅途事件与旅程闭环（选项/文字回应、快进、离线降级）`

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
  5. 奇旅从菜单打开 → 启动页 → **沙盘** → 南京 / 杭州 → 舞台 → 冒险路线 / 旅途事件 → 退出，全程无白屏无死锁
  6. `npm run check:bundle`（桌面端）确认产物不含密钥与未授权素材
- 提交 PR，等待合并

---

## 首批验收范围（P0 / P1）对应关系

| # | P0 验收项 | 对应任务 |
| --- | --- | --- |
| 1 | 打开看山奇旅显示动漫旅行沙盘 | F3-3、F3-5 |
| 2 | 南京与杭州按合理相对方位显示 | F3-1（坐标）、F3-2（测试 2 断言方位） |
| 3 | 鼠标和键盘均可选择城市 | F3-2（测试 6）、F3-3 |
| 4 | 城市悬停有明确视觉反馈 | F3-2（测试 5）、F3-3 |
| 5 | 选择城市后进入现有景点舞台 | F3-4、F3-5 |
| 6 | 可返回沙盘并选其他城市 | F3-4（`BACK_TO_SANDBOX`）、F3-5 |
| 7 | 可选起点终点并显示示意路线 | F3B-1、F3B-2、F3B-3 |
| 8 | 旅途事件可通过 Mock 触发并完成交互 | F5-3、F6-2、F6-3 |
| 9 | 图片或动画缺失有可用降级 | F3-3（占位画卷/徽记）、F3B-4（三级降级）、F4-3、F6-3 |
| 10 | 原有南京景点 / 配音 / 对白推进 / 过场不失效 | F1-4、F2-4、F3-5、F7-4 的 `walk.mjs` 回归 |

| P1 可选项 | 对应任务 | 状态 |
| --- | --- | --- |
| 上海城市入口 | F3-1 已配 `coming-soon` 占位 | 开放只需改 status + 补章节 |
| 刘看山沿线精细动画 | F3B-4（`walk.gif` 优先级已留） | 等动画 AI 交付 |
| 沙盘镜头平移与缩放 | F3-4 已做进城推进；自由平移缩放 | P1，不在首批 |
| 多段旅行路线与沿途事件 | F3B-1（`buildRouteSegments` 已支持多段） | 视觉已支持，事件编排 P1 |
| 城市解锁与明信片收藏 | 现有明信片已存在；解锁系统 | P1，不在首批 |

---

## 风险与阻塞登记

| # | 风险 | 影响阶段 | 处置 |
| --- | --- | --- | --- |
| R1 | ~~qilv 后端契约未落地~~ | ~~F5、F6~~ | **已消解（R2 修订）**：后端 B1–B6 完成，契约见 `ai/qilv/backend@9592496` 的 `contracts/openapi.yaml`。F5 按真实 schema 落类型，SSE 用 fetch 流式读取（需 Bearer + Last-Event-ID，`EventSource` 不可用） |
| R2 | ~~中国地图底图合规~~ | ~~F3~~ | **R1 已消解**：改为艺术化沙盘，不绘界线、不冒充行政区地图，无需审图号 |
| R3 | 杭州背景图与过场视频未交付 | F4 | 已按 D3 做降级路径；演示时需说明「示意图」 |
| R4 | 跨目录只读导入 `transitions/src/stages.json` 可能受 tsconfig 限制 | F4 | 备选方案已写明（vite alias），仍为只读 |
| R5 | 比赛演示稳定性（V1.3 §4.4） | F5、F6 | 固定演示路线 + Mock 优先；现场检索作为加分项 |
| **R6** | **`web/public/pet/*.gif` 与 `transitions/*.mp4` 均不在仓库** | F2、F3B、F4 | 降级路径升为 P0 主路径；三级降级（F3B-4）保证无素材可跑。**末级必须是可见的中性占位角色（D7），不得只剩阴影** |
| **R7** | **沙盘素材未交付** | F3、F3B | CSS 占位画卷 + 占位徽记；图片 AI 按 §0.4 覆盖同名文件即生效 |
| **R8** | **杭州章节 `HZ-XH` 在 F3 阶段尚不存在** | F3、F4 | F3 将杭州设为 `preview`（可看不可玩），reducer 拒绝其 `ENTER_CITY`；F4 建好章节后改回 `open` |

## 依赖与冲突自检（R1 修订后）

| 检查项 | 结论 |
| --- | --- |
| 前后依赖顺序 | F0 → F1 → F2 → F3 → F3B → F4 → F5 → F6 → F7。F3B 依赖 F3（沙盘容器与坐标）；F6 依赖 F3B（路线视觉）+ F5（API）。顺序无环 |
| 重复开发 | 已消除：原 F6 的「起终点 + 路线展示」与新 F3B 重叠 → 路线归 F3B，事件归 F6 |
| 文件冲突 | F3B-3 需改 F3-3 产出的 `Sandbox.tsx`（加 `mode` 参数）——同一阶段内顺序执行，不并行 |
| 超权限 | 新增路径均在 `web/src/sandbox/**`、`web/public/sandbox/**`；未触及 `backend/**`、`contracts/**`、`transitions/**`、`web/public/bg/**` |
| 废弃残留 | 原 `web/src/map/**`（ChinaMap / CityPage / regions.json）从未创建，无需清理；计划内引用已全部替换 |
| 新增依赖 | 零新增运行时依赖（SVG + CSS 原生实现）；仅 F0 的测试devDependencies |

## 安全审查记录

（F7-1 完成后填写）

