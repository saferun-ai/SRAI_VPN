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

AUTH_LMQ_LISTEN="${AUTH_LMQ_LISTEN:-tcp://127.0.0.1:5555}"
AUTH_LMQ_METHOD="${AUTH_LMQ_METHOD:-llarp.auth}"
DISPATCH_CONTROL_URL="${DISPATCH_CONTROL_URL:-${DISPATCH_API_URL:-http://127.0.0.1:${DISPATCH_PORT:-4000}}}"
AUTH_LMQ_TIMEOUT_MS="${AUTH_LMQ_TIMEOUT_MS:-3000}"

if [[ "${AUTH_LMQ_LISTEN}" == ipc://* ]]; then
  SOCKET_PATH="${AUTH_LMQ_LISTEN#ipc://}"
  mkdir -p "$(dirname "${SOCKET_PATH}")"
fi

exec "${DISPATCH_AUTH_LMQ_BIN}" \
  --listen "${AUTH_LMQ_LISTEN}" \
  --method "${AUTH_LMQ_METHOD}" \
  --dispatch-control "${DISPATCH_CONTROL_URL}" \
  --timeout "${AUTH_LMQ_TIMEOUT_MS}"
