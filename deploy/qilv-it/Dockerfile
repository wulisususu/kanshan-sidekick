# 看山奇旅联调验收容器（AI-6 I4）：在服务器上隔离运行全部验收，不在开发机上跑。
# 构建：docker build -f deploy/qilv-it/Dockerfile -t qilv-it:<sha> .
# 运行：docker run --rm --memory 1500m --cpus 2 -v <输出目录>:/out qilv-it:<sha>
# 容器不映射端口，后端、Vite、浏览器全部在容器内的 127.0.0.1 上通信；不读取任何真实密钥。
FROM node:22-alpine

# 无头浏览器 + 中文字体（截图里的中文需要）
RUN sed -i 's#https\?://dl-cdn.alpinelinux.org#https://mirrors.cloud.tencent.com#g' /etc/apk/repositories \
 && apk add --no-cache chromium font-noto-cjk bash git curl \
 && printf '#!/bin/sh\nexec /usr/bin/chromium-browser --no-sandbox --disable-dev-shm-usage "$@"\n' > /usr/local/bin/chromium-it \
 && chmod +x /usr/local/bin/chromium-it

WORKDIR /repo
# 先只拷依赖清单，利用构建缓存
COPY backend/package.json backend/package-lock.json backend/.npmrc backend/
COPY apps/qilv-demo/web/package.json apps/qilv-demo/web/package-lock.json apps/qilv-demo/web/.npmrc apps/qilv-demo/web/
COPY apps/qilv-demo/_e2e/package.json apps/qilv-demo/_e2e/.npmrc apps/qilv-demo/_e2e/
RUN cd backend && npm ci --no-audit --no-fund \
 && cd ../apps/qilv-demo/web && npm ci --no-audit --no-fund \
 && cd ../_e2e && npm install --no-audit --no-fund

COPY . .
RUN sed -i 's/\r$//' deploy/qilv-it/run.sh
# 容器内 Chromium 是软件渲染、CPU 受限：导航超时放宽到 90s（只放宽等待，断言不变）
# 同理，E2E 脚本里固定的动画 / 过场等待在容器里放大 2.5 倍
ENV CHROME_PATH=/usr/local/bin/chromium-it NO_COLOR=1 CI=1 E2E_NAV_TIMEOUT=90000 E2E_SLOW=2.5
CMD ["bash", "deploy/qilv-it/run.sh"]
