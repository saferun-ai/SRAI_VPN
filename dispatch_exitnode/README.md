# Dispatch ExitNode

`dispatch_exitnode/` 是 Saferun 的 Dispatch 控制面子工程。它负责钱包登录、套餐与订单、订阅 feed、ExitNode 注册表、流量策略协同，以及 `auth=lmq` 桥接。

当前目录已经统一到下面这组边界：

- `dispatch_control` 和 `traffic_server` 仍然是两个独立 Web 服务
- 这两个服务现在由一个 Python/FastAPI 工程 `apps/dispatch_backend_fastapi` 提供
- `dispatch-exit-auth-lmq` 仍然是独立二进制
- `lokinet-webserver` 仍然是外部对等方，不在本目录内重写
- `managed-exit runtime` 已并入 `lokinet-webserver`，不再保留独立 `exit_agent`

## 目录

- `apps/dispatch_backend_fastapi`
  Python 后端工程，内部同时提供 `dispatch_control` 与 `traffic_server`
- `apps/web_frontend`
  用户前端，负责钱包登录、套餐市场、订单、订阅、个人 dashboard
- `apps/admin_frontend`
  管理员前端，负责套餐、用户、订阅、ExitNode 管理与后台 dashboard
- `apps/exit_auth_lmq`
  `dispatch-exit-auth-lmq` 的说明与包装；实际二进制位于 `build/daemon/dispatch-exit-auth-lmq`
- `schemas/`
  与 `lokinet-webserver` 协作时复用的 JSON schema 契约层
- `scripts/`
  本地启动、smoke、integration、备份与 bootstrap 入口
- `deploy/systemd/`
  控制面服务的 systemd 示例

## 服务关系

### 用户链路

```text
wallet user
  -> web_frontend
  -> dispatch_control
  -> order / payment / subscription
  -> subscription_url
  -> lokinet-webserver(client mode)
  -> dispatch_control feed
```

### ExitNode 运维链路

```text
admin / operator
  -> admin_frontend
  -> dispatch_control /api/admin/*

lokinet-webserver(exit mode)
  -> dispatch_control /internal/exit-nodes/*
  -> traffic_server /internal/*
  -> lokinet-core RPC

dispatch-exit-auth-lmq
  -> dispatch_control /internal/auth/verify-token

dispatch_control
  -> traffic_server /internal/*
```

## 当前业务规则

- 不支持匿名访问套餐市场；未登录钱包用户直接拒绝
- 浏览器没有 MetaMask 或其他 EIP-1193 钱包时，前端必须提示安装/启用钱包
- 钱包登录成功后，普通用户才可以查看套餐、个人 dashboard、订单、购买记录和订阅 URL
- 购买链路只接受真实 Base / IVPN 链上确认；不再允许 placeholder 或未验证放行出订阅
- 管理员也必须通过钱包登录，管理员身份由 `DISPATCH_ADMIN_WALLETS` 白名单识别
- 管理员与普通用户使用不同前端，普通用户不会看到管理员页面
- 当前只支持自有 ExitNode 运维注册，不开放第三方自助质押接入
- 但 `node_pool_id`、`source`、`owner_wallet` 等字段仍保留，为后续第三方节点接入留接口

## 关键文件

- [dispatch_control public routes](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/public.py)
- [dispatch_control admin routes](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/admin.py)
- [dispatch_control store](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/store.py)
- [traffic_server routes](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/traffic_server/routes/internal.py)
- [payment verification](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/payments/service.py)
- [web_frontend](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/web_frontend/src/App.tsx)
- [admin_frontend](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/admin_frontend/src/App.tsx)
- [lokinet-webserver app](/home/joole/Projects/Saferun/saferun_base_v0.9.14/webserver/src/webserver_app.cpp)
- [managed-exit runtime](/home/joole/Projects/Saferun/saferun_base_v0.9.14/webserver/src/managed_exit_runtime.cpp)

## 推荐阅读顺序

1. [DEVELOPMENT.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/DEVELOPMENT.md)
2. [plan.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/plan.md)
3. [docs/release-checklist.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/release-checklist.md)
4. 用户前端 `apps/web_frontend`
5. 管理员前端 `apps/admin_frontend`
6. 后端 `apps/dispatch_backend_fastapi`
7. `webserver`
8. `dispatch-exit-auth-lmq`
