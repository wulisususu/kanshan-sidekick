# 看山奇旅验收容器

在服务器的 Docker 里隔离跑完整验收，不占用开发机。容器内的后端、Vite 和 Chromium 都只监听容器内的 127.0.0.1，**不映射任何端口**，也不读取任何真实密钥。不影响宿主机上的 `kanshan-backend` 服务。

```bash
# 开发机：把工作区（含未提交改动，不含被忽略的文件）打包上传
git archive --format=tar -o qilv-it.tar HEAD    # 或用临时索引把未提交改动一起打进去
scp qilv-it.tar afu:/root/qilv-it/ && ssh afu 'cd /root/qilv-it && rm -rf src && mkdir src && tar -xf qilv-it.tar -C src'

# 服务器：构建并运行（限制资源，避免挤占线上服务）
cd /root/qilv-it/src
docker build --network host -f deploy/qilv-it/Dockerfile -t qilv-it:<tag> .
docker run -d --name qilv-it-run --cpus 2 --memory 1600m --shm-size 256m -v /root/qilv-it/out:/out qilv-it:<tag>
cat /root/qilv-it/out/summary.txt     # 每一步 PASS / FAIL；详细日志在 out/logs/，截图在 out/shots/
```

`run.sh` 依次执行：
1. 城市目录校验与 `--check`，共享 Mock 校验；
2. 后端：`api:types` 生成结果与提交一致、`typecheck`、`npm test`、`build`、`check:secrets`；
3. 前端：`npm test`、`typecheck`、`build`、`test:integration`（真实 Fastify 子进程）；
4. 启动 mock 后端和 Vite，跑浏览器 E2E：`journey-live`、`walk`、`walk-qh`、`sandbox`、`routes`、`hangzhou`；
5. 停掉后端，跑 `journey`，验证离线降级。

任何一步失败，容器都以非零退出码结束。
