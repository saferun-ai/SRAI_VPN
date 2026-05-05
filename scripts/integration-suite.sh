#!/usr/bin/env bash
set -euo pipefail

WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-${WORKSPACE_ROOT}/dispatch_exitnode}"
LOKINET_ROOT="${LOKINET_ROOT:-${WORKSPACE_ROOT}/lokinet}"
LOKINET_BUILD_DIR="${LOKINET_BUILD_DIR:-${LOKINET_ROOT}/build}"

export DISPATCH_EXITNODE_ROOT
export LOKINET_ROOT
export LOKINET_BUILD_DIR
export DISPATCH_AUTH_LMQ_BIN="${DISPATCH_AUTH_LMQ_BIN:-${LOKINET_BUILD_DIR}/daemon/dispatch-exit-auth-lmq}"
export LOKINET_VPN_BIN="${LOKINET_VPN_BIN:-${LOKINET_BUILD_DIR}/daemon/lokinet-vpn}"
export LOKINET_WEBSERVER_BIN="${LOKINET_WEBSERVER_BIN:-${LOKINET_BUILD_DIR}/daemon/lokinet-webserver}"
export LOKINET_RPC_MOCK_BIN="${LOKINET_RPC_MOCK_BIN:-${LOKINET_BUILD_DIR}/daemon/lokinet-rpc-mock}"

exec node "${DISPATCH_EXITNODE_ROOT}/scripts/integration-suite.mjs"
