# Dispatch ExitNode Plan

Last updated: `2026-04-13`

Status legend:

- `[x]` completed
- `[-]` in progress
- `[ ]` pending

## Frozen Decisions

- `[x]` `dispatch_control` 与 `traffic_server` 保持独立 Web 服务
- `[x]` `dispatch-exit-auth-lmq` 保持独立二进制
- `[x]` `subscription_url` 导入保留在 `lokinet-webserver`
- `[x]` ExitNode 本地注册入口放在 `lokinet-webserver`
- `[x]` ExitNode 权威注册表落在 `dispatch_control.exit_nodes`
- `[x]` managed-exit runtime 迁入 `lokinet-webserver`
- `[x]` 不再保留独立 `dispatch_exitnode/apps/exit_agent`
- `[x]` 当前只支持自有 ExitNode 运维注册
- `[x]` 继续为未来第三方接入保留 `node_pool_id / source / owner_wallet`

## Workstreams

### 1. Shared Contracts

- `[x]` 定义 `subscription-feed.json`
- `[x]` 定义 `usage-report.json`
- `[x]` 定义 `policy-snapshot.json`
- `[x]` 定义 `kick-request.json`
- `[x]` 定义 `auth-decision.json`

### 2. Control Plane

- `[x]` `web_frontend` 钱包登录、购买、订单、订阅页面
- `[x]` `web_frontend` 改成钱包前置访问，不再开放匿名套餐浏览
- `[x]` `web_frontend` 无钱包时给出安装提示
- `[x]` `admin_frontend` 独立管理员前端
- `[x]` `dispatch_control` 订单、订阅、token、feed API
- `[x]` `dispatch_control` 钱包会话区分 `user / admin`
- `[x]` `dispatch_control` SQLite 持久化
- `[x]` `dispatch_control` live quota overlay
- `[x]` `dispatch_control.exit_nodes` 注册表与内部 API
- `[x]` `dispatch_control /api/admin/*` 管理接口
- `[x]` 套餐定义迁入可管理持久化表

### 3. Traffic Plane

- `[x]` `traffic_server` usage ingest
- `[x]` `traffic_server` quota 累计
- `[x]` `traffic_server` policy snapshot
- `[x]` `traffic_server` kick queue
- `[x]` `traffic_server` token binding lookup

### 4. Client Subscription In Lokinet Webserver

- `[x]` 本地保存 `subscription_url`
- `[x]` 手动 sync
- `[x]` 启动自动 sync
- `[x]` 周期后台 sync
- `[x]` 导入 candidate exit pool
- `[x]` 本地 manual / auto 选择
- `[x]` Web GUI 展示 active exit 与 candidate pool

### 5. Managed Exit In Lokinet Webserver

- `[x]` 新增 `ManagedExitRuntime` C++ runtime
- `[x]` 在 `lokinet-webserver` 中接入 runtime 生命周期
- `[x]` 新增本地 API:
  - `GET /api/exit/managed`
  - `PUT /api/exit/managed`
  - `POST /api/exit/managed/register`
  - `POST /api/exit/managed/unregister`
- `[x]` 在切换节点模式和保存配置后刷新 runtime
- `[x]` Web GUI 增加 managed-exit 配置、注册和 runtime 状态面板
- `[x]` runtime 支持：
  - `llarp.exit_sessions`
  - usage report 上传
  - policy pull
  - kick pull / ack
  - heartbeat

### 6. Auth LMQ

- `[x]` `dispatch-exit-auth-lmq` 独立二进制
- `[x]` `dispatch_control /internal/auth/verify-token`
- `[x]` 与 `traffic_server` 联动做 token 状态判定

### 7. Cleanup

- `[x]` 从顶层设计上移除独立 `exit_agent`
- `[x]` 清理旧 `exit_agent` 代码、脚本、部署引用
- `[x]` 更新 README / DEVELOPMENT / plan / webserver README
- `[x]` 补齐新的 managed-exit smoke / integration 覆盖

### 8. Python / FastAPI Migration

- `[x]` 完成当前角色 / 行为 / 漏洞审计
- `[x]` 为 `dispatch_control` 和 `traffic_server` 建立 FastAPI 迁移骨架
- `[x]` 建立“领域模块 + 应用入口”的 Python 后端结构
- `[x]` 定义模块通信规则与新增模块接入模板
- `[x]` 迁移 `dispatch_control /api/health`
- `[x]` 迁移 `dispatch_control /api/plans`
- `[x]` 迁移 SIWE nonce / verify
- `[-]` 将 `identity` 从共享 store 中拆出 repository 层
- `[x]` 迁移 `dispatch_control` 只读订单 / 订阅 / feed / token-verify / exit-node 注册接口
- `[x]` 将钱包角色识别并入 `identity` 模块
- `[x]` 迁移 order prepare / payment / settlement 逻辑
- `[x]` 迁移 `traffic_server` usage / policy / kick 逻辑
- `[x]` 建立管理员独立前端与管理员 API
- `[x]` FastAPI 支持 `.env` 本地联调
- `[x]` FastAPI 实现 Base `ERC20 Transfer` 支付校验逻辑
- `[ ]` 用 Python 集成测试替换或补齐现有 TS smoke / integration
- `[ ]` 移除 TypeScript 后端参考实现

## Current Focus

1. 明确角色 / 行为 / 漏洞模型，避免带病迁移
2. 以 FastAPI 重建 `dispatch_control` 与 `traffic_server`
3. 保持控制面与本地执行面的职责分离

## Remaining Gaps

- `[ ]` 生产级 Base / `IVPN` 支付最终参数与结算路径
- `[ ]` 第三方 ExitNode / 质押接入业务流程
- `[ ]` 更完整的 managed-exit 端到端自动化覆盖

## Notes

- 当前最重要的架构变化不是“增加一个功能”，而是“明确一条边界”：
  - `dispatch_control` 负责权威控制数据
  - `traffic_server` 负责权威流量策略
  - `lokinet-webserver` 负责本机执行与本地管理界面
- 因此现在阅读代码时，应把 `managed exit` 当作 `lokinet-webserver` 的能力，而不是 `dispatch_exitnode` 目录里某个独立 sidecar 的能力。
