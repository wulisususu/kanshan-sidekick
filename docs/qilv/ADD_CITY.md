# 新增一个城市（看山奇旅）

新增城市只改**数据**：城市目录、剧情内容、素材。不改路由、状态机、TaskRuntime、SSE、数据库表结构，也不写任何“如果是某城市就……”的分支。

城市目录只管元数据（id、坐标、状态、场景与检索关键词）。台词、来源和真实性审核仍需人工完成，目录不会自动生成景点事实。

## 1. 改哪些文件

| 文件 | 写什么 | 谁读 |
|---|---|---|
| `contracts/qilv/catalog.json` | 城市（id、名称、别名、状态、经纬度、画卷坐标、地标、占位图案、章节列表）、场景（id、所属城市、名称、是否支持实时讲解、知乎检索关键词）、画卷路线 | 校验与同步脚本，生成前后端配置 |
| `apps/qilv-demo/web/src/content.json` | 章节（`chapters[]`，`city` 填城市中文名）、场景剧情（台词、追问、选项）、本地来源 | 前端舞台、离线降级 |
| `apps/qilv-demo/web/public/…` | 地标图 `sandbox/city-<id>.png`、场景背景 `bg/`、过场视频 `transitions/`、配音 `audio/` | 前端；全部可缺省，缺失时显示占位 |

**不要手改**的生成文件：`apps/qilv-demo/web/src/catalog/catalog.generated.ts`、`backend/src/features/qilv/catalog.generated.ts`。

## 2. 城市目录字段

```jsonc
{
  "id": "suzhou",                 // 稳定主键：小写字母开头，a-z0-9-；不要用中文名当主键
  "name": "苏州",                 // 展示名，也是后端规划时的解析名
  "aliases": ["sz", "姑苏"],      // 用户可能输入的其他叫法；不能与别的城市重名
  "status": "preview",            // open 可进入 / preview 可看不可玩 / coming-soon 即将开放
  "geo": {"lat": 31.30, "lng": 120.62},   // 真实经纬度，只给后端估算里程用
  "sandbox": {                    // 画卷坐标（0–1，艺术布局，不是经纬度）
    "x": 0.6, "y": 0.5,
    "landmark": "/sandbox/city-suzhou.png",
    "placeholderMotif": "ripple", // 地标图未交付时的 CSS 占位图案：lantern / ripple / tower
    "tagline": "园林与评弹", "intro": "一句话介绍"
  },
  "chapters": []                  // open 时至少一个，且必须在 content.json 里存在
}
```

场景：

```jsonc
{"id": "sz-garden", "cityId": "suzhou", "name": "拙政园", "liveNarration": true, "searchKeywords": ["拙政园 游玩体验", "苏州 园林 值得去吗"]}
```

- `name` 必须与 `content.json` 里同一场景的 `name` 一致。
- `liveNarration: true` 时 `searchKeywords` 不能为空，第一个关键词用于实时讲解检索。关键词要先人工检索确认能搜到相关、可靠的知乎内容。
- 没有可用的关键词就写 `liveNarration: false`。后端会对该场景返回 400 `live_narration_unsupported`，不会调用知乎。

路线（画卷上的弯道，可选）：`{"from": "suzhou", "to": "hangzhou", "curve": 0.25}`。反向会自动取相反弯度；没配路线的城市对，旅程线用默认弯度。

## 3. 流程

1. **先以 `preview` 或 `coming-soon` 加入目录**。城市会出现在画卷上，但不能进入；旅程规划已经可以用它当起终点。
2. **写剧情**：在 `content.json` 增加章节和场景。章节 `city` 填城市中文名，每个场景都要能沿 `choices` 走到一个没有选项的结束场景。
3. **登记场景**：在目录 `scenes` 里逐个登记，并把章节 id 填进城市的 `chapters`。
4. **校验**：`node scripts/qilv/validate-catalog.mjs`。错误必须清零；素材未交付只是警告。
5. **同步**：`node scripts/qilv/sync-catalog.mjs`。只要校验有错就不会生成。
6. **内容审核通过后**把 `status` 改成 `open`，再校验、同步一次。
7. **放素材**（可分批）：缺地标图显示 `placeholderMotif` 占位；缺背景图显示“示意图（场景素材待交付）”；缺过场视频直接切到下一站。
8. **测试与构建**：
   ```bash
   node scripts/qilv/sync-catalog.mjs --check      # 生成文件是否最新（CI 用）
   cd backend && npm test && npm run build
   cd apps/qilv-demo/web && npm test && npm run typecheck && npm run build
   ```
9. 提交目录、剧情、生成文件和素材，然后发布。

## 4. 校验器检查什么

城市 id、场景 id 唯一；名称和别名不跨城市重复；经纬度合法；画卷坐标在 0–1；路线引用的城市存在且不重复；`open` 城市至少有一个章节；章节在 `content.json` 中存在，并且只属于一个城市；章节 `city` 与目录城市名一致；起点场景存在；从起点能走到的场景都属于本城市；所有 `choice.to` 指向真实场景；章节能走到结束节点；每个场景都有台词；目录场景与 `content.json` 场景一一对应且名称一致；支持实时讲解的场景有检索关键词。

结构约束写在 `contracts/qilv/catalog.schema.json`，后端测试会用 Ajv 校验。

## 5. 不需要改的地方

- 后端：`/qilv/narrate`、`/qilv/journey/*` 路由，讲解和事件引擎，TaskRuntime、SSE、SQLite 表结构，都不需要改。城市解析和场景检索都通过 `features/qilv/catalog.ts` 查目录。
- 前端：沙盘热点和路线、舞台状态机的“能否进入”、章节列表、旅程默认起终点和路线绘制，都不需要改，统一读 `src/catalog`。

`backend/test/features/qilv-catalog.test.ts` 和前端 `src/catalog/testFixtures.ts` 用一个只存在于测试里的虚拟城市“测试城”验证了以上结论：只加数据，规划、事件、回应、到达、实时讲解、沙盘热点、状态机进入都能跑通。

## 6. 注意

- 经纬度不能当画卷坐标用，画卷坐标也不是地理比例。
- 别名会影响用户输入的解析，不要加容易与其他城市混淆的叫法。
- 模型规划可能返回目录外的途经城市（例如“湖州”）。前端会在相邻已知城市之间插值，并标“位置示意”，不会把它放到画卷中央。
- 不要把官方刘看山素材放进未授权的公开安装包。
