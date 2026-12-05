# kanshan-sidekick

刘看山 AI 桌面伙伴：知乎黑客松 S3「AI × 陪伴与交互」赛道参赛项目。

刘看山常驻在你的桌面上。你需要时，它从知乎真实的回答里整理出共识、分歧、少数派意见和踩坑提醒，每条观点都能追溯到原文；你闲下来时，它陪你颠球、玩一局「高赞猜猜猜」。

## 下载与体验（Windows）

- 下载：[Releases 最新版](https://github.com/wulisususu/kanshan-sidekick/releases/latest) 里的 `Kanshan-win-x64-v0.1.0.zip`（免安装便携版，约 172 MB，SHA-256 见发布说明）。
- 解压后双击 `Kanshan.exe`。程序未做代码签名，首次打开如出现「Windows 已保护你的电脑」，点「更多信息」→「仍要运行」。
- 打开即连看山服务器，不需要注册或填写任何密钥；右键刘看山或托盘图标可打开设置、退出。

## 项目文档

- **产品需求与技术基线（给团队阅读）**：[V1.2 Markdown](知乎黑客松_刘看山AI桌面伙伴_产品需求与技术方案_v1.2.md) · [V1.2 Word 归档版](知乎黑客松_刘看山AI桌面伙伴_产品需求与技术方案_v1.2.docx)
- **AI 前端执行任务单（给 Claude / Coding Agent 执行）**：[FRONTEND_EXECUTION_PLAN.md](docs/ai/FRONTEND_EXECUTION_PLAN.md)
- **F0 设计稿（设计方向已批准）**：[设计稿 PDF（4 页 15 张画板）](docs/design/export/刘看山F0设计稿_全部15张画板.pdf) · [设计规范](docs/design/DESIGN_SPEC.md) · [交互说明](docs/design/INTERACTION_MAP.md) · [状态覆盖矩阵](docs/design/STATE_COVERAGE.md) · [决策记录](docs/design/F0_DECISIONS.md)。画板中的问题、答主、赞同数和摘录均为示意数据
- **前后端统一接口规范**：[V1.0](docs/api/刘看山_统一接口规范_V1.0.md) · [OpenAPI 3.1](contracts/openapi.yaml)
- **桌面客户端（前端）**：[apps/desktop](apps/desktop/README.md) · [F1–F7 阶段报告](docs/frontend/reports/F1-F7_REPORT.md)
- **后端**：[backend](backend/README.md)（Fastify + TypeScript + SQLite；启动说明、目录分工、完成情况）
- 历史版本：[V1.1 Word](知乎黑客松_刘看山AI桌面伙伴_产品需求与技术方案_v1.1.docx) · [V1.0 Word](知乎黑客松_刘看山AI桌面伙伴_产品需求与技术方案_v1.0.docx)
- API 验证：[M0 验证报告](spike/M0_验证报告.md) · [Spike F 测试代码](spike/spike_f.py)

## 用户数据

桌面业务和小岛的知乎功能使用真实后端。实时内容由服务生成，旧内容只来自真实来源缓存。网络不可用、额度耗尽或检索无结果时，界面显示对应状态。自动化测试数据仅用于本机测试服务。

## 前端执行方式

前端任务单按 F0–F8 阶段组织，不按日期排期。Claude / Coding Agent 必须先执行 F0 设计阶段，使用 Canvas 产出设计稿并等待队长审批；获批后再逐阶段实现。每完成一个阶段，提交测试证据和阶段报告，并停止等待队长批准，不得自动跨阶段。

## 当前进度

- [x] M0 API 与风险验证
- [x] F0 设计与交互蓝图（设计方向已批准；进入 F1 待队长最终确认）
- [x] 前端 F1–F7（Mock 驱动，待验收；双平台真机与 F8 联调未开始）
- [x] 后端骨架与公共接口
- [x] 后端 live：今日看山报、高赞题包、随手问（真实知乎 + DeepSeek，已真实联调）
- [x] 后端 live：帮我拿主意（检索计划、证据先行、结构化分析与校验、深入分析；30 秒看懂与高赞题入口复用；已真实联调）
- [x] 参赛功能完善（`codex/competition-development-plan`）：桌宠点击恢复、高赞阅读与偏好、决策语义核对 / 相似证据 / 证据完整状态、看山报图片与兴趣排序、重启恢复任务；桌宠极光套装（设置里切换，待 Windows 验收）；知乎账号绑定与收藏夹（已实现、默认关闭，等待 App ID / App Key、公网回调和官方协议确认后由用户本人真实授权）（Windows 真机待验证）
- [ ] M1 桌宠壳真实数据联调（桌面端 HTTP 客户端已对后端完成端到端联调，双平台真机未开始）

## 说明

- 刘看山形象版权归知乎所有，本项目仅在比赛授权范围内使用；官方素材集成到参赛安装包供评委及赛事用户体验，不上传本仓库，也不单独分发原始素材包；不默认取得赛后商业使用权；设计稿 PDF 中出现的刘看山形象仅用于比赛评审展示。
- 接口原始响应包含知乎用户的回答内容，只保存在本地，不提交到仓库。
- 任何密钥都不会提交到仓库。
