# Shared Mock 契约

本目录是前后端共用的版本化 Mock 数据源，所有内容均为人工编写的示意数据，不是真实知乎数据。

- scenarios.json：统一场景 profile。
- fixtures/fixtures.json：共享 DTO fixtures。
- fixtures/*.json：成功/错误响应示例。
- streams/ask-*.json、streams/decision-*.json：SSE 事件序列，at 为相对任务创建的毫秒，type 为事件名，data 为 payload；它们不是已经编码好的 SSE 帧。播放时补齐 eventId、taskId、occurredAt 和 SSE 帧。
- streams/transport.json：断线演示的传输配置；断线/续传是传输行为，配合对应业务事件序列使用。
- 成功响应统一为 { data, meta }，错误响应统一为 { error, meta }；成功 Mock 的 meta.dataMode 固定为 mock。

场景覆盖热榜、题包、ask 部分成功、decision 证据先行/分析失败、SSE 重连/结果未知、额度耗尽。前后端应直接复用 JSON，不要复制字段到本地 fixture。断线不等于取消，结果未知不等于失败。

桌面客户端读取这些事件脚本；运行时按当前问题替换决策计划和报告的问题、深度，并为完成事件填入实际模拟时间。静态响应示例与脚本为可直接消费的示意快照，更新基础 fixture 时也须同步更新相关示例，再运行全部契约测试。本目录提供数据和脚本，不包含独立 HTTP Mock 服务。
