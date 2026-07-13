# admin_frontend

独立的管理员 Web 前端。

职责：

- 钱包登录后的管理员控制台
- 套餐管理
- ExitNode 注册与禁用
- 用户、订单、订阅、控制面 dashboard 查看

约束：

- 不允许匿名访问
- 不复用用户前端页面
- 只通过 `dispatch_control` 的 `/api/admin/*` 与共享认证接口通信
- 不直接访问 `traffic_server` 或 `lokinet-webserver`

开发：

```bash
cd dispatch_exitnode/apps/admin_frontend
npm install
npm run dev
```

可选环境变量：

- `VITE_DISPATCH_CONTROL_URL`
- `VITE_USER_FRONTEND_URL`
