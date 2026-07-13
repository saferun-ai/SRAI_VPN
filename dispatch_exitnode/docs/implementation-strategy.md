# Dispatch ExitNode 实现策略

Last updated: `2026-04-13`

本文档描述当前采用的实现策略，而不是历史迁移草案。

## 1. 当前工程拆分

### 一个 Python 工程，两个后端服务

`dispatch_exitnode/apps/dispatch_backend_fastapi` 负责提供：

- `dispatch_control`
- `traffic_server`

这两个服务保持独立部署、独立端口、独立 HTTP 边界，但共享一套 Python 模块代码。

### 两个前端

- `apps/web_frontend`
  - 普通钱包用户入口
- `apps/admin_frontend`
  - 管理员入口

### 外部对等方

- `lokinet-webserver`
- `dispatch-exit-auth-lmq`
- `lokinet`

这些组件不是本目录内的 Python 模块，而是通过协议边界与本目录交互。

## 2. 为什么不是一个大后端

当前选择不是“一个 monolith + 一堆页面”，也不是“每个服务一个仓库”，而是：

- 一个项目内做模块化
- 对外保留清晰服务边界

原因：

- `dispatch_control` 和 `traffic_server` 的职责不同，运行时边界必须保留
- 但用户、订单、订阅、支付、策略这些逻辑又需要共享领域代码
- 一个 Python 工程可以减少重复样板、提高联调效率
- 保留独立 HTTP 边界后，后续仍可单独扩展或拆分部署

## 3. 模块与模块如何沟通

### 同服务内模块

- 直接通过 Python 模块调用
- 例如 `dispatch_control` 内部会组合 `identity`、`catalog`、`commerce`、`payments`、`subscriptions`

### 跨服务

- 一律通过 HTTP/JSON
- `dispatch_control -> traffic_server`
- `lokinet-webserver -> dispatch_control`
- `lokinet-webserver -> traffic_server`
- `dispatch-exit-auth-lmq -> dispatch_control`

### 到 lokinet

- 后端不直接调用 `lokinet` 内部实现
- `lokinet-webserver -> lokinet` 继续通过 OMQ/RPC

## 4. 当前领域模块

- `identity`
  - 钱包 nonce、SIWE 校验、session、角色识别
- `catalog`
  - 套餐定义与查询
- `commerce`
  - 订单准备、订单状态、结算装配
- `payments`
  - `placeholder` 与 `base_erc20_transfer` 支付校验
- `subscriptions`
  - 订阅对象、token、feed、URL 轮换
- `exit_registry`
  - ExitNode 注册表
- `admin`
  - 管理员查询与管理能力
- `traffic_policy`
  - usage、quota、policy、kick

## 5. 如何追加新模块

追加模块时遵守下面规则：

1. 先判断它属于哪个服务边界
2. 若属于 `dispatch_control` 内部领域，就放到 `dispatch_backend_fastapi/<module>`
3. 若属于 `traffic_server` 内部领域，也放到同工程中，但只从 `traffic_server` 入口装配
4. 如果它需要被 `lokinet-webserver` 调用，就先定义清晰的 HTTP/JSON 契约
5. 不要因为调试方便而跨过服务边界直接 import

## 6. 当前非目标

- 不在 `dispatch_exitnode/` 中重写 `lokinet-webserver`
- 不恢复独立 `exit_agent`
- 不开放第三方 ExitNode 自助质押流程
- 不把普通用户前端与管理员前端混成一个入口
