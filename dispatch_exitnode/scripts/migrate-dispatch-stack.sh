#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
ACTION="status"
BACKUP_BEFORE_MIGRATE=0
RUN_DIR="${DISPATCH_EXITNODE_ROOT}/.run"
APP_DIR="${DISPATCH_EXITNODE_ROOT}/apps/dispatch_backend_fastapi"
ENV_FILE="${DISPATCH_BACKEND_ENV_FILE:-${APP_DIR}/.env}"

DISPATCH_CONTROL_DB_PATH="${DISPATCH_CONTROL_DB_PATH:-${DISPATCH_DB_PATH:-${RUN_DIR}/dispatch_control.db}}"
TRAFFIC_DB_PATH="${TRAFFIC_DB_PATH:-${DATABASE_PATH:-${RUN_DIR}/traffic_server.db}}"

usage() {
  cat <<'EOF'
usage: ./scripts/migrate-dispatch-stack.sh <status|migrate> [--backup-before-migrate]

Examples:
  ./scripts/migrate-dispatch-stack.sh status
  ./scripts/migrate-dispatch-stack.sh migrate --backup-before-migrate
EOF
}

if [[ "$#" -gt 0 ]]; then
  ACTION="$1"
  shift
fi

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --backup-before-migrate)
      BACKUP_BEFORE_MIGRATE=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

if [[ "${ACTION}" != "status" && "${ACTION}" != "migrate" ]]; then
  echo "unknown action: ${ACTION}" >&2
  usage >&2
  exit 1
fi

if [[ ! -x "${APP_DIR}/.venv/bin/python" ]]; then
  "${DISPATCH_EXITNODE_ROOT}/scripts/setup-fastapi-env.sh"
fi

if [[ ! -x "${APP_DIR}/.venv/bin/python" ]]; then
  echo "missing python runtime: ${APP_DIR}/.venv/bin/python" >&2
  exit 1
fi

if [[ "${ACTION}" == "migrate" && "${BACKUP_BEFORE_MIGRATE}" -eq 1 ]]; then
  "${DISPATCH_EXITNODE_ROOT}/scripts/backup-dispatch-sqlite.sh"
fi

export DISPATCH_BACKEND_ENV_FILE="${ENV_FILE}"
export DISPATCH_CONTROL_DB_PATH
export DISPATCH_DB_PATH="${DISPATCH_CONTROL_DB_PATH}"
export TRAFFIC_DB_PATH
export DATABASE_PATH="${TRAFFIC_DB_PATH}"

if [[ "${ACTION}" == "status" ]]; then
  echo "== fastapi backend status =="
  echo "env file: ${ENV_FILE}"
  echo "dispatch_control db: ${DISPATCH_CONTROL_DB_PATH}"
  if [[ -f "${DISPATCH_CONTROL_DB_PATH}" ]]; then
    echo "  exists: yes"
  else
    echo "  exists: no"
  fi
  echo "traffic_server db: ${TRAFFIC_DB_PATH}"
  if [[ -f "${TRAFFIC_DB_PATH}" ]]; then
    echo "  exists: yes"
  else
    echo "  exists: no"
  fi
  exit 0
fi

"${APP_DIR}/.venv/bin/python" - <<'PY'
from dispatch_backend_fastapi.dispatch_control.schema import open_dispatch_database, prepare_dispatch_schema
from dispatch_backend_fastapi.traffic_policy.schema import open_traffic_database, prepare_traffic_schema

dispatch_db = open_dispatch_database()
prepare_dispatch_schema(dispatch_db)
dispatch_db.close()

traffic_db = open_traffic_database()
prepare_traffic_schema(traffic_db)
traffic_db.close()
PY

echo "dispatch_control and traffic_server schemas are prepared"
