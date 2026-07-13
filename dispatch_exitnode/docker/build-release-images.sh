#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "${SCRIPT_DIR}/.." && pwd)}"
RELEASE_DIR="${SCRIPT_DIR}/release-artifacts"
OUT_FILE="${1:-${RELEASE_DIR}/saferun-dispatch-exitnode-images.tar.gz}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not installed or not in PATH" >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "docker compose plugin is not available" >&2
  exit 1
fi

if [[ ! -f "${DISPATCH_EXITNODE_ROOT}/build/web_frontend/index.html" ]]; then
  echo "missing build/web_frontend; run npm run build in apps/web_frontend first" >&2
  exit 1
fi

if [[ ! -f "${DISPATCH_EXITNODE_ROOT}/build/admin_frontend/index.html" ]]; then
  echo "missing build/admin_frontend; run npm run build in apps/admin_frontend first" >&2
  exit 1
fi

cd "${SCRIPT_DIR}"
mkdir -p "$(dirname "${OUT_FILE}")"

if [[ ! -f release.env ]]; then
  cp release.env.example release.env
  echo "created ${SCRIPT_DIR}/release.env from release.env.example; edit it before production deployment" >&2
fi

docker compose --env-file release.env build

tmp_tar="${OUT_FILE%.gz}"
if [[ "${tmp_tar}" == "${OUT_FILE}" ]]; then
  tmp_tar="${OUT_FILE}.tar"
fi

docker save \
  saferun-dispatch-control:release \
  saferun-traffic-server:release \
  saferun-dispatch-user-frontend:release \
  saferun-dispatch-admin-frontend:release \
  -o "${tmp_tar}"

gzip -f "${tmp_tar}"
echo "wrote ${tmp_tar}.gz"
