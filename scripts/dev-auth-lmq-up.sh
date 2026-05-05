#!/usr/bin/env bash
set -euo pipefail

WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-${WORKSPACE_ROOT}/dispatch_exitnode}"
export LOKINET_ROOT="${LOKINET_ROOT:-${WORKSPACE_ROOT}/lokinet}"
export LOKINET_BUILD_DIR="${LOKINET_BUILD_DIR:-${LOKINET_ROOT}/build}"
export DISPATCH_AUTH_LMQ_BIN="${DISPATCH_AUTH_LMQ_BIN:-${LOKINET_BUILD_DIR}/daemon/dispatch-exit-auth-lmq}"

exec "${DISPATCH_EXITNODE_ROOT}/scripts/dev-auth-lmq-up.sh"
