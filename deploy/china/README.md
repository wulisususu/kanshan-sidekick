# 中国服务器部署（/opt + systemd + nginx + Let's Encrypt）

目标：评委的 Windows 桌面端经公网 HTTPS 访问后端；后端跑在 `/opt/kanshan-sidekick`，数据在 `/var/lib/kanshan`，密钥在 `/etc/kanshan`（不进仓库、不进日志）。

| 项目 | 值 |
|---|---|
| 服务器 | `<服务器公网 IP>`（Ubuntu 24.04，root，`ssh zzz`） |
| 代码 | `/opt/kanshan-sidekick`（服务账户 `kanshan`，只读；随版本更新整体覆盖） |
| 数据 | `/var/lib/kanshan/kanshan.db`（SQLite，重启不丢；备份见下） |
| 密钥 | `/etc/kanshan/secrets.env`（640 root:kanshan）、`access-codes.env`、`zhihu-oauth.env` |
| 服务 | `kanshan-backend.service`（监听 127.0.0.1:8790，只有 nginx 能访问） |
| 健康检查 | `kanshan-healthcheck.timer` 每分钟探测，连续 3 次失败自动重启 |
| 入口 | nginx 独立站点 `/etc/nginx/sites-available/kanshan-kanshan.wulisu.icu.conf`，只转发 `/api/`，其余 404 |
| 日志 | `journalctl -u kanshan-backend`（不含密钥；授权路径不写 access log） |

## 当前线上状态（2026-11-16 已上线）

| 检查 | 结果 |
|---|---|
| 公网入口 | `https://kanshan.wulisu.icu`（Let's Encrypt，2027-02-14 到期，certbot 自动续期） |
| 健康检查 | `status=ok`（知乎与 DeepSeek 均已配置） |
| 外部自检 | `deploy/oauth/check-public.sh` 7/7 通过（证书、200、http→https、授权说明页、无 Cookie 回调被拒、非 API 404、HSTS） |
| 代理链路自检 | `verify-proxy.sh` 11/11 通过（含 SSE 逐帧透传：慢速替身 0.5s/帧、3.02s 内到齐） |
| 桌面端 e2e（真实上游） | `scripts/e2e-desktop-client.ts` 28/28 通过：看山报 / 高赞题包 / 随手问 + 追问 + SSE / 帮我拿主意（计划、证据先行、断线续传、深入分析、30 秒看懂）/ 额度计数；E 项（知乎账号）按预期 SKIP |
| 体验码 | 无码 403、错误码 403、正确码 200；停用后同一会话立即 403，其他码不受影响 |
| 重启恢复 | 重启后旧会话仍 200（SQLite `/var/lib/kanshan/kanshan.db`） |


## 一次性安装

```bash
# 1) 代码（在本机用 git archive 保证 LF 行尾，避免 Windows 检出的 CRLF 让 bash 报错）
git archive --format=tar HEAD backend contracts/openapi.yaml deploy | ssh zzz 'mkdir -p /opt/ks-new && tar xf - -C /opt/ks-new --exclude=backend/test --exclude=backend/scripts/fake-upstream.mjs --exclude=backend/scripts/e2e-desktop-client.ts'
ssh zzz 'rsync -a --delete --exclude=node_modules --exclude=dist /opt/ks-new/ /opt/kanshan-sidekick/ && rm -rf /opt/ks-new'

# 2) 依赖 + 构建 + 服务（幂等）
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/install-backend.sh'

# 3) 密钥（在服务器终端里交互输入，不回显）
ssh -t zzz 'cd /opt/kanshan-sidekick && bash deploy/china/set-secrets.sh && systemctl restart kanshan-backend'

# 4) 体验码（可选，应急用）：默认公开免码，桌面端下载即直连、没有体验码输入框。
#    只有遇到刷量等异常需要收紧时，才在 /etc/kanshan/secrets.env 里加 REQUIRE_ACCESS_CODE=true 并生成体验码
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/access-code.sh add judge-01'
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/access-code.sh list'
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/access-code.sh remove judge-01'
```

改体验码后要 `systemctl restart kanshan-backend` 才生效；停用的体验码重启后其会话立即失效。

**公开免码模式的防刷**（默认值见 `backend/.env.example`，可在 `/etc/kanshan/secrets.env` 覆盖）：单设备每日（`QUOTA_ASK_PER_DEVICE=40`、`QUOTA_PLAN_PER_DEVICE=30`、`QUOTA_DECISION_PER_DEVICE=12`）+ 单 IP 每日（`QUOTA_AI_TASKS_PER_IP=600`）+ 创建 AI 任务每 IP 每分钟（`TASK_RATE_LIMIT_PER_MINUTE=30`）+ 全局上游硬封顶（`QUOTA_GENERAL_MODEL` / `QUOTA_ZHIHU_SEARCH` / `QUOTA_ZHIHU_DIRECT`，各留 20% 预留）。

## HTTPS 上线（需要 DNS 先就位）

```bash
# DNS：<域名> A <服务器公网 IP>（Cloudflare 必须关掉橙云 / 设为 DNS only，否则 SSE 可能被缓冲、证书走代理）
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/install-nginx.sh http <域名>'
ssh zzz 'certbot certonly --webroot -w /var/www/html -d <域名> --non-interactive --agree-tos --keep-until-expiring'
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/install-nginx.sh full <域名>'
ssh zzz 'bash /opt/kanshan-sidekick/deploy/oauth/check-public.sh https://<域名>'
```

注意：这台机器在境内，**未备案域名 80/443 会被腾讯云拦到 `dnspod.qcloud.com/static/webblock.html`**，Let's Encrypt 的 HTTP-01 也会因此失败。所以必须用已备案主域（`wulisu.icu`）的子域名，不能指望 `sslip.io` / `nip.io` 这类临时域名。

回滚 nginx：`bash deploy/china/install-nginx.sh rollback`（恢复最近一次 `/var/backups/kanshan-nginx/<时间戳>` 备份；每次安装前都会自动备份并在 `nginx -t` 失败时自动回滚）。

## 不依赖 DNS 的自检

```bash
ssh zzz 'cd /opt/kanshan-sidekick && bash deploy/china/verify-proxy.sh kanshan.wulisu.icu'
```

用自签证书把同一份 nginx 规则装到临时端口 8443/8445，检查真实后端的健康、HSTS、会话、授权失败页和非 API 路径。在独立端口用定时心跳验证 SSE 透传。

## 日常运维

```bash
systemctl status kanshan-backend           # 状态
systemctl restart kanshan-backend          # 重启（会话与任务在 SQLite 里，重启后仍可续期）
journalctl -u kanshan-backend -n 100 -o cat # 最近日志
journalctl -u kanshan-backend -f            # 跟踪日志
systemctl list-timers kanshan-healthcheck   # 看门狗下一次执行
curl -s https://<域名>/api/v1/health        # 健康检查（status=ok 表示上游密钥齐全）
```

备份 / 恢复：

```bash
ssh zzz 'install -d -m 700 /var/backups/kanshan && sqlite3 /var/lib/kanshan/kanshan.db ".backup /var/backups/kanshan/kanshan-$(date +%F).db"'
# 恢复：停服务 → 拷回旧文件 → 起服务
```

## 升级到新提交

```bash
git archive --format=tar <commit> backend contracts/openapi.yaml deploy | ssh zzz 'mkdir -p /opt/ks-new && tar xf - -C /opt/ks-new --exclude=backend/test --exclude=backend/scripts/fake-upstream.mjs --exclude=backend/scripts/e2e-desktop-client.ts'
ssh zzz 'rsync -a --delete --exclude=node_modules --exclude=dist /opt/ks-new/ /opt/kanshan-sidekick/ && rm -rf /opt/ks-new && cd /opt/kanshan-sidekick && bash deploy/china/install-backend.sh --no-build && cd backend && npm ci --no-audit --no-fund && npm run build && systemctl restart kanshan-backend'
```

`/var/lib/kanshan` 与 `/etc/kanshan` 不在覆盖范围内，升级不会丢数据或密钥。

## 自动部署（推送到开发分支即上线）

推送到 `codex/competition-development-plan` 后，服务器最多 1 分钟内自动部署，不需要人工登录。

| 组件 | 说明 |
|---|---|
| `kanshan-autodeploy.timer` | 每 60 秒跑一次 `kanshan-autodeploy.service` |
| `/usr/local/bin/kanshan-autodeploy` | 轮询分支最新提交 → 与 `/opt/kanshan-sidekick/.deployed-commit` 比对 → 有变化就检出并调用 `deploy-from-ci.sh` |
| `deploy/china/deploy-from-ci.sh` | 快照 → rsync → `npm ci` → `npm run build` → 重启 → 健康检查；失败自动回滚，回滚后仍不健康则退出非 0 |
| 代码缓存 | `/var/lib/kanshan/git-cache/repo`：部分克隆（`--filter=blob:none`）+ 稀疏检出 `backend contracts deploy`。首次约 20 秒，之后每次只传增量对象（境内直连 codeload 下载 tarball 会被限速到 ~30KB/s，不可用） |
| 凭据 | 复用 root 的 git 凭据（`/root/.git-credentials`，`credential.helper=store`），令牌不出现在命令行参数里；不需要 webhook、不开放入站端口 |
| 防抖 | `flock` 单实例；同一提交连续失败 3 次后停止重试，推送新提交自动恢复 |
| 快照 | `/var/backups/kanshan-deploy/pre-*.tar.gz`，保留最近 5 份 |

查看与手动触发：

```bash
journalctl -u kanshan-autodeploy -n 50 -o cat     # 有变更才输出，正常情况下是静的
systemctl start kanshan-autodeploy.service        # 立刻检查一次（不用等 60 秒）
cat /opt/kanshan-sidekick/.deployed-commit        # 当前线上提交
systemctl list-timers kanshan-autodeploy
journalctl -t kanshan-backend -n 20 -o cat        # 部署后服务的启动日志
```

回滚一次部署：

```bash
ls -t /var/backups/kanshan-deploy/*.tar.gz | head -1
# 解回 /opt 后重新构建并重启（脚本里 rollback() 就是这套动作）
```

**为什么是轮询而不是 GitHub Actions**：本机/服务器的 PAT 没有 `workflow` scope，推送 `.github/workflows/*` 会被 GitHub 拒绝（`refusing to allow a Personal Access Token to create or update workflow ... without workflow scope`）。因此工作流文件保留在 `deploy/china/github-workflow-deploy-china.yml`（未启用），runner `afu-kanshan` 已注册并在线；给 PAT 补上 `workflow` scope 后，把该文件复制到 `.github/workflows/deploy-china.yml` 即可切换到 Actions 触发。

## 已知边界


- 上游密钥缺失时服务仍会启动，`/api/v1/health` 返回 `status=degraded`，随手问 / 帮我拿主意 / 看山报会按“能力未开放”返回，不会伪造数据。
- 知乎账号绑定默认关闭（`ZHIHU_OAUTH_ENABLED=false`）：知乎 OAuth 会回传 `state`（2026-12-06 实测），本项目默认强制 `state` 一致。开启前需配齐 App ID / App Key / 回调地址 / token 加密密钥 / Access Secret，并在知乎登记回调地址。
- 后端单实例（SQLite），不要同时起多个进程指向同一个库。
