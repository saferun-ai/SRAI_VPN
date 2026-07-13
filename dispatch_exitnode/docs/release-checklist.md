# Dispatch ExitNode Release Checklist

Last updated: `2026-04-22`

This checklist reflects the current release shape after removing placeholder payment acceptance and requiring real Base / IVPN verification before issuing subscriptions.

## Services In Scope

- `dispatch_control`
- `traffic_server`
- `dispatch-exit-auth-lmq`
- `lokinet-webserver`
- `web_frontend`
- `admin_frontend`

## Required Runtime Relationships

- `dispatch_control` depends on `traffic_server`
- `dispatch-exit-auth-lmq` depends on `dispatch_control`
- `lokinet-webserver` depends on:
  - `lokinet-core RPC`
  - `dispatch_control`
  - `traffic_server`
- `web_frontend` depends on `dispatch_control`
- `admin_frontend` depends on `dispatch_control`

## Release Preconditions

- `PAYMENT_MODE=base_ivpn_settlement_consume`
- `BASE_RPC_URL` is set to a live Base endpoint
- `IVPN_TOKEN_ADDRESS` is configured
- `IVPN_SETTLEMENT_ADDRESS` is configured
- `PAYMENT_ACCEPT_UNVERIFIED=false`
- `DISPATCH_INTERNAL_SHARED_SECRET` is identical across:
  - `dispatch_control`
  - `traffic_server`
  - `dispatch-exit-auth-lmq`
  - `lokinet-webserver`

## Current Payment Behavior

- Subscriptions are issued only after real on-chain verification succeeds
- `dispatch_control` now runs a background settlement worker
- Orders in `payment_submitted` are retried automatically
- Traffic registration is retried through the same background loop until delivered or failed

## Build Verification

- Python backend:
  - `dispatch_exitnode/apps/dispatch_backend_fastapi/.venv/bin/python -m compileall dispatch_exitnode/apps/dispatch_backend_fastapi/src`
- User frontend:
  - `cd dispatch_exitnode/apps/web_frontend && npm run build`
- lokinet-webserver GUI:
  - `cd webserver/webgui && npm run build`

## Deployment Assets Present

- systemd:
  - `dispatch_exitnode/deploy/systemd/dispatch-exitnode-traffic-server.service`
  - `dispatch_exitnode/deploy/systemd/dispatch-exitnode-dispatch-control.service`
  - `dispatch_exitnode/deploy/systemd/dispatch-exitnode-auth-lmq.service`
  - `dispatch_exitnode/deploy/systemd/lokinet-webserver.service`
- examples:
  - `dispatch_exitnode/examples/control-plane.env.example`
  - `dispatch_exitnode/examples/exitnode.env.example`

## Known Release Notes

- `lokinet-webserver` must run as `root` on Linux
- Current default payment confirmation target is `1`; higher confirmation settings are supported, and the background settlement worker will continue polling
- If the settlement contract itself reverts, no subscription will be issued

