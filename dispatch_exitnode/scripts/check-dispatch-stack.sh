#!/usr/bin/env bash
set -euo pipefail

DISPATCH_CONTROL_URL="${DISPATCH_CONTROL_URL:-${DISPATCH_API_URL:-http://127.0.0.1:${DISPATCH_PORT:-4000}}}"
TRAFFIC_SERVER_URL="${TRAFFIC_SERVER_URL:-http://127.0.0.1:${TRAFFIC_PORT:-4201}}"
LOKINET_WEBSERVER_URL="${LOKINET_WEBSERVER_URL:-}"
LOKINET_WEBSERVER_USER="${LOKINET_WEBSERVER_USER:-admin}"
LOKINET_WEBSERVER_PASSWORD="${LOKINET_WEBSERVER_PASSWORD:-change-me}"
CURL_TIMEOUT_SECONDS="${CURL_TIMEOUT_SECONDS:-5}"

require_command() {
  local name="$1"
  if ! command -v "${name}" >/dev/null 2>&1; then
    echo "missing required command: ${name}" >&2
    exit 1
  fi
}

require_command curl

curl_check() {
  local label="$1"
  local url="$2"
  shift 2

  if curl --fail --silent --show-error --max-time "${CURL_TIMEOUT_SECONDS}" "$@" "${url}" >/dev/null; then
    echo "${label}: ok (${url})"
    return 0
  fi

  echo "${label}: failed (${url})" >&2
  return 1
}

status=0

curl_check "dispatch_control" "${DISPATCH_CONTROL_URL}/api/health" || status=1
curl_check "traffic_server" "${TRAFFIC_SERVER_URL}/health" || status=1

if [[ -n "${LOKINET_WEBSERVER_URL}" ]]; then
  require_command base64
  auth_header="Authorization: Basic $(printf '%s' "${LOKINET_WEBSERVER_USER}:${LOKINET_WEBSERVER_PASSWORD}" | base64 | tr -d '\n')"
  curl_check "lokinet_webserver" "${LOKINET_WEBSERVER_URL}/api/health" -H "${auth_header}" || status=1
else
  echo "lokinet_webserver: skipped"
fi

if [[ "${status}" -eq 0 ]]; then
  echo "overall: ok"
else
  echo "overall: failed" >&2
fi

exit "${status}"
