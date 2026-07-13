# Dispatch ExitNode Readiness Audit

Date: `2026-04-13`

Scope:

- Audit current `dispatch_exitnode` structure after consolidating the backend into FastAPI
- Treat final Base / IVPN production chain parameters as an accepted external blocker
- Focus on whether the current requirements are implemented and can be verified

## Verification Baseline

当前建议验证集：

- `python3 -m compileall dispatch_exitnode/apps/dispatch_backend_fastapi/src`
- `npm run build` in `dispatch_exitnode/apps/web_frontend`
- `npm run build` in `dispatch_exitnode/apps/admin_frontend`
- `node dispatch_exitnode/scripts/integration-suite.mjs`

这些检查覆盖：

- 钱包登录与 SIWE
- 套餐读取、订单、订阅
- 控制面内部鉴权
- `auth=lmq`
- `lokinet-webserver` 订阅导入
- `managed-exit runtime`
- API hardening

## Ready

### 用户入口

- 钱包登录是强制前提
- 登录后才能查看套餐市场、订单、订阅和个人 dashboard
- 用户前端与管理员前端分离

### 控制面

- `dispatch_control` 与 `traffic_server` 都已由 FastAPI 提供
- 两个服务仍保持独立 HTTP 边界
- 旧 TypeScript 后端目录已经可以移除，不再是运行依赖

### ExitNode 协同

- `dispatch-exit-auth-lmq` 仍保持独立二进制
- `managed-exit runtime` 已并入 `lokinet-webserver`
- `dispatch_control` 与 `traffic_server` 仍通过协议与 `lokinet-webserver` 协同

### 支付实现

- `placeholder` 联调模式存在
- `base_erc20_transfer` 的真实验证逻辑已经落地

## Accepted External Blockers

### Production Base / IVPN payment rollout

生产切换仍取决于最终配置：

- `BASE_RPC_URL`
- `IVPN_TOKEN_ADDRESS`
- `PAYMENT_RECIPIENT_ADDRESS`
- `PAYMENT_CONFIRMATIONS`

这属于生产参数问题，不是当前代码缺失。

## Residual Risks

### Operational

- 如果 `DISPATCH_INTERNAL_SHARED_SECRET` 未配置，内部 HTTP 鉴权会退化为开发宽松模式
- 如果 `DISPATCH_ADMIN_WALLETS` 未配置，后台无法建立管理员登录
- 如果 `PAYMENT_MODE` 仍为 `placeholder`，不能用于真实售卖
