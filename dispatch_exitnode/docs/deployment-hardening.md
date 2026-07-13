# Dispatch ExitNode Deployment Hardening

本文档面向当前架构下的运维与发布流程。

## 1. 当前服务面

控制平面：

- `traffic_server`
- `dispatch_control`

节点平面：

- `dispatch-exit-auth-lmq`
- `lokinet-webserver`
- `lokinet`

当前版本里，最关键的持久化状态在两个 SQLite 数据库：

- `dispatch_control.db`
  - 钱包 nonce
  - 钱包 session
  - 订单
  - 订阅
  - token
- `traffic_server.db`
  - usage report
  - quota 聚合
  - token 归属
  - kick directive

## 2. 建议目录

```text
/etc/dispatch_exitnode/
  control-plane.env
  exitnode.env

/var/lib/dispatch_exitnode/
  dispatch_control.db
  traffic_server.db

/var/backups/dispatch_exitnode/
  20260413T010203Z/
    dispatch_control.db
    traffic_server.db
    SHA256SUMS
    manifest.txt
```

## 3. 权限与用户

建议：

- 服务用户使用单独账号，例如 `lokinet`
- `/etc/dispatch_exitnode/*.env` 权限设为 `0600`
- `/var/lib/dispatch_exitnode` 归服务用户可写
- `/var/backups/dispatch_exitnode` 归备份执行用户可写

## 4. 配置约定

控制平面：

- `DISPATCH_CONTROL_DB_PATH`
- `TRAFFIC_DB_PATH`
- `PUBLIC_BASE_URL`
- `TRAFFIC_SERVER_URL`
- `DISPATCH_INTERNAL_SHARED_SECRET`

节点平面：

- `DISPATCH_CONTROL_URL`
- `TRAFFIC_SERVER_URL`
- `AUTH_LMQ_LISTEN`
- `AUTH_LMQ_METHOD`
- `DISPATCH_INTERNAL_SHARED_SECRET`

生产注意：

- `dispatch_control`
- `traffic_server`
- `dispatch-exit-auth-lmq`
- `lokinet-webserver`

这四个组件必须共享同一个 `DISPATCH_INTERNAL_SHARED_SECRET`。

## 5. 启动顺序

推荐顺序：

1. `traffic_server`
2. `dispatch_control`
3. `dispatch-exit-auth-lmq`
4. `lokinet`
5. `lokinet-webserver`

## 6. SQLite 备份

仓库已提供在线备份脚本：

- [backup-dispatch-sqlite.sh](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/backup-dispatch-sqlite.sh)
- [dispatch-exitnode-backup.service](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/dispatch-exitnode-backup.service)
- [dispatch-exitnode-backup.timer](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/dispatch-exitnode-backup.timer)

手工执行：

```bash
DISPATCH_CONTROL_DB_PATH=/var/lib/dispatch_exitnode/dispatch_control.db \
TRAFFIC_DB_PATH=/var/lib/dispatch_exitnode/traffic_server.db \
DISPATCH_BACKUP_DIR=/var/backups/dispatch_exitnode \
DISPATCH_BACKUP_RETENTION_DAYS=7 \
./dispatch_exitnode/scripts/backup-dispatch-sqlite.sh
```

## 7. SQLite 恢复

恢复步骤：

1. 停止 `dispatch-exitnode-auth-lmq.service`
2. 停止 `dispatch-exitnode-dispatch-control.service`
3. 停止 `dispatch-exitnode-traffic-server.service`
4. 恢复两个数据库
5. 重新启动控制面
6. 运行健康检查

## 8. Schema Bootstrap

旧 TypeScript `dist/migrate.js` CLI 已不再使用。

当前使用：

- `dispatch_exitnode/scripts/migrate-dispatch-stack.sh status`
- `dispatch_exitnode/scripts/migrate-dispatch-stack.sh migrate`

它们会基于 FastAPI 的 schema 函数做状态检查和表结构准备。

## 9. 健康检查

仓库已提供基础检查脚本：

- [check-dispatch-stack.sh](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/check-dispatch-stack.sh)
- [dispatch-exitnode-healthcheck.service](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/dispatch-exitnode-healthcheck.service)
- [dispatch-exitnode-healthcheck.timer](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/dispatch-exitnode-healthcheck.timer)

默认检查：

- `dispatch_control /api/health`
- `traffic_server /health`
- 可选 `lokinet-webserver /api/health`
