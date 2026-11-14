# API Contract Changelog

## 2026-11-14 — KANS-API-001 V1.0 machine-readable baseline
- Added OpenAPI 3.1.0 for all V1.0 REST endpoints and task SSE payloads.
- Added shared Mock scenario registry, DTO fixtures and representative SSE scripts.
- Electron Mock adapter now reads DTO fixtures, scenario profiles and ask/decision event scripts from shared contract files.
- No backend implementation or production endpoint is implied.

## Review notes
- Human V1.0 restricts SessionRequest.platform to windows|macos, while current Electron Platform type also contains linux. OpenAPI follows human V1.0 pending confirmation.
- Electron Mock adds kind: ask to ask task-created payload; OpenAPI documents it as optional.
- Deepen task creation includes parentTaskId; backend should return it.
- V1.0 does not set a length limit for decision-plan questions; OpenAPI does not invent one.
