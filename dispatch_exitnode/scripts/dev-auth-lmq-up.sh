#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
if [[ -d "${DISPATCH_EXITNODE_ROOT}/../lokinet" ]]; then
  DEFAULT_LOKINET_ROOT="$(cd "${DISPATCH_EXITNODE_ROOT}/../lokinet" && pwd)"
else
  DEFAULT_LOKINET_ROOT="$(cd "${DISPATCH_EXITNODE_ROOT}/.." && pwd)"
fi
LOKINET_ROOT="${LOKINET_ROOT:-${DEFAULT_LOKINET_ROOT}}"
LOKINET_BUILD_DIR="${LOKINET_BUILD_DIR:-${LOKINET_ROOT}/build}"
DISPATCH_AUTH_LMQ_BIN="${DISPATCH_AUTH_LMQ_BIN:-${LOKINET_BUILD_DIR}/daemon/dispatch-exit-auth-lmq}"
RUN_DIR="${DISPATCH_EXITNODE_ROOT}/.run"
LOG_DIR="${RUN_DIR}/logs"
mkdir -p "${LOG_DIR}"

DISPATCH_PORT="${DISPATCH_PORT:-4000}"
TRAFFIC_PORT="${TRAFFIC_PORT:-4201}"
AUTH_LMQ_LISTEN="${AUTH_LMQ_LISTEN:-tcp://127.0.0.1:5555}"
AUTH_LMQ_METHOD="${AUTH_LMQ_METHOD:-llarp.auth}"
PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-http://127.0.0.1:${DISPATCH_PORT}}"

DISPATCH_CONTROL_DB_PATH="${DISPATCH_CONTROL_DB_PATH:-${DISPATCH_DB_PATH:-${RUN_DIR}/dispatch_control.db}}"
TRAFFIC_DB_PATH="${TRAFFIC_DB_PATH:-${RUN_DIR}/traffic_server.db}"
FASTAPI_ENV_FILE="${DISPATCH_BACKEND_ENV_FILE:-${DISPATCH_EXITNODE_ROOT}/apps/dispatch_backend_fastapi/.env}"

DISPATCH_PID_FILE="${RUN_DIR}/dispatch_control.pid"
TRAFFIC_PID_FILE="${RUN_DIR}/traffic_server.pid"
AUTH_PID_FILE="${RUN_DIR}/dispatch_exit_auth_lmq.pid"

require_file() {
  local file="$1"
  if [[ ! -f "${file}" ]]; then
    echo "missing required file: ${file}" >&2
    exit 1
  fi
}

start_process() {
  local name="$1"
  local pid_file="$2"
  local log_file="$3"
  shift 3

  if [[ -f "${pid_file}" ]]; then
    local existing_pid
    existing_pid="$(cat "${pid_file}")"
    if kill -0 "${existing_pid}" 2>/dev/null; then
      echo "${name} already running with pid ${existing_pid}"
      return 0
    fi
    rm -f "${pid_file}"
  fi

  (
    cd "${DISPATCH_EXITNODE_ROOT}"
    nohup "$@" >"${log_file}" 2>&1 &
    echo $! >"${pid_file}"
  )
  echo "started ${name} pid=$(cat "${pid_file}") log=${log_file}"
}

wait_http() {
  local url="$1"
  local label="$2"
  for _ in $(seq 1 40); do
    if curl -fsS "${url}" >/dev/null 2>&1; then
      echo "${label} ready at ${url}"
      return 0
    fi
    sleep 0.25
  done

  echo "timed out waiting for ${label} at ${url}" >&2
  return 1
}

if [[ ! -x "${DISPATCH_EXITNODE_ROOT}/apps/dispatch_backend_fastapi/.venv/bin/python" ]]; then
  "${DISPATCH_EXITNODE_ROOT}/scripts/setup-fastapi-env.sh"
fi

require_file "${DISPATCH_EXITNODE_ROOT}/scripts/run-dispatch-control-fastapi.sh"
require_file "${DISPATCH_EXITNODE_ROOT}/scripts/run-traffic-server-fastapi.sh"
require_file "${DISPATCH_AUTH_LMQ_BIN}"

start_process \
  "traffic_server" \
  "${TRAFFIC_PID_FILE}" \
  "${LOG_DIR}/traffic_server.log" \
  env PORT="${TRAFFIC_PORT}" \
      TRAFFIC_PORT="${TRAFFIC_PORT}" \
      TRAFFIC_DB_PATH="${TRAFFIC_DB_PATH}" \
      DISPATCH_BACKEND_ENV_FILE="${FASTAPI_ENV_FILE}" \
  "${DISPATCH_EXITNODE_ROOT}/scripts/run-traffic-server-fastapi.sh"

wait_http "http://127.0.0.1:${TRAFFIC_PORT}/health" "traffic_server"

start_process \
  "dispatch_control" \
  "${DISPATCH_PID_FILE}" \
  "${LOG_DIR}/dispatch_control.log" \
  env PORT="${DISPATCH_PORT}" \
      DISPATCH_CONTROL_PORT="${DISPATCH_PORT}" \
      PUBLIC_BASE_URL="${PUBLIC_BASE_URL}" \
      TRAFFIC_SERVER_URL="http://127.0.0.1:${TRAFFIC_PORT}" \
      DISPATCH_CONTROL_DB_PATH="${DISPATCH_CONTROL_DB_PATH}" \
      DISPATCH_DB_PATH="${DISPATCH_CONTROL_DB_PATH}" \
      DISPATCH_BACKEND_ENV_FILE="${FASTAPI_ENV_FILE}" \
  "${DISPATCH_EXITNODE_ROOT}/scripts/run-dispatch-control-fastapi.sh"

wait_http "http://127.0.0.1:${DISPATCH_PORT}/api/health" "dispatch_control"

start_process \
  "dispatch-exit-auth-lmq" \
  "${AUTH_PID_FILE}" \
  "${LOG_DIR}/dispatch-exit-auth-lmq.log" \
  "${DISPATCH_AUTH_LMQ_BIN}" \
  --listen "${AUTH_LMQ_LISTEN}" \
  --method "${AUTH_LMQ_METHOD}" \
  --dispatch-control "http://127.0.0.1:${DISPATCH_PORT}"

sleep 0.5

echo
echo "Dispatch auth=lmq stack is up"
echo "dispatch_control:  http://127.0.0.1:${DISPATCH_PORT}"
echo "traffic_server: http://127.0.0.1:${TRAFFIC_PORT}"
echo "auth_lmq: ${AUTH_LMQ_LISTEN} (${AUTH_LMQ_METHOD})"
echo "logs: ${LOG_DIR}"
