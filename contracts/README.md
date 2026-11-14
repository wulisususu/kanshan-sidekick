# API Contracts

- `openapi.yaml`: OpenAPI 3.1.0，覆盖 V1.0 REST 路由、DTO、统一错误包装与 SSE payload。
- `mock/`: 前后端共用的示意 fixtures、场景和 SSE 序列。

在 `apps/desktop` 执行 `npm run api:lint`、`npm run api:types`、`npm run mock:check`、`npm run typecheck`。契约冻结不代表后端已上线；api.example.com 是占位域名。
