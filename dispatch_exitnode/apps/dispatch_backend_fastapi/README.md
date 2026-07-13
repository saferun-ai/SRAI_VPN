# dispatch_backend_fastapi

`dispatch_backend_fastapi` 是 `dispatch_exitnode` 当前有效的 Python 后端工程。

它在一个代码库中提供两个独立 Web 服务：

- `dispatch_control`
- `traffic_server`

## 设计约束

- 保持 `dispatch_control` 和 `traffic_server` 的外部 HTTP 路径稳定
- 保持与 `lokinet-webserver` 的协议边界是 HTTP/JSON
- 不把 `lokinet` 内部实现导入到 Python 后端
- `lokinet-webserver -> lokinet` 继续保持 OMQ/RPC
- 内部 HMAC 鉴权在非开发环境必须开启
- 人类角色与机器角色分离建模

## 模块布局

- 领域模块
  - `identity`
  - `catalog`
  - `commerce`
  - `payments`
  - `subscriptions`
  - `exit_registry`
  - `admin`
  - `traffic_policy`
- 应用装配
  - [dispatch_control_api.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/apps/dispatch_control_api.py)
  - [traffic_server_api.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/apps/traffic_server_api.py)
- 稳定入口包装
  - [dispatch_control_app.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control_app.py)
  - [traffic_server_app.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_server_app.py)

相关文档：

- [module-architecture.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/docs/module-architecture.md)
- [module-communication.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/docs/module-communication.md)

## 本地运行

```bash
cd dispatch_exitnode/apps/dispatch_backend_fastapi
cp .env.example .env
../../scripts/setup-fastapi-env.sh
../../scripts/run-traffic-server-fastapi.sh
../../scripts/run-dispatch-control-fastapi.sh
```

兼容入口：

- `dispatch_exitnode/scripts/run-dispatch-control.sh`
- `dispatch_exitnode/scripts/run-traffic-server.sh`

这两个脚本现在都会直接转发到 FastAPI 版本。

## `.env` 与运行时

- 默认自动加载 `dispatch_exitnode/apps/dispatch_backend_fastapi/.env`
- 可通过 `DISPATCH_BACKEND_ENV_FILE` 指定其他 env 文件
- 现有 shell 环境变量优先于 `.env`
- 本地虚拟环境路径：`dispatch_exitnode/apps/dispatch_backend_fastapi/.venv`

## 当前后端覆盖范围

### dispatch_control

- `/api/health`
- `/metrics`
- `/api/auth/nonce`
- `/api/auth/verify`
- `/api/plans`
- `/api/orders/prepare`
- `/api/orders/{id}/submit-payment`
- `/api/orders`
- `/api/orders/{id}`
- `/api/subscriptions`
- `/api/subscriptions/{id}`
- `/api/subscriptions/{id}/feed`
- `/api/subscriptions/{id}/rotate-token`
- `/api/admin/session`
- `/api/admin/dashboard`
- `/api/admin/users*`
- `/api/admin/orders`
- `/api/admin/subscriptions`
- `/api/admin/exit-nodes*`
- `/api/admin/plans*`
- `/internal/subscriptions/{id}/registration`
- `/internal/exit-nodes*`
- `/internal/auth/verify-token`

### traffic_server

- `/health`
- `/api/health`
- `/metrics`
- `/api/metrics`
- `/internal/usage/report`
- `/internal/subscriptions/register`
- `/internal/policy/{subscriptionId}`
- `/internal/subscriptions/{subscriptionId}/state`
- `/internal/subscriptions/state`
- `/internal/auth/token/{subscriptionId}/{tokenId}`
- `/internal/tokens/{tokenId}/binding`
- `/internal/kicks/enqueue`
- `/internal/kicks/pull/{exitNodeId}`
- `/internal/kicks/ack`

## 支付模式

- `base_erc20_transfer`
  - 已实现真实 Base ERC20 转账验证
  - 包括 receipt / tx / block / sender / confirmation / time-window / Transfer log 校验
  - 需要 `.env` 中提供真实链上参数
  - 可用 `BASE_CHAIN_ID` 指定 Base 主网或测试网链 ID
- `base_ivpn_settlement_consume`
  - 已实现真实 Base / IVPN settlement `approve + consume` 校验
  - 只有链上校验成功并达到确认数后，才会创建 subscription 并向 `traffic_server` 注册
  - `dispatch_control` 启动后会后台轮询 `payment_submitted` 订单，继续完成真实结算与 traffic 注册

当前推荐把 Base / IVPN 参数集中放在 `.env`：

- `PAYMENT_NETWORK`
- `BASE_RPC_URL`
- `BASE_CHAIN_ID`
- `SIWE_CHAIN_ID`
- `IVPN_TOKEN_SYMBOL`
- `IVPN_TOKEN_ADDRESS`
- `IVPN_SETTLEMENT_ADDRESS`
- `PAYMENT_RECIPIENT_ADDRESS`
- `IVPN_TOKEN_DECIMALS`

按 `dispatch_exitnode/docs/IVPN` 当前文档基线，`base-test` 默认为：

- `BASE_CHAIN_ID=84532`
- `SIWE_CHAIN_ID=84532`
- `BASE_RPC_URL=https://sepolia.base.org`
- `IVPN_TOKEN_DECIMALS=6`
- `IVPN_TOKEN_ADDRESS=0x2e50fC68a0666b5d044d158461fB5f4A531Da18E`
- `IVPN_SETTLEMENT_ADDRESS=0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf`

## 角色模型

- `user`
  - 钱包登录后的普通用户
  - 登录后可查看套餐、订单、订阅和个人 dashboard
- `admin`
  - 命中 `DISPATCH_ADMIN_WALLETS` 的钱包用户
  - 使用单独的 `apps/admin_frontend`
  - 可管理套餐、用户、订阅与 ExitNode
