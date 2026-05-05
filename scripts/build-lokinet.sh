#!/usr/bin/env bash
set -euo pipefail

WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOKINET_ROOT="${LOKINET_ROOT:-${WORKSPACE_ROOT}/lokinet}"
LOKINET_BUILD_DIR="${LOKINET_BUILD_DIR:-${LOKINET_ROOT}/build}"
BUILD_TYPE="${BUILD_TYPE:-RelWithDebInfo}"
BUILD_JOBS="${BUILD_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
EMBED_WEBGUI="${EMBED_WEBGUI:-OFF}"

git -C "${LOKINET_ROOT}" submodule update --init --recursive

cmake \
  -S "${LOKINET_ROOT}" \
  -B "${LOKINET_BUILD_DIR}" \
  -DCMAKE_BUILD_TYPE="${BUILD_TYPE}" \
  -DEMBED_WEBGUI="${EMBED_WEBGUI}"

cmake --build "${LOKINET_BUILD_DIR}" --parallel "${BUILD_JOBS}" --target \
  dispatch-exit-auth-lmq \
  lokinet-vpn \
  lokinet-webserver \
  lokinet-rpc-mock
