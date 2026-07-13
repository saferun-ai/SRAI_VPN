# Lokinet Webserver

`lokinet-webserver` 现在承担两类本地控制面能力：

- 客户端导入 `subscription_url`
- 本机作为 ExitNode 时的 managed-exit 注册与 runtime

它不是 Dispatch 控制面的替代物，而是本机执行面。

## Build

From repository root:

```bash
cmake -S . -B build -DBUILD_DAEMON=ON
cmake --build build -j"$(nproc)" --target lokinet-webserver
```

前端单独构建：

```bash
cd webserver/webgui
npm install
npm run build
```

## Run

```bash
./build/daemon/lokinet-webserver \
  --host 127.0.0.1 \
  --port 18080 \
  --rpc tcp://127.0.0.1:1190 \
  --user admin \
  --pwd change-me \
  --lokinet-bin ./build/daemon/lokinet \
  run
```

打开：

```text
http://127.0.0.1:18080
```

## 本地状态文件

默认与 `--config` 同目录：

- `dispatch_subscription.json`
  客户端订阅导入状态
- `dispatch_managed_exit.json`
  ExitNode 注册配置
- `dispatch_managed_exit_runtime.json`
  managed-exit runtime 的累计状态

## 两组本地 API

### Client Subscription

- `GET /api/dispatch/subscription`
- `PUT /api/dispatch/subscription`
- `POST /api/dispatch/subscription/sync`
- `PUT /api/dispatch/subscription/selection`

### Managed Exit

- `GET /api/exit/managed`
- `PUT /api/exit/managed`
- `POST /api/exit/managed/register`
- `POST /api/exit/managed/unregister`

说明：

- 注册入口在这里
- 权威节点注册表在 `dispatch_control /internal/exit-nodes/*`
- runtime 在这里本地执行

## Managed Exit Runtime

`ManagedExitRuntime` 由 `lokinet-webserver` 进程内线程执行，负责：

- 读取 `llarp.exit_sessions`
- 解析 `token_id -> subscription_id / wallet_address`
- 上传 usage 到 `traffic_server`
- 拉取 policy snapshot
- 拉取并确认 kick directives
- 向 `dispatch_control` 发送 heartbeat

不再存在独立 `exit_agent` 二进制来执行这些动作。

## Environment Variables

- `DISPATCH_INTERNAL_SHARED_SECRET`
  内部 HMAC 密钥。与 `dispatch_control`、`traffic_server`、`dispatch-exit-auth-lmq` 保持一致
- `DISPATCH_MANAGED_EXIT_POLL_INTERVAL_MS`
  runtime 轮询周期
- `DISPATCH_MANAGED_EXIT_KICK_PULL_LIMIT`
  单次 kick pull 上限
- `LOKINET_WEBSERVER_DISPATCH_SYNC_STARTUP_DELAY_MS`
  客户端订阅后台同步启动延迟
- `LOKINET_WEBSERVER_DISPATCH_SYNC_INTERVAL_MS`
  客户端订阅后台同步周期

## Notes

- `start` / `stop` / `status` 仍由 `lokinet-webserver` 自己处理
- 本地 GUI 只暴露注册与状态，不暴露内部 `/api/managed-exit/*` 运维桥接口给终端用户
- ExitNode 是否进入全局节点池，最终仍以 `dispatch_control.exit_nodes` 为准
