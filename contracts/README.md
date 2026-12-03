# API Contracts

- `openapi.yaml`: OpenAPI 3.1.0，覆盖 V1.0 REST 路由、DTO、统一错误包装与 SSE payload。
- `mock/`: 仅供自动化测试使用的构造数据与 SSE 序列。

在 `apps/desktop` 使用 Node.js 20.19+（或 22.12+）和 npm 10+ 执行 `npm ci`，然后：

- `npm run api:lint`：校验 OpenAPI。
- `npm run api:types`：生成 `src/shared/api/openapi.generated.ts`。现有手写类型仍供桌面端使用，生成文件供逐步对齐，不能视为已全部替换。
- `npm run mock:check`：检查场景、示例和事件脚本的基本约束。
- `npm test`：包括事件类型与负载匹配、样例 Schema 校验和桌面客户端回放共享脚本的测试。
- `npm run typecheck`、`npm run build`：验证桌面端。

生产服务仅加载 `openapi.yaml`。
