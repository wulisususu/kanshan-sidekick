# 把当前工作区（含未提交改动，不含被忽略文件）打包上传到服务器 afu，并构建验收镜像。
# 用法：powershell -File deploy/qilv-it/push.ps1 [-Tag i5]
# 注意：不能设 $ErrorActionPreference='Stop'——git 往 stderr 写的换行符提示会被 PowerShell 5 当成异常，
# 导致 git add 中途退出、未提交的改动没打进包里。这里改为逐步检查退出码。
param([string]$Tag = 'dev', [string]$HostAlias = 'afu')
$root = git rev-parse --show-toplevel
Push-Location $root
$idx = Join-Path $env:TEMP 'qilv-it.index'
$tar = Join-Path $env:TEMP 'qilv-it.tar'
function Need($what) { if ($LASTEXITCODE -ne 0) { throw "$what 失败（退出码 $LASTEXITCODE）" } }
try {
  Remove-Item "$idx*" -ErrorAction SilentlyContinue
  $env:GIT_INDEX_FILE = $idx
  git read-tree HEAD; Need 'git read-tree'
  # 只纳入已跟踪文件的修改和未忽略的新文件；主索引不受影响
  git add -A -- . 2>&1 | Out-Null; Need 'git add'
  $tree = git write-tree; Need 'git write-tree'
  Remove-Item Env:GIT_INDEX_FILE
  $changed = git diff --name-only HEAD $tree
  Write-Output "打包 tree $tree（相对 HEAD 改动 $(@($changed).Count) 个文件）"
  git archive --format=tar -o $tar $tree; Need 'git archive'
  $head = git rev-parse --short HEAD
  scp -o BatchMode=yes -q $tar "${HostAlias}:/root/qilv-it/qilv-it.tar"; Need 'scp'
  ssh -o BatchMode=yes $HostAlias "cd /root/qilv-it && rm -rf src && mkdir src && tar -xf qilv-it.tar -C src && echo '$head+worktree' > src/.commit && cd src && docker build -q --network host -f deploy/qilv-it/Dockerfile -t qilv-it:$Tag . 2>/dev/null"; Need 'docker build'
} finally {
  Remove-Item Env:GIT_INDEX_FILE -ErrorAction SilentlyContinue
  Remove-Item $tar, "$idx*" -ErrorAction SilentlyContinue
  Pop-Location
}
