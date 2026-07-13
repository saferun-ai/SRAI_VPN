#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
RUN_DIR="${DISPATCH_EXITNODE_ROOT}/.run"

stop_pid_file() {
  local label="$1"
  local pid_file="$2"

  if [[ ! -f "${pid_file}" ]]; then
    echo "${label} not running"
    return 0
  fi

  local pid
  pid="$(cat "${pid_file}")"
  if kill -0 "${pid}" 2>/dev/null; then
    kill "${pid}" 2>/dev/null || true
    for _ in $(seq 1 20); do
      if ! kill -0 "${pid}" 2>/dev/null; then
        break
      fi
      sleep 0.25
    done
    if kill -0 "${pid}" 2>/dev/null; then
      kill -9 "${pid}" 2>/dev/null || true
    fi
    echo "stopped ${label} pid=${pid}"
  else
    echo "${label} pid file existed but process was gone"
  fi

  rm -f "${pid_file}"
}

stop_pid_file "dispatch-exit-auth-lmq" "${RUN_DIR}/dispatch_exit_auth_lmq.pid"
stop_pid_file "dispatch_control" "${RUN_DIR}/dispatch_control.pid"
stop_pid_file "dispatch_api (legacy)" "${RUN_DIR}/dispatch_api.pid"
stop_pid_file "traffic_server" "${RUN_DIR}/traffic_server.pid"
