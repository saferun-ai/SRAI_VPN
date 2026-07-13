# Web Frontend 使用说明

本文档说明 `dispatch_exitnode` 部署后的两个前端入口，分别给 `client` 和 `admin` 使用。

部署服务器 IP：

```text
173.249.195.109
```

访问地址：

- `client` 用户前端: `http://173.249.195.109:4173`
- `admin` 管理前端: `http://173.249.195.109:4273`
- `dispatch_control` API: `http://173.249.195.109:4000`
- `traffic_server` API: `http://173.249.195.109:4201`

## 共同前提

- 需要一个支持 EIP-1193 的钱包，例如 MetaMask
- 需要连接 Base 网络
- 两个前端都不支持匿名访问
- 如果浏览器没有钱包插件，先安装并启用钱包

## Client

`client` 指普通购买用户，主要做三件事：登录、购买套餐、获取订阅链接。

### 使用步骤

1. 打开 `http://173.249.195.109:4173`
2. 点击 `Connect Wallet` 连接钱包
3. 在钱包里切换到 Base 网络
4. 点击登录，签署 SIWE 请求
5. 登录后可以看到：
   - `Marketplace`
   - `Dashboard`
   - `Orders`
6. 在 `Marketplace` 里选择套餐并购买
7. 按钱包提示确认 `approve` 和 `consume` 交易
8. 到 `Orders` 查看订单状态
9. 订单通过链上验证后，到 `Dashboard` 复制 `Subscription URL`
10. 将订阅链接导入客户端的 `lokinet-webserver`

### 导入到 lokinet-webserver

1. 打开客户端机器上的 `lokinet-webserver`
2. 切到 `Client` 模式
3. 进入 `Subscription`
4. 粘贴 `Subscription URL`
5. 点击 `Save URL`
6. 点击 `Sync Now`

### Client 侧常见问题

- 看不到套餐: 先确认已经登录钱包
- 页面提示网络不对: 切换到 Base
- 下单失败: 检查 IVPN 余额和 gas
- 订阅不生效: 再点一次 `Sync Now`，确认订阅链接没有过期

## Admin

`admin` 指管理员或运维用户，主要做套餐、节点、用户和订单管理。

### 使用步骤

1. 打开 `http://173.249.195.109:4273`
2. 使用管理员钱包连接并登录
3. 如果钱包不在白名单里，系统会拒绝进入后台
4. 登录后可以进入这些页面：
   - `Dashboard`
   - `Exit Nodes`
   - `Plans`
   - `Users`
   - `Orders`
   - `Subscriptions`

### 管理功能

- `Dashboard`: 查看用户数、套餐数、ExitNode 数、订阅数和结算概览
- `Plans`: 创建、编辑、启用、停用套餐
- `Exit Nodes`: 注册、修改、禁用 ExitNode
- `Users`: 查看用户钱包和历史数据
- `Orders`: 查看订单状态
- `Subscriptions`: 查看订阅状态

### Admin 侧常见问题

- 进不去后台: 确认钱包地址已经加入 `DISPATCH_ADMIN_WALLETS`
- 页面显示无权限: 当前钱包不是管理员钱包
- 数据没有刷新: 手动刷新页面，或确认后端服务正常

## 备注

- `client` 和 `admin` 是两个独立入口
- 两个前端都通过 `dispatch_control` 提供的接口工作
- 如果部署时改了端口或域名，以 `release.env` 里的配置为准
