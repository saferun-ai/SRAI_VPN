# auth=lmq Rollout

本文档描述当前仓库里已经可落地的 `auth=lmq` 最小部署骨架。

## 1. 组件拆分

控制平面：

- `dispatch_control`
  - 钱包登录
  - 订单与支付确认
  - 订阅与 token 签发
  - `POST /internal/auth/verify-token`
- `traffic_server`
  - 流量累计
  - 配额判定
  - token / subscription 策略状态

节点平面：

- `dispatch-exit-auth-lmq`
  - 接收 Lokinet `auth=lmq`
  - 把 `token_id.token_secret` 转发给 `dispatch_control`
  - 返回 `OKAY / REJECT / PAYME`
- `lokinet-webserver`
  - managed-exit runtime
  - 上报 usage
  - 拉 policy
  - 拉 kick
- `lokinet`
  - 真正的 exit 出口能力

## 2. 当前仓库已有的本地能力

- `dispatch_exitnode/scripts/dev-auth-lmq-up.sh`
  - 本地拉起 `traffic_server + dispatch_control + dispatch-exit-auth-lmq`
- `dispatch_exitnode/scripts/dev-auth-lmq-down.sh`
  - 本地关闭上述进程
- `dispatch_exitnode/scripts/smoke-auth-flow.mjs`
  - 覆盖钱包登录、订单、订阅、`OKAY -> PAYME`
- `dispatch_exitnode/scripts/integration-suite.mjs`
  - 覆盖无密钥 / 有密钥控制面、订阅导入、managed-exit 与 API hardening
- `dispatch_exitnode/scripts/smoke-api-hardening.mjs`
  - 验证 nonce/session/rate limit 清理
- `lokinet-vpn --auth-lmq`
  - 可直接对 `dispatch-exit-auth-lmq` 做黑盒探测

## 3. 最小节点配置

Lokinet 侧至少需要：

```ini
[api]
enabled=true
bind=127.0.0.1:1190

[network]
auth=lmq
auth-lmq=ipc:///var/lib/lokinet/dispatch-auth.sock
auth-lmq-method=llarp.auth
```

参考文件：

- [lokinet-auth-lmq.example.ini](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/examples/lokinet-auth-lmq.example.ini)

## 4. 启动顺序

控制平面：

1. `traffic_server`
2. `dispatch_control`
3. `dispatch-exit-auth-lmq`

节点平面：

1. `lokinet`
2. `lokinet-webserver`

原因：

- `dispatch-exit-auth-lmq` 依赖 `dispatch_control`
- `lokinet-webserver` managed-exit runtime 依赖 `traffic_server`

## 5. 内部鉴权

生产建议：

- 在 `dispatch_control`、`traffic_server`、`dispatch-exit-auth-lmq`、`lokinet-webserver` 上统一设置 `DISPATCH_INTERNAL_SHARED_SECRET`
- 如需调整时钟容忍窗口，设置 `DISPATCH_INTERNAL_AUTH_MAX_SKEW_MS`

签名头：

- `x-dispatch-timestamp`
- `x-dispatch-content-sha256`
- `x-dispatch-signature`

当前覆盖范围：

- `dispatch-exit-auth-lmq -> dispatch_control /internal/auth/verify-token`
- `dispatch_control -> traffic_server /internal/*`
- `lokinet-webserver -> dispatch_control /internal/exit-nodes/*`
- `lokinet-webserver -> traffic_server /internal/*`

## 6. 黑盒联调

如果本地已经启动：

- `dispatch_control` 在 `http://127.0.0.1:4420`
- `traffic_server` 在 `http://127.0.0.1:4421`
- `dispatch-exit-auth-lmq` 在 `tcp://127.0.0.1:5556`

则可以运行：

```bash
DISPATCH_INTERNAL_SHARED_SECRET=replace-with-random-secret \
AUTH_LMQ_URL=tcp://127.0.0.1:5556 \
DISPATCH_CONTROL_URL=http://127.0.0.1:4420 \
TRAFFIC_SERVER_URL=http://127.0.0.1:4421 \
node ./dispatch_exitnode/scripts/smoke-auth-flow.mjs
```

也可以单独探测桥接器：

```bash
./build/daemon/lokinet-vpn \
  --auth-lmq \
  --rpc tcp://127.0.0.1:5556 \
  --token 'tok_xxx.secret_xxx' \
  --json
```

## 7. systemd 骨架

仓库内已提供示例 unit：

- `dispatch_exitnode/deploy/systemd/dispatch-exitnode-traffic-server.service`
- `dispatch_exitnode/deploy/systemd/dispatch-exitnode-dispatch-control.service`
- `dispatch_exitnode/deploy/systemd/dispatch-exitnode-auth-lmq.service`

安装说明：

- [deploy/systemd/README.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/README.md)
