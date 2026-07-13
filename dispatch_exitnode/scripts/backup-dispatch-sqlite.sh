#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DEFAULT_STATE_DIR="${DISPATCH_EXITNODE_ROOT}/.run"
DEFAULT_BACKUP_DIR="${DISPATCH_EXITNODE_ROOT}/.backups"

DISPATCH_CONTROL_DB_PATH="${DISPATCH_CONTROL_DB_PATH:-${DISPATCH_DB_PATH:-${DEFAULT_STATE_DIR}/dispatch_control.db}}"
TRAFFIC_DB_PATH="${TRAFFIC_DB_PATH:-${DEFAULT_STATE_DIR}/traffic_server.db}"
DISPATCH_BACKUP_DIR="${DISPATCH_BACKUP_DIR:-${DEFAULT_BACKUP_DIR}}"
DISPATCH_BACKUP_RETENTION_DAYS="${DISPATCH_BACKUP_RETENTION_DAYS:-7}"
DISPATCH_BACKUP_TIMESTAMP="${DISPATCH_BACKUP_TIMESTAMP:-$(date -u +%Y%m%dT%H%M%SZ)}"

require_file() {
  local path="$1"
  if [[ ! -f "${path}" ]]; then
    echo "missing required database: ${path}" >&2
    exit 1
  fi
}

require_command() {
  local name="$1"
  if ! command -v "${name}" >/dev/null 2>&1; then
    echo "missing required command: ${name}" >&2
    exit 1
  fi
}

backup_sqlite() {
  local source_path="$1"
  local target_path="$2"
  sqlite3 "${source_path}" ".timeout 5000" ".backup '${target_path}'"
}

write_checksums() {
  local output_dir="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    (
      cd "${output_dir}"
      sha256sum dispatch_control.db traffic_server.db >SHA256SUMS
    )
    return
  fi

  if command -v shasum >/dev/null 2>&1; then
    (
      cd "${output_dir}"
      shasum -a 256 dispatch_control.db traffic_server.db >SHASUMS256
    )
  fi
}

cleanup_old_backups() {
  local base_dir="$1"
  local retention_days="$2"

  if ! [[ "${retention_days}" =~ ^[0-9]+$ ]]; then
    echo "invalid DISPATCH_BACKUP_RETENTION_DAYS: ${retention_days}" >&2
    exit 1
  fi

  if [[ "${retention_days}" -le 0 ]]; then
    return
  fi

  find "${base_dir}" -mindepth 1 -maxdepth 1 -type d -mtime +"${retention_days}" -print0 | \
    while IFS= read -r -d '' old_dir; do
      rm -rf "${old_dir}"
      echo "removed old backup: ${old_dir}"
    done
}

require_command sqlite3
require_file "${DISPATCH_CONTROL_DB_PATH}"
require_file "${TRAFFIC_DB_PATH}"

TARGET_DIR="${DISPATCH_BACKUP_DIR}/${DISPATCH_BACKUP_TIMESTAMP}"
mkdir -p "${TARGET_DIR}"

backup_sqlite "${DISPATCH_CONTROL_DB_PATH}" "${TARGET_DIR}/dispatch_control.db"
backup_sqlite "${TRAFFIC_DB_PATH}" "${TARGET_DIR}/traffic_server.db"

cat >"${TARGET_DIR}/manifest.txt" <<EOF
created_at_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)
dispatch_control_db_path=${DISPATCH_CONTROL_DB_PATH}
traffic_db_path=${TRAFFIC_DB_PATH}
backup_dir=${TARGET_DIR}
EOF

write_checksums "${TARGET_DIR}"
cleanup_old_backups "${DISPATCH_BACKUP_DIR}" "${DISPATCH_BACKUP_RETENTION_DAYS}"

echo "backup completed: ${TARGET_DIR}"
