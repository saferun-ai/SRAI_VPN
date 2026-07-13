# systemd Examples

这些 unit 文件只覆盖 `dispatch_exitnode` 控制面相关服务：

- `dispatch_control`
- `traffic_server`
- `dispatch-exit-auth-lmq`
- 备份与健康检查 timer

当前不再提供独立 `exit_agent` service，因为 managed-exit runtime 已并入 `lokinet-webserver`。

建议一并安装：

- `lokinet-webserver`

## 安装前

1. 把 `/ABSOLUTE/PATH/TO/saferun_base_v0.9.14` 替换成真实路径
2. 复制环境文件到 `/etc/dispatch_exitnode/`
3. 为 `dispatch_control`、`traffic_server`、`dispatch-exit-auth-lmq`、`lokinet-webserver` 配置同一个 `DISPATCH_INTERNAL_SHARED_SECRET`
4. 单独安装并管理 `lokinet-webserver`
5. 用 `dispatch_exitnode/scripts/setup-fastapi-env.sh` 准备 Python 运行时

本地手动启动 `lokinet-webserver` 时，推荐使用交互式脚本：

```bash
./webserver/scripts/lokinet-webserver-control.sh start
```

脚本会先检查当前状态；如果已经运行，会询问保持、停止或重启。Linux 非 root 用户执行时会自动调用 `sudo`。
脚本默认使用全局配置 `/var/lib/lokinet/lokinet.ini`，与 root/systemd 启动方式一致；如需指定其他配置，设置 `LOKINET_CONFIG=/path/to/lokinet.ini`。

## 建议安装顺序

```bash
sudo install -d /etc/dispatch_exitnode
sudo cp dispatch_exitnode/examples/control-plane.env.example /etc/dispatch_exitnode/control-plane.env
sudo cp dispatch_exitnode/examples/exitnode.env.example /etc/dispatch_exitnode/exitnode.env
sudo cp dispatch_exitnode/deploy/systemd/*.service /etc/systemd/system/
sudo cp dispatch_exitnode/deploy/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lokinet-webserver.service
sudo systemctl enable --now dispatch-exitnode-traffic-server.service
sudo systemctl enable --now dispatch-exitnode-dispatch-control.service
sudo systemctl enable --now dispatch-exitnode-auth-lmq.service
sudo systemctl enable --now dispatch-exitnode-backup.timer
sudo systemctl enable --now dispatch-exitnode-healthcheck.timer
```

## 额外说明

- `dispatch_control` 与 `traffic_server` 现在都由 FastAPI 脚本启动
- 兼容入口 `run-dispatch-control.sh` / `run-traffic-server.sh` 仍然存在，但 systemd 示例直接指向 FastAPI 入口
- ExitNode / client 主机还必须运行自己的 `lokinet-core + lokinet-webserver`
- managed-exit 注册、反注册、runtime 状态都在 `lokinet-webserver` 侧完成
- `lokinet-webserver` 在 Linux 上需要 root 运行，因为它会管理 ExitNode 相关的系统配置
