# Dispatch ExitNode Traceability Matrix

Date: `2026-04-13`

Purpose:

- 给后续审查一个固定的“需求到代码”映射
- 避免继续引用已删除的旧 TypeScript 服务路径

Status vocabulary:

- `implemented`
- `partial`
- `missing`
- `blocked-external`

## 1. Wallet Login And Gated User Market

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/apps/web_frontend/src/App.tsx`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/public.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/identity/service.py`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/smoke-api-hardening.mjs`

## 2. Purchase, Settlement, And Subscription Creation

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/commerce/service.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/payments/service.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/store.py`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/integration-suite.mjs`

## 3. Subscription Feed And Exit Candidate List

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/schemas/subscription-feed.json`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/subscriptions/service.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/store.py`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/smoke-webserver-subscription.mjs`

## 4. lokinet-webserver Subscription Import

Status:

- `implemented`

Implementation anchors:

- `webserver/src/webserver_app.cpp`
- `webserver/src/webserver_app.hpp`
- `webserver/webgui/src/api.ts`
- `webserver/webgui/src/App.tsx`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-webserver-subscription.mjs`
- `dispatch_exitnode/scripts/integration-suite.mjs`

## 5. Traffic Accounting And Policy

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_server/routes/internal.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_policy/service.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_policy/repository.py`
- `dispatch_exitnode/schemas/usage-report.json`
- `dispatch_exitnode/schemas/policy-snapshot.json`
- `dispatch_exitnode/schemas/kick-request.json`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/smoke-webserver-managed-exit.mjs`
- `dispatch_exitnode/scripts/integration-suite.mjs`

## 6. ExitNode Enforcement

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/apps/exit_auth_lmq/*`
- `webserver/src/managed_exit_runtime.cpp`
- `webserver/src/webserver_app.cpp`
- `llarp/*`

Verification anchors:

- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/smoke-webserver-managed-exit.mjs`
- `dispatch_exitnode/scripts/integration-suite.mjs`

## 7. Admin Wallet Boundary

Status:

- `implemented`

Implementation anchors:

- `dispatch_exitnode/apps/admin_frontend/src/App.tsx`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/admin.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/admin/service.py`

Verification anchors:

- `dispatch_exitnode/scripts/integration-suite.mjs`
- manual admin login and dashboard validation

## 8. Production Base / IVPN Rollout

Status:

- `blocked-external`

Implementation anchors:

- `dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/payments/service.py`
- `dispatch_exitnode/apps/dispatch_backend_fastapi/.env.example`

External blockers:

- final `BASE_RPC_URL`
- final `IVPN_TOKEN_ADDRESS`
- final `PAYMENT_RECIPIENT_ADDRESS`
- desired `PAYMENT_CONFIRMATIONS`
