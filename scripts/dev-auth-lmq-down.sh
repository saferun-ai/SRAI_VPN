#!/usr/bin/env bash
set -euo pipefail

WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-${WORKSPACE_ROOT}/dispatch_exitnode}"

exec "${DISPATCH_EXITNODE_ROOT}/scripts/dev-auth-lmq-down.sh"
