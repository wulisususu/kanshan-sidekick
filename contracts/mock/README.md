# Shared Mock 契约

本目录是前后端共用的版本化 Mock 数据源，所有内容均为人工编写的示意数据，不是真实知乎数据。

- scenarios.json：统一场景 profile。
- fixtures/fixtures.json：共享 DTO fixtures。
- fixtures/*.json：成功/错误响应示例。
- streams/*.json：SSE 事件序列，at 为相对任务创建的毫秒，type 为事件名，data 为 payload。
- 成功响应统一为 { data, meta }，错误响应统一为 { error, meta }；成功 Mock 的 meta.dataMode 固定为 mock。

场景覆盖热榜、题包、ask 部分成功、decision 证据先行/分析失败、SSE 重连/结果未知、额度耗尽。前后端应直接复用 JSON，不要复制字段到本地 fixture。断线不等于取消，结果未知不等于失败。
