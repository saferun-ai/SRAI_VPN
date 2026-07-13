# Dispatch ExitNode Development Notes

本文档只描述当前有效的开发结构、运行顺序和调试入口。

## 当前子项目

- `apps/dispatch_backend_fastapi`
  当前唯一后端实现；内部提供 `dispatch_control` 与 `traffic_server`
- `apps/web_frontend`
  用户网站
- `apps/admin_frontend`
  管理员网站
- `apps/exit_auth_lmq`
  `auth=lmq` 桥接说明
- `schemas/`
  共享 schema 契约

说明：

- `dispatch-exit-auth-lmq` 仍然是独立二进制
- `managed-exit runtime` 已迁入 `lokinet-webserver`
- 不再存在独立 `apps/exit_agent`
- 已删除旧的 TypeScript `dispatch_control` 与 `traffic_server` 服务目录

## 本地端口建议

- `dispatch_control`: `4000`
- `traffic_server`: `4201`
- `admin_frontend`: `4273`
- `lokinet-webserver`: `18080`
- `lokinet-core RPC`: `1190`
- `dispatch-exit-auth-lmq`: 常见为 `tcp://127.0.0.1:5556` 或本地 `ipc://`

## 当前开发顺序

### 控制面

1. 启动 `traffic_server`
2. 启动 `dispatch_control`
3. 启动 `web_frontend`
4. 如需后台，再启动 `admin_frontend`
5. 如需 `auth=lmq`，再启动 `dispatch-exit-auth-lmq`

### ExitNode 本地面

1. 启动 `lokinet-core`
2. 启动 `lokinet-webserver`
   ```bash
   ./webserver/scripts/lokinet-webserver-control.sh start
   ```
3. 在 `lokinet-webserver` 中：
   - 客户端模式导入 `subscription_url`
   - 或在 Exit 模式下配置 managed-exit registration

## 数据与配置

### FastAPI `.env`

- 默认读取 `dispatch_exitnode/apps/dispatch_backend_fastapi/.env`
- 可通过 `DISPATCH_BACKEND_ENV_FILE=/abs/path/to/file.env` 覆盖
- 操作系统环境变量优先级高于 `.env`

### SQLite

- 运行脚本默认把数据库放到 `dispatch_exitnode/.run/`
- 本地样例 `.env` 为了隔离调试数据，默认使用：
  - `dispatch_exitnode/.run/dispatch_control_fastapi.db`
  - `dispatch_exitnode/.run/traffic_server_fastapi.db`
- 若仓库中存在旧路径数据库，FastAPI 会优先识别兼容位置并继续读取

### lokinet-webserver 本地状态

- `dispatch_subscription.json`
  客户端订阅导入状态
- `dispatch_managed_exit.json`
  ExitNode 注册配置
- `dispatch_managed_exit_runtime.json`
  managed-exit runtime 累计状态

## 关键脚本

- `dispatch_exitnode/scripts/setup-fastapi-env.sh`
- `dispatch_exitnode/scripts/run-dispatch-control-fastapi.sh`
- `dispatch_exitnode/scripts/run-traffic-server-fastapi.sh`
- `dispatch_exitnode/scripts/run-dispatch-control.sh`
  兼容入口，内部直接转到 FastAPI
- `dispatch_exitnode/scripts/run-traffic-server.sh`
  兼容入口，内部直接转到 FastAPI
- `dispatch_exitnode/scripts/dev-auth-lmq-up.sh`
- `dispatch_exitnode/scripts/dev-auth-lmq-down.sh`
- `dispatch_exitnode/scripts/migrate-dispatch-stack.sh`
  当前用于 schema bootstrap / status，而不是旧 TS migration CLI
- `dispatch_exitnode/scripts/check-dispatch-stack.sh`
- `webserver/scripts/lokinet-webserver-control.sh`
  交互式启动入口；默认使用 `start` 后台启动，启动前先检查状态，非 root 用户会通过 `sudo` 执行需要权限的操作。默认配置文件是全局路径 `/var/lib/lokinet/lokinet.ini`；如需本地开发配置，可用 `LOKINET_CONFIG=/path/to/lokinet.ini` 覆盖
- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
- `dispatch_exitnode/scripts/smoke-webserver-subscription.mjs`
- `dispatch_exitnode/scripts/smoke-webserver-managed-exit.mjs`
- `dispatch_exitnode/scripts/smoke-api-hardening.mjs`
- `dispatch_exitnode/scripts/integration-suite.mjs`

## FastAPI 后端结构

### 应用入口

- [dispatch_control_api.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/apps/dispatch_control_api.py)
- [traffic_server_api.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/apps/traffic_server_api.py)
- [dispatch_control_app.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control_app.py)
- [traffic_server_app.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_server_app.py)

### 领域模块

- `identity`
- `catalog`
- `commerce`
- `payments`
- `subscriptions`
- `exit_registry`
- `admin`
- `traffic_policy`

### 模块通信规则

- 同一服务内部：直接通过 Python 模块调用
- `dispatch_control <-> traffic_server <-> lokinet-webserver`：只走 HTTP/JSON
- `lokinet-webserver <-> lokinet`：只走 OMQ/RPC
- 后端不会直接链接或导入 `lokinet` 内部实现

## 当前访问模型

- 匿名访问者
  - 不支持
  - 未登录不能查看套餐市场和个人数据
- 钱包用户
  - 使用 SIWE 登录
  - 登录后可查看套餐、订单、订阅、个人 dashboard
  - 可发起 Base / IVPN 购买并获得订阅 URL
- 管理员
  - 同样走钱包登录
  - 必须命中 `DISPATCH_ADMIN_WALLETS`
  - 使用独立 `apps/admin_frontend`
  - 可管理套餐、用户、订阅、ExitNode 与后台 dashboard

## 支付说明

- `PAYMENT_MODE=base_erc20_transfer`
  - Python 已实现真实 Base ERC20 转账校验逻辑
  - 需提供 `BASE_RPC_URL`、`IVPN_TOKEN_ADDRESS`、`PAYMENT_RECIPIENT_ADDRESS`
- `PAYMENT_MODE=base_ivpn_settlement_consume`
  - Python 已实现真实 Base Sepolia IVPN settlement `approve + consume` 校验逻辑
  - 需提供 `BASE_RPC_URL`、`IVPN_TOKEN_ADDRESS`、`IVPN_SETTLEMENT_ADDRESS`
  - `dispatch_control` 会后台轮询 `payment_submitted` 订单，直到确认成功或判定失败

## 当前真实职责边界

### dispatch_control

- 钱包 nonce / session
- 套餐与订单
- 订阅与 token
- `subscription_url`
- `exit_nodes` 权威注册表

### traffic_server

- usage ingest
- quota 聚合
- policy snapshot
- kick queue

### lokinet-webserver

- 客户端订阅导入
- ExitNode 本地注册配置
- managed-exit runtime
  - 读 `llarp.exit_sessions`
  - 上报 usage
  - 拉 policy
  - 拉 kick
  - 发 heartbeat

### dispatch-exit-auth-lmq

- 独立进程
- 把 `auth=lmq` 请求转到 `dispatch_control /internal/auth/verify-token`
