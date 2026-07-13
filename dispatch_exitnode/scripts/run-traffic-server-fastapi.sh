#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
APP_DIR="${DISPATCH_EXITNODE_ROOT}/apps/dispatch_backend_fastapi"
ENV_FILE="${DISPATCH_BACKEND_ENV_FILE:-${APP_DIR}/.env}"

if [[ -z "${TRAFFIC_DB_PATH:-}" && -n "${DATABASE_PATH:-}" ]]; then
  export TRAFFIC_DB_PATH="${DATABASE_PATH}"
fi

export DISPATCH_BACKEND_ENV_FILE="${ENV_FILE}"

read_env_value() {
  local key="$1"
  local file="$2"
  if [[ ! -f "${file}" ]]; then
    return 1
  fi
  awk -F= -v wanted="${key}" '
    $0 ~ "^[[:space:]]*#" { next }
    $1 == wanted {
      value = substr($0, index($0, "=") + 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
      gsub(/^["'"'"']|["'"'"']$/, "", value)
      print value
      exit
    }
  ' "${file}"
}

if [[ ! -x "${APP_DIR}/.venv/bin/python" ]]; then
  "${DISPATCH_EXITNODE_ROOT}/scripts/setup-fastapi-env.sh"
fi

if [[ -n "${TRAFFIC_PORT:-}" ]]; then
  PORT="${TRAFFIC_PORT}"
elif [[ -n "${PORT:-}" ]]; then
  PORT="${PORT}"
else
  PORT="$(read_env_value "TRAFFIC_PORT" "${ENV_FILE}" || true)"
  PORT="${PORT:-4201}"
fi

export PORT

exec "${APP_DIR}/.venv/bin/python" -m uvicorn \
  dispatch_backend_fastapi.traffic_server_app:app \
  --app-dir "${APP_DIR}/src" \
  --host 127.0.0.1 \
  --port "${PORT}"
