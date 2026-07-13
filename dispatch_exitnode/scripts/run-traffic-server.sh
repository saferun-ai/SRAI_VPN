#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

if [[ -z "${TRAFFIC_DB_PATH:-}" && -n "${DATABASE_PATH:-}" ]]; then
  export TRAFFIC_DB_PATH="${DATABASE_PATH}"
fi

exec "${DISPATCH_EXITNODE_ROOT}/scripts/run-traffic-server-fastapi.sh"
