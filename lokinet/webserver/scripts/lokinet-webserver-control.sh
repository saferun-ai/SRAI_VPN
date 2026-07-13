#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
RELEASE_BIN_DIR="$(cd "${SCRIPT_DIR}/../bin" 2>/dev/null && pwd || true)"

default_binary() {
  local name="$1"
  if [[ -n "${RELEASE_BIN_DIR}" && -x "${RELEASE_BIN_DIR}/${name}" ]]; then
    printf '%s\n' "${RELEASE_BIN_DIR}/${name}"
    return
  fi
  printf '%s\n' "${ROOT_DIR}/build/daemon/${name}"
}

WEBSERVER_BIN="${LOKINET_WEBSERVER_BIN:-$(default_binary lokinet-webserver)}"
LOKINET_BIN="${LOKINET_BIN:-$(default_binary lokinet)}"
CONFIG_PATH="${LOKINET_CONFIG:-/var/lib/lokinet/lokinet.ini}"
PIDFILE="${LOKINET_WEBSERVER_PIDFILE:-/run/lokinet-webserver.pid}"
HOST="${LOKINET_WEBSERVER_HOST:-127.0.0.1}"
PORT="${LOKINET_WEBSERVER_PORT:-18080}"
RPC="${LOKINET_RPC:-tcp://127.0.0.1:1190}"
AUTH_USER="${LOKINET_WEBSERVER_USER:-admin}"
AUTH_PASSWORD="${LOKINET_WEBSERVER_PASSWORD:-a1b2c3d4}"

usage() {
  cat <<EOF
Usage: $(basename "$0") [start|stop|restart|status]

Environment overrides:
  LOKINET_WEBSERVER_BIN       ${WEBSERVER_BIN}
  LOKINET_BIN                 ${LOKINET_BIN}
  LOKINET_CONFIG              ${CONFIG_PATH}
  LOKINET_WEBSERVER_PIDFILE   ${PIDFILE}
  LOKINET_WEBSERVER_HOST      ${HOST}
  LOKINET_WEBSERVER_PORT      ${PORT}
  LOKINET_RPC                 ${RPC}
  LOKINET_WEBSERVER_USER      ${AUTH_USER}
  LOKINET_WEBSERVER_PASSWORD  ${AUTH_PASSWORD}
EOF
}

die() {
  echo "error: $*" >&2
  exit 1
}

require_file() {
  local path="$1"
  local label="$2"
  [[ -f "${path}" ]] || die "${label} not found: ${path}"
}

run_webserver() {
  local command="$1"
  shift || true

  if [[ "$(id -u)" -eq 0 ]]; then
    "${WEBSERVER_BIN}" "$@" "${command}"
  else
    echo "lokinet-webserver requires root on Linux; using sudo for '${command}'."
    sudo "${WEBSERVER_BIN}" "$@" "${command}"
  fi
}

status_webserver() {
  "${WEBSERVER_BIN}" "${WEBSERVER_ARGS[@]}" status
}

start_webserver() {
  run_webserver start "${WEBSERVER_ARGS[@]}"
  echo "lokinet-webserver URL: http://${HOST}:${PORT}"
  echo "Login user: ${AUTH_USER}"
}

stop_webserver() {
  run_webserver stop "${WEBSERVER_ARGS[@]}"
}

restart_webserver() {
  stop_webserver
  start_webserver
}

prompt_running_action() {
  local answer
  echo "lokinet-webserver is already running."
  echo "Choose an action:"
  echo "  [k] keep running"
  echo "  [s] stop"
  echo "  [r] restart"
  read -r -p "Action [k/s/r]: " answer

  case "${answer}" in
    s|S|stop)
      stop_webserver
      ;;
    r|R|restart)
      restart_webserver
      ;;
    ""|k|K|keep)
      echo "Keeping existing lokinet-webserver process."
      ;;
    *)
      die "unknown action: ${answer}"
      ;;
  esac
}

COMMAND="${1:-start}"
case "${COMMAND}" in
  -h|--help|help)
    usage
    exit 0
    ;;
  start|stop|restart|status)
    ;;
  *)
    usage >&2
    die "unknown command: ${COMMAND}"
    ;;
esac

require_file "${WEBSERVER_BIN}" "lokinet-webserver binary"
require_file "${LOKINET_BIN}" "lokinet binary"

WEBSERVER_ARGS=(
  "--host" "${HOST}"
  "--port" "${PORT}"
  "--rpc" "${RPC}"
  "--config" "${CONFIG_PATH}"
  "--lokinet-bin" "${LOKINET_BIN}"
  "--pidfile" "${PIDFILE}"
  "--user" "${AUTH_USER}"
  "--pwd" "${AUTH_PASSWORD}"
)

case "${COMMAND}" in
  status)
    status_webserver
    ;;
  stop)
    stop_webserver
    ;;
  restart)
    restart_webserver
    ;;
  start)
    if status_webserver; then
      prompt_running_action
    else
      start_webserver
    fi
    ;;
esac
