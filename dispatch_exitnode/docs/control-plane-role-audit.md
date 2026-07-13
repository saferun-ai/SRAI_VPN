# Control Plane Role Audit

Last updated: `2026-04-13`

本文档审计当前 `dispatch_exitnode` 控制面的角色模型、访问边界和剩余风险。它只描述当前有效实现，不再引用已删除的 TypeScript 服务目录。

## Scope

- `dispatch_control`
- `traffic_server`
- `web_frontend`
- `admin_frontend`
- `lokinet-webserver`
- `dispatch-exit-auth-lmq`

## Human Roles

### Anonymous visitor

状态：

- 不支持

规则：

- 未登录钱包用户不能查看套餐市场
- 未登录钱包用户不能查看 dashboard、订单、订阅和购买记录

实现锚点：

- [web_frontend](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/web_frontend/src/App.tsx)
- [dispatch_control public routes](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/public.py)

### Wallet user

认证方式：

- MetaMask 或其他 EIP-1193 钱包
- SIWE nonce + message + signature

允许行为：

- 钱包登录
- 查看套餐市场
- 查看个人 dashboard
- 准备订单
- 提交 Base / IVPN 付款
- 查看自己的订单、订阅与订阅 URL
- 旋转订阅 token

实现锚点：

- [public.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/public.py)
- [identity service](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/identity/service.py)
- [web_frontend](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/web_frontend/src/App.tsx)

### Administrator

认证方式：

- 同样使用钱包登录
- 钱包地址必须出现在 `DISPATCH_ADMIN_WALLETS`

允许行为：

- 查看管理员 dashboard
- 管理套餐
- 管理 ExitNode 注册
- 查看用户、订单、订阅状态

实现锚点：

- [admin routes](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/dispatch_control/routes/admin.py)
- [admin service](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/admin/service.py)
- [admin_frontend](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/admin_frontend/src/App.tsx)

## Machine Roles

### `web_frontend`

- 浏览器侧钱包交互
- 只调用 `dispatch_control`

### `admin_frontend`

- 浏览器侧后台管理界面
- 只调用 `dispatch_control /api/admin/*`

### `dispatch_control`

- 钱包 session 权威
- 套餐 / 订单 / 订阅权威
- 订阅 feed 与 `subscription_url` 权威
- `exit_nodes` 注册表权威
- `auth=lmq` token 验证入口

### `traffic_server`

- usage ingest
- quota 聚合
- token 绑定与状态
- policy snapshot
- kick queue

### `lokinet-webserver`

- 客户端订阅导入
- ExitNode 本地注册
- managed-exit runtime

### `dispatch-exit-auth-lmq`

- `auth=lmq` 桥接器
- 调用 `dispatch_control /internal/auth/verify-token`

## Current Flow Matrix

### 用户购买链路

1. 浏览器检测钱包提供者
2. 用户连接钱包
3. `dispatch_control /api/auth/nonce`
4. 钱包签名
5. `dispatch_control /api/auth/verify`
6. 前端解锁套餐市场与个人 dashboard
7. `dispatch_control /api/orders/prepare`
8. `dispatch_control /api/orders/{id}/submit-payment`
9. 订单结算后生成订阅与 token
10. `dispatch_control -> traffic_server /internal/subscriptions/register`
11. 用户获得 `subscription_url`

### ExitNode 运维链路

1. 管理员钱包登录后台
2. `lokinet-webserver` 以 Exit 模式保存 managed-exit 配置
3. `lokinet-webserver -> dispatch_control /internal/exit-nodes/*`
4. `lokinet-webserver -> traffic_server /internal/usage/report`
5. `lokinet-webserver -> traffic_server /internal/policy/*`
6. `lokinet-webserver -> traffic_server /internal/kicks/*`
7. `dispatch-exit-auth-lmq -> dispatch_control /internal/auth/verify-token`

## Residual Risks

### High

1. 如果 `DISPATCH_INTERNAL_SHARED_SECRET` 为空，控制面内部 HTTP 鉴权仍会退化为开发宽松模式。

影响：

- `dispatch_control` 与 `traffic_server` 的内部接口在误配置时可能接受未签名调用

参考：

- [internal_auth.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/common/internal_auth.py)

### Medium

1. 如果 `PAYMENT_MODE=placeholder`，订单会走占位结算，不具备生产链上安全性。

影响：

- 只能用于联调或演示，不可用于正式售卖

参考：

- [payments/service.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/payments/service.py)

2. 如果 `DISPATCH_ADMIN_WALLETS` 未配置，管理员前端将无法建立有效后台权限。

影响：

- 后台功能可构建但不可登录使用

参考：

- [config.py](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/src/dispatch_backend_fastapi/common/config.py)
