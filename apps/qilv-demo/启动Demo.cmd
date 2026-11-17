@echo off
chcp 65001 >nul
cd /d "%~dp0web"
if not exist public\pet (
  echo 缺刘看山动作素材：先在 apps\qilv-demo 下运行 python tools\prepare_assets.py，详见 README.md
  pause
  exit /b 1
)
if not exist public\transitions (
  echo 提示：还没有过场视频，切换场景时会直接淡入。需要过场请运行 transitions\render-all.mjs
)
if not exist node_modules (
  echo 正在安装依赖（npmmirror）...
  call npm install --no-audit --no-fund
)
echo 看山奇旅 Demo 启动中：http://127.0.0.1:5180/
start "" http://127.0.0.1:5180/
call npx vite --host 127.0.0.1 --port 5180
