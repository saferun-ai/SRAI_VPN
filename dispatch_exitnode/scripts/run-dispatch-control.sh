#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

if [[ -z "${DISPATCH_CONTROL_PORT:-}" && -n "${DISPATCH_PORT:-}" ]]; then
  export DISPATCH_CONTROL_PORT="${DISPATCH_PORT}"
fi

exec "${DISPATCH_EXITNODE_ROOT}/scripts/run-dispatch-control-fastapi.sh"
