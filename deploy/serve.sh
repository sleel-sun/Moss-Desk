#!/bin/bash
# Moss Desk · 野径咖啡客服工作台 —— 后台常驻 / 开机自启 管理脚本
#
# 用法：
#   deploy/serve.sh start       启动服务（已在运行则跳过；健康检查通过才算成功）
#   deploy/serve.sh stop        停止服务
#   deploy/serve.sh restart     重启服务
#   deploy/serve.sh status      查看运行状态（进程 / 端口 / 健康检查 / 日志路径）
#   deploy/serve.sh logs [N]    查看最近 N 行日志（默认 80）
#   deploy/serve.sh watchdog    看门狗：健康检查失败就自动拉起（供 cron 每 2 分钟调用）
#   deploy/serve.sh install     写入开机自启 + 看门狗 crontab（幂等），并立即启动
#   deploy/serve.sh uninstall   移除 crontab 条目（不停止正在运行的服务）
#
# 环境变量：MOSS_PORT（默认 4310）、MOSS_HOST（默认 0.0.0.0）、NODE_BIN（可选）、
#   MOSS_ALLOW_REGISTRATION（默认 0：正式部署关闭公开注册，仅邀请加入；设 1 可重新开放）
#
# 自启原理：本机不能用 root/systemd，沿用宿主已有多项目惯例 ——
#   用户 crontab `@reboot` 开机拉起 + `*/2` 看门狗探测 /api/health 失败即重启；
#   进程用 nohup 脱离终端常驻，日志与 pid 保存在项目 logs/ 目录。
set -u

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${MOSS_PORT:-4310}"
export PORT
export HOST="${MOSS_HOST:-0.0.0.0}"
export MOSS_ALLOW_REGISTRATION="${MOSS_ALLOW_REGISTRATION:-0}"

LOG_DIR="$BASE_DIR/logs"
LOG="$LOG_DIR/server.log"
CRON_LOG="$LOG_DIR/cron.log"
PIDFILE="$LOG_DIR/server.pid"
LOCKFILE="$LOG_DIR/.serve.lock"
HEALTH_URL="http://127.0.0.1:$PORT/api/health"
MAX_LOG_BYTES=8388608

CRON_BEGIN="# >>> moss-desk 客服系统（自动追加，勿手改本段） >>>"
CRON_END="# <<< moss-desk 客服系统 <<<"
CRON_PATTERN="deploy/serve.sh"

mkdir -p "$LOG_DIR"

log() {
  printf '[%s] %s\n' "$(date '+%F %T')" "$*" >> "$LOG"
}

find_node() {
  local c
  for c in "${NODE_BIN:-}" /var/apps/nodejs_v24/target/bin/node /var/appcenter/nodejs_v24/bin/node "$(command -v node 2>/dev/null || true)"; do
    [ -n "$c" ] && [ -x "$c" ] && { printf '%s' "$c"; return 0; }
  done
  return 1
}

healthy() {
  curl -fsS -m 3 "$HEALTH_URL" 2>/dev/null | grep -q '"status":"ok"'
}

port_busy() {
  ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${PORT}$"
}

# 本项目内正在运行的 `node server/index.js` 进程。
# 说明：cron 拉起的进程是非 dumpable 的（setuid 过渡），同 uid 也读不到
# /proc/<pid>/cwd 与 /proc/<pid>/exe（Permission denied）；只有 world-readable 的
# cmdline 可靠。因此启动时统一用绝对脚本路径 `node "$BASE_DIR/server/index.js"`，
# 这里按「argv0 是 node + argv1 是项目内 index.js 的绝对路径」精确匹配；
# 对旧的相对路径启动方式（argv1 = server/index.js）只认 pidfile 里记录的 PID。
server_pids() {
  local p pid recorded args
  recorded="$(cat "$PIDFILE" 2>/dev/null || true)"
  for p in /proc/[0-9]*; do
    pid="${p#/proc/}"
    mapfile -d '' -t args < "$p/cmdline" 2>/dev/null || continue
    [ "${#args[@]}" -ge 2 ] || continue
    case "${args[0]##*/}" in
      node|nodejs) ;;
      *) continue ;;
    esac
    case "${args[1]}" in
      "$BASE_DIR/server/index.js")
        printf '%s\n' "$pid"
        ;;
      server/index.js|*/server/index.js)
        if [ -n "$recorded" ] && [ "$recorded" = "$pid" ]; then
          printf '%s\n' "$pid"
        fi
        ;;
    esac
  done
}

sync_pidfile() {
  local pids first
  pids="$(server_pids)"
  first="$(printf '%s\n' "$pids" | head -n 1)"
  if [ -n "$first" ]; then
    printf '%s\n' "$first" > "$PIDFILE"
  elif [ -f "$PIDFILE" ]; then
    rm -f "$PIDFILE"
  fi
}

rotate_log() {
  local size
  size="$(stat -c%s "$LOG" 2>/dev/null || echo 0)"
  if [ "$size" -gt "$MAX_LOG_BYTES" ]; then
    mv -f "$LOG" "$LOG.1"
  fi
}

start_service() {
  local node_bin newpid i
  if healthy; then
    sync_pidfile
    echo "[serve] 已在运行：$(cat "$PIDFILE" 2>/dev/null || echo '?')（http://127.0.0.1:$PORT）"
    return 0
  fi
  if port_busy; then
    echo "[serve] 端口 $PORT 已被其他进程占用，但健康检查未通过；为免冲突不重复启动。" >&2
    log "port $PORT busy but health check failed; refusing to start duplicate"
    return 1
  fi
  if [ ! -f "$BASE_DIR/server/index.js" ]; then
    echo "[serve] 缺少 server/index.js，无法启动" >&2
    return 1
  fi
  if ! node_bin="$(find_node)"; then
    echo "[serve] 找不到 node（可用 NODE_BIN 指定）" >&2
    log "node not found"
    return 1
  fi
  if [ ! -f "$BASE_DIR/dist/index.html" ]; then
    log "警告：dist/index.html 不存在，请先在项目目录执行 npm run build"
  fi

  rotate_log
  cd "$BASE_DIR" || return 1
  # 绝对脚本路径：cron 拉起的进程读不到 /proc/<pid>/cwd，用绝对路径才能被 server_pids 精确识别。
  # 9>&- 关闭锁文件描述符；否则常驻进程会一直持有 flock，导致后续 start/stop 拿不到锁
  nohup "$node_bin" "$BASE_DIR/server/index.js" >> "$LOG" 2>&1 < /dev/null 9>&- &
  newpid=$!
  printf '%s\n' "$newpid" > "$PIDFILE"
  log "starting: pid=$newpid port=$PORT host=$HOST node=$node_bin"

  for i in $(seq 1 30); do
    sleep 0.5
    if healthy; then
      log "started: pid=$newpid port=$PORT"
      echo "[serve] 已启动：pid=$newpid（http://127.0.0.1:$PORT）"
      return 0
    fi
    if ! kill -0 "$newpid" 2>/dev/null; then
      break
    fi
  done

  log "start failed: health check did not pass (pid=$newpid)"
  echo "[serve] 启动失败：健康检查未通过，详见 $LOG" >&2
  kill "$newpid" 2>/dev/null
  rm -f "$PIDFILE"
  return 1
}

stop_service() {
  local pids p i
  pids="$(server_pids)"
  if [ -z "$pids" ]; then
    rm -f "$PIDFILE"
    echo "[serve] 未在运行"
    return 0
  fi
  for p in $pids; do kill -TERM "$p" 2>/dev/null; done
  for i in $(seq 1 40); do
    sleep 0.25
    [ -z "$(server_pids)" ] && break
  done
  for p in $(server_pids); do kill -KILL "$p" 2>/dev/null; done
  rm -f "$PIDFILE"
  log "stopped: $pids"
  echo "[serve] 已停止"
  return 0
}

watchdog() {
  # /vol1 尚未挂载（开机早期）时直接跳过，等下一轮
  [ -d "$BASE_DIR/server" ] || exit 0
  if healthy; then
    sync_pidfile
    exit 0
  fi
  log "watchdog: health check failed on http://127.0.0.1:$PORT"
  if port_busy && [ -z "$(server_pids)" ]; then
    log "watchdog: port $PORT occupied by other process; skip"
    exit 1
  fi
  if [ -n "$(server_pids)" ]; then
    stop_service >/dev/null 2>&1
  fi
  start_service
}

cron_block() {
  printf '%s\n' "$CRON_BEGIN"
  printf '@reboot sleep 20 && %s start >> %s 2>&1\n' "$BASE_DIR/deploy/serve.sh" "$CRON_LOG"
  printf '*/2 * * * * %s watchdog >> %s 2>&1\n' "$BASE_DIR/deploy/serve.sh" "$CRON_LOG"
  printf '%s\n' "$CRON_END"
}

install_cron() {
  local tmp backup line inside
  tmp="$(mktemp)" || return 1
  backup="$LOG_DIR/crontab.bak.$(date +%Y%m%d-%H%M%S)"
  crontab -l 2>/dev/null > "$backup" || true
  crontab -l 2>/dev/null > "$tmp" || true

  # 去掉旧的本项目块与旧的同路径条目，保证幂等
  awk -v begin="$CRON_BEGIN" -v end="$CRON_END" -v pat="$CRON_PATTERN" '
    $0 == begin { skip=1; next }
    $0 == end { skip=0; next }
    skip == 1 { next }
    index($0, pat) > 0 { next }
    { print }
  ' "$tmp" > "${tmp}.new" || { rm -f "$tmp" "${tmp}.new"; return 1; }
  cron_block >> "${tmp}.new"
  crontab "${tmp}.new" || { echo "[serve] 写入 crontab 失败（备份：$backup）" >&2; rm -f "$tmp" "${tmp}.new"; return 1; }
  rm -f "$tmp" "${tmp}.new"
  echo "[serve] 已写入开机自启 + 看门狗（crontab 备份：$backup）"
}

uninstall_cron() {
  local tmp backup
  tmp="$(mktemp)" || return 1
  backup="$LOG_DIR/crontab.bak.$(date +%Y%m%d-%H%M%S)"
  crontab -l 2>/dev/null > "$backup" || true
  crontab -l 2>/dev/null > "$tmp" || true
  awk -v begin="$CRON_BEGIN" -v end="$CRON_END" -v pat="$CRON_PATTERN" '
    $0 == begin { skip=1; next }
    $0 == end { skip=0; next }
    skip == 1 { next }
    index($0, pat) > 0 { next }
    { print }
  ' "$tmp" > "${tmp}.new" || { rm -f "$tmp" "${tmp}.new"; return 1; }
  crontab "${tmp}.new" || { echo "[serve] 写入 crontab 失败（备份：$backup）" >&2; rm -f "$tmp" "${tmp}.new"; return 1; }
  rm -f "$tmp" "${tmp}.new"
  echo "[serve] 已移除 crontab 自启条目（crontab 备份：$backup）"
}

status_service() {
  local pids pid
  pids="$(server_pids)"
  echo "项目目录 : $BASE_DIR"
  echo "监听地址 : http://$HOST:$PORT （本机 http://127.0.0.1:$PORT）"
  echo "日志文件 : $LOG"
  if healthy; then
    echo "健康检查 : OK"
  else
    echo "健康检查 : 失败（http://127.0.0.1:$PORT/api/health）"
  fi
  if [ -n "$pids" ]; then
    for pid in $pids; do
      echo "运行进程 : pid=$pid 启动于 $(ps -o lstart= -p "$pid" 2>/dev/null | sed 's/^ *//')"
    done
  else
    echo "运行进程 : 无"
  fi
  if crontab -l 2>/dev/null | grep -q "$CRON_BEGIN"; then
    echo "开机自启 : 已安装（crontab：@reboot + */2 看门狗）"
  else
    echo "开机自启 : 未安装（执行 deploy/serve.sh install 安装）"
  fi
}

with_lock() {
  exec 9>"$LOCKFILE"
  if ! flock -w 20 9; then
    echo "[serve] 另一个 serve.sh 正在执行，请稍后再试" >&2
    exit 1
  fi
}

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

cmd="${1:-status}"
case "$cmd" in
  start)
    with_lock
    start_service
    ;;
  stop)
    with_lock
    stop_service
    ;;
  restart)
    with_lock
    stop_service >/dev/null 2>&1
    start_service
    ;;
  status)
    status_service
    ;;
  logs)
    if [ -f "$LOG" ]; then
      tail -n "${2:-80}" "$LOG"
    else
      echo "尚无日志：$LOG"
    fi
    ;;
  watchdog)
    with_lock
    watchdog
    ;;
  install)
    install_cron
    with_lock
    start_service
    ;;
  uninstall)
    uninstall_cron
    ;;
  *)
    usage
    exit 2
    ;;
esac
