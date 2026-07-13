#!/usr/bin/env bash
set -euo pipefail

DISPATCH_EXITNODE_ROOT="${DISPATCH_EXITNODE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
APP_DIR="${DISPATCH_EXITNODE_ROOT}/apps/dispatch_backend_fastapi"
VENV_DIR="${APP_DIR}/.venv"
PYTHON_BIN="${DISPATCH_FASTAPI_PYTHON:-${PYTHON_BIN:-${HOME}/.pyenv/versions/3.13.12/bin/python}}"

if [ ! -x "${PYTHON_BIN}" ]; then
  echo "python interpreter not found: ${PYTHON_BIN}" >&2
  exit 1
fi

if [ ! -d "${VENV_DIR}" ]; then
  "${PYTHON_BIN}" -m venv "${VENV_DIR}"
fi

"${VENV_DIR}/bin/python" -m pip install --upgrade pip >/dev/null
"${VENV_DIR}/bin/python" -m pip install -e "${APP_DIR}"
