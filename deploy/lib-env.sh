# 写入 / 读取 shell 可 source 的 KEY='value' 文件。值一律用单引号包起来并转义内部单引号，
# source 时不会做 $、反引号、反斜杠展开；拒绝换行（一行一个变量）。
shq() {
  case "$1" in *$'\n'*|*$'\r'*) echo "值里不能有换行" >&2; return 1 ;; esac
  local v=${1//\'/\'\\\'\'}
  printf "'%s'" "$v"
}
# env_get <文件> <变量名>：在子 shell 里 source 后读出原值（不 eval 其他内容到当前 shell）
env_get() {
  [ -f "$1" ] || return 0
  ( set -a; . "$1" >/dev/null 2>&1; set +a; eval "printf '%s' \"\${$2-}\"" )
}
