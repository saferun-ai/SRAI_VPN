# ExitNode / Client 配置说明

本文档说明如何基于当前仓库中的 `lokinet` 与 `lokinet-webserver` 实现，在一台目标 `Ubuntu 24.04` 机器上运行 `ExitNode`，并在本机运行 `Client`，从而实现类似 VPN 的全局出站效果。

文档内容以当前仓库代码为主，辅以仓库内已有文档结论。

## 目标拓扑

- 目标机器：`Ubuntu 24.04`
  - 运行 `lokinet`
  - 作为 `ExitNode`
  - 对 Lokinet 内部网段做 IPv4 转发和 NAT
- 本机：
  - 运行 `lokinet`
  - 作为 `Client`
  - 将 `0.0.0.0/0` 映射到远端 ExitNode
  - 启用自动路由，形成“像 VPN 一样”的默认出站

## 先说结论

要做成“像 VPN 一样”的效果，必须同时满足两件事：

1. Exit 机器必须配置为 `exit=true`，并且 Linux 层面开启：
   - `net.ipv4.ip_forward=1`
   - `iptables -t nat ... MASQUERADE`
2. Client 机器必须配置出口映射：
   - `exit-node=远端出口地址:0.0.0.0/0`
   - `auto-routing=true`

仅仅在远端启用 `ExitNode` 而不在 Client 上配置 `exit-node`，不会得到 VPN 效果。

## 代码依据

### ExitNode 侧

- 仓库内已有最直接的 Exit 配置说明：
  - `docs/exit-setup.md`
- `lokinet-webserver` 切换到 ExitNode 时，会自动补这些配置：
  - `network.exit=true`
  - `network.keyfile=<default>`
  - `network.ifaddr=10.0.0.1/16`
  - `network.reachable=true`
  - 对应代码：`webserver/src/exit_mode_manager.cpp`
- `lokinet-webserver` 会检查并尝试应用：
  - `/proc/sys/net/ipv4/ip_forward`
  - `iptables -t nat -A POSTROUTING ... MASQUERADE`
  - 对应代码：`webserver/src/exit_mode_manager.cpp`

### Client 侧

- `exit-node`、`exit-auth`、`auto-routing`、`blackhole-routes` 都是正式配置项：
  - 对应代码：`llarp/config/config.cpp`
- Client 只要存在 `exitMap`，路由逻辑就会把默认路由切到 Lokinet 接口：
  - 对应代码：`llarp/router/route_poker.cpp`
- `exit-node=xxx.loki` 和 `exit-auth=xxx.loki:token` 会在启动后解析 LNS 名称并绑定鉴权信息：
  - 对应代码：`llarp/service/endpoint.cpp`

## ExitNode 与 Client 的职责区分

不要混淆以下两个概念：

- `network.exit=true`
  - 表示“我自己是出口节点”
  - 这是 ExitNode 机器使用的配置
- `network.exit-node=xxx.loki:0.0.0.0/0`
  - 表示“我作为客户端，把某个网段流量走远端出口”
  - 这是 Client 机器使用的配置

仓库里的 `contrib/configs/00-exit.ini`：

```ini
[network]
exit-node=exit.loki
```

这不是服务端发布 Exit 的配置，而是 Client 侧“选择远端出口”的示例。

## ExitNode 机器如何配置

### 方案 A：直接编辑 lokinet.ini

最小可用配置：

```ini
[router]
min-connections=8
max-connections=16

[network]
exit=true
reachable=true
keyfile=/var/lib/lokinet/exit.private
ifaddr=10.77.0.1/16
hops=2
paths=8
```

说明：

- `exit=true`
  - 启用出口模式
- `reachable=true`
  - 让客户端能在网络中发现这个出口
- `keyfile`
  - 必须固定，否则重启后地址可能变化
- `ifaddr=10.77.0.1/16`
  - 这是 Exit 侧的 Lokinet TUN 网段
  - 下面 NAT 时对应源网段就是 `10.77.0.0/16`
- `hops=2`
  - 可用，但匿名性低于默认值
  - 若不是实验环境，建议自行评估是否恢复更高 hop 数

### 方案 B：使用 lokinet-webserver 切换到 ExitNode

当前仓库中的 `lokinet-webserver` 已经内置 ExitNode 模式切换和 Linux 出口系统配置。

启动示例：

```bash
sudo ./build/daemon/lokinet-webserver \
  --port 18080 \
  --rpc tcp://127.0.0.1:1190 \
  --user admin \
  --pwd change-me \
  --lokinet-bin ./build/daemon/lokinet \
  run
```

说明：

- 在 Linux 上必须以 root 运行
- 原因是它要操作：
  - `ip_forward`
  - `iptables NAT`
- 如果未显式指定 `--user` / `--pwd`
  - Web 管理界面默认账号为 `admin`
  - 默认密码为 `a1b2c3d4`
  - 对外开放时建议立刻改掉

Web UI 中相关功能：

- 选择节点角色为 `ExitNode`
- 应用 `Exit Node System Setup`
- 指定出口网卡，例如：
  - `eth0`
  - `ens3`
  - `enp1s0`

如果不确定出口网卡，可以先查看默认路由：

```bash
ip route
```

### ExitNode 机器必须做的 Linux 系统配置

仓库内文档 `docs/exit-setup.md` 给出的最小步骤是：

```bash
sudo sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'
sudo iptables -t nat -A POSTROUTING -s 10.77.0.0/16 -o eth0 -j MASQUERADE
```

请根据你自己的 `ifaddr` 修改源网段：

- 如果 `ifaddr=10.77.0.1/16`
  - 源网段应写 `10.77.0.0/16`
- 如果 `ifaddr=10.0.0.1/16`
  - 源网段应写 `10.0.0.0/16`

并根据实际出口网卡修改 `-o eth0`。

### 建议额外做持久化

当前 `lokinet-webserver` 的自动应用逻辑只保证“当前运行时”生效，不负责把 NAT 和内核转发在系统重启后持久保存。

因此在 Ubuntu 24.04 上，建议你额外用自己的系统方案持久化：

- `net.ipv4.ip_forward=1`
- NAT 规则

否则重启后 ExitNode 可能变成“看起来在线，但实际无法转发公网流量”。

## ExitNode 鉴权配置

如果你的 ExitNode 是私有出口，需要客户端提供 token，则建议这样配置。

### 方案 A：静态 token

```ini
[network]
auth=whitelist
auth-static=YOUR_TOKEN
```

### 方案 B：从文件读取 token

```ini
[network]
auth=file
auth-file=/var/lib/lokinet/exit.tokens
auth-file-type=plain
```

例如 `/var/lib/lokinet/exit.tokens` 内容：

```text
YOUR_TOKEN
ANOTHER_TOKEN
```

注意：

- `auth-static` 本身不是独立开关
- 还需要 `auth=whitelist`、`auth=file` 或 `auth=lmq` 之一，才会真正创建鉴权策略
- 否则默认仍可能接受连接

如果你只是实验环境或打算公开提供出口，可以不配 auth。

## Client 机器如何配置

### 最稳妥方式：直接写静态配置

如果你的目标是“全机默认流量都走远端 ExitNode”，推荐直接写 `lokinet.ini`，不要依赖运行时临时点击。

### 场景 1：公开出口，无 token

```ini
[network]
exit-node=your-exit-name.loki:0.0.0.0/0
auto-routing=true
blackhole-routes=true
```

### 场景 2：私有出口，需要 token

```ini
[network]
exit-node=your-exit-name.loki:0.0.0.0/0
exit-auth=your-exit-name.loki:YOUR_TOKEN
auto-routing=true
blackhole-routes=true
```

### 场景 3：出口端按客户端身份白名单放行

如果 ExitNode 端使用的是地址白名单，而不是 token，那么 Client 必须固定自己的地址身份：

```ini
[network]
keyfile=/home/your-user/.lokinet/client.private
exit-node=your-exit-name.loki:0.0.0.0/0
auto-routing=true
blackhole-routes=true
```

### 为什么建议显式写 `0.0.0.0/0`

当前代码里，如果 `exit-node=` 没有显式带 range，默认逻辑会给出 `::/0`。

这对“我要把 IPv4 默认流量全部走远端 ExitNode”的目标并不直观，也不适合当前 Exit 自动化主要处理 IPv4 NAT 的场景。

所以建议明确写：

```ini
exit-node=your-exit-name.loki:0.0.0.0/0
```

这样语义最清楚，也最符合“类似 VPN”的需求。

## Client 侧使用 lokinet-webserver

`lokinet-webserver` 的 “Client Exit Mapping” 区块，作用是：

- 为当前 Client 增加远端出口映射

它不是用来“发布你自己的 ExitNode”的，这一点当前前端界面里也已经写出来了。

如果只是公开出口、没有 token，可以在 Web UI 中：

- 填入远端 `.loki` 地址
- range 写 `0.0.0.0/0`
- 点击 `Add Exit`

## 当前代码里的一个已知限制

如果你通过运行时 RPC / Web UI / `lokinet-vpn --up` 来加出口，并且：

- `exit` 传的是 `.loki` 名字
- 同时还带了 `token`

那么当前 `llarp.exit` 的实现存在一处逻辑问题：在 LNS 名称分支中，会尝试使用未设置的 `exit` 地址对象。

因此当前版本下，推荐这样做：

- 公开出口：
  - 可以用 `lokinet-webserver` UI
  - 也可以用 `lokinet-vpn --up`
- 私有出口且需要 token：
  - 不建议依赖运行时 UI 临时添加
  - 推荐直接写静态配置：
    - `exit-node=...:0.0.0.0/0`
    - `exit-auth=...:TOKEN`
  - 然后重启 `lokinet`

## 推荐的完整配置示例

### ExitNode：Ubuntu 24.04

```ini
[router]
min-connections=8
max-connections=16

[network]
exit=true
reachable=true
keyfile=/var/lib/lokinet/exit.private
ifaddr=10.77.0.1/16
hops=2
paths=8

auth=whitelist
auth-static=MY_PRIVATE_EXIT_TOKEN
```

配套系统命令：

```bash
sudo sysctl -w net.ipv4.ip_forward=1
sudo iptables -t nat -A POSTROUTING -s 10.77.0.0/16 -o eth0 -j MASQUERADE
```

### Client：本机

```ini
[network]
keyfile=/home/your-user/.lokinet/client.private
exit-node=my-private-exit.loki:0.0.0.0/0
exit-auth=my-private-exit.loki:MY_PRIVATE_EXIT_TOKEN
auto-routing=true
blackhole-routes=true
```

## 启动与重启建议

修改完配置后，重启 `lokinet`。

如果你使用的是当前仓库编译出的程序，大致可以这样：

```bash
./build/daemon/lokinet /path/to/lokinet.ini
```

如果你使用 `lokinet-webserver`，可以通过 Web UI 的：

- `save + restart`
- `switch node mode`

来触发重启。

## 如何验证是否已经进入“VPN 模式”

### 在 ExitNode 机器上检查

1. `lokinet` 正常运行
2. `ip_forward` 已开启

```bash
cat /proc/sys/net/ipv4/ip_forward
```

应返回：

```text
1
```

3. NAT 规则存在

```bash
sudo iptables -t nat -S POSTROUTING
```

应能看到类似：

```text
-A POSTROUTING -s 10.77.0.0/16 -o eth0 -j MASQUERADE
```

### 在 Client 机器上检查

1. 查看是否已有出口映射

如果使用 `lokinet-vpn`：

```bash
./build/daemon/lokinet-vpn --status --rpc tcp://127.0.0.1:1190
```

应看到类似：

```text
0.0.0.0/0 via <exit address>
```

2. 检查默认路由是否被接管

当 Client 有出口映射时，`route poker` 会尝试把默认路由切到 Lokinet TUN 接口。

3. 实际访问公网验证

在 Client 上访问公网 IP 查询服务，确认出口 IP 已变成远端 ExitNode 所在机器的公网地址。

## 排障顺序

如果 Client 不能正常通过 ExitNode 上网，按以下顺序检查：

1. ExitNode 是否真的启用了 `exit=true`
2. ExitNode 是否 `reachable=true`
3. ExitNode 的 `keyfile` 是否固定，地址是否未变化
4. Client 是否配置了：
   - `exit-node=...:0.0.0.0/0`
   - 如需要还要有 `exit-auth=...`
5. ExitNode 是否开启了 `ip_forward=1`
6. ExitNode 是否有正确的 NAT 规则
7. NAT 规则中的源网段是否与你的 `ifaddr` 匹配
8. NAT 规则中的出口网卡是否写对
9. Client 与 ExitNode 是否都已经重启并重新建路

## 建议的实际落地方式

如果你现在就要在现有仓库上稳定落地，建议：

- Exit 机器：
  - 用 `lokinet-webserver` 切到 `ExitNode`
  - 再手工确认 `ip_forward` 和 `iptables NAT`
  - 如果是私有出口，加 `auth=whitelist + auth-static=...` 或 `auth=file + auth-file=...`
- Client 机器：
  - 不要只依赖前端临时点击
  - 直接把以下配置写进 `lokinet.ini`：
    - `exit-node=...:0.0.0.0/0`
    - 需要时加 `exit-auth=...:TOKEN`
    - `auto-routing=true`
    - `blackhole-routes=true`

这是当前代码路径中最稳、最可控的方式。

## 参考

仓库内：

- `docs/exit-setup.md`
- `contrib/configs/00-exit.ini`
- `webserver/src/exit_mode_manager.cpp`
- `webserver/src/webserver_app.cpp`
- `webserver/webgui/src/App.tsx`
- `webserver/src/lokinet_webserver.cpp`
- `llarp/config/config.cpp`
- `llarp/service/endpoint.cpp`
- `llarp/router/route_poker.cpp`
- `llarp/rpc/rpc_server.cpp`
- `llarp/handlers/tun.cpp`

官方：

- <https://docs.oxen.io/oxen-docs/products-built-on-oxen/lokinet/exit-nodes>
- <https://github.com/oxen-io/lokinet>
