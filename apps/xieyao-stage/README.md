# 谢邀·入戏 · 手绘水彩 3D 风格原型

可交互的浮空小岛：拖动转视角、滚轮远近、悬停看戏名、点亮灯的屋子进去（毛边转场）、1–4 换天气（细雨 / 暴雨 / 雨停晚霞 / 星星出来了）。

```bash
npm install
npm run kanshan   # 从本地刘看山官方素材转序列帧到 public/kanshan/（不进仓库）；自动找 release/materials/ 或仓库根目录下的素材，ffmpeg 或 Python Pillow 任一即可；没有素材会显示占位轮廓
npm run dev       # http://127.0.0.1:5190
npm run shots     # 截图回归：无头 Chrome + SwiftShader，四种天气各一张到 shots/
```

风格规则、API 和验收清单见仓库根目录的 `skills/painted-island-3d/SKILL.md`（给协作的智能体直接加载）。
状态：风格原型。房间内剧情、知乎数据、桌宠集成都还没接。
