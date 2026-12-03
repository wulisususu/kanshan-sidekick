# 契约测试用数据

本目录供后端与桌面端的自动化测试使用。生产服务读取 `contracts/openapi.yaml`，安装包与服务器部署目录均不包含本目录。

- `scenarios.json` 定义测试场景。
- `fixtures/` 包含测试构造的 DTO 和响应。
- `streams/` 包含用于验证事件顺序、重连和错误处理的 SSE 事件序列。
- `validate.mjs` 检查测试样本的结构和覆盖情况。
