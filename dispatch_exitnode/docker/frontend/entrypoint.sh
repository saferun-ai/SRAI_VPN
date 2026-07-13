#!/bin/sh
set -eu

: "${DISPATCH_CONTROL_URL:=http://127.0.0.1:4000}"
: "${DISPATCH_API_URL:=${DISPATCH_CONTROL_URL}}"
: "${USER_FRONTEND_URL:=http://127.0.0.1:4173}"
: "${ADMIN_FRONTEND_URL:=http://127.0.0.1:4273}"

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

cat > /usr/share/nginx/html/runtime-config.js <<EOF
window.__SAFERUN_CONFIG__ = {
  dispatchControlUrl: "$(json_escape "${DISPATCH_CONTROL_URL}")",
  dispatchApiUrl: "$(json_escape "${DISPATCH_API_URL}")",
  userFrontendUrl: "$(json_escape "${USER_FRONTEND_URL}")",
  adminFrontendUrl: "$(json_escape "${ADMIN_FRONTEND_URL}")"
};
EOF

exec "$@"

