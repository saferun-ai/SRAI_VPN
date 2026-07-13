# Codex Working Guide

本文件约束 Codex 在当前仓库中的默认协作方式。目标是让修改更小、更稳、更容易验证，而不是生成泛化模板代码。

## 1. 仓库定位

- 本仓库基于 `Lokinet 0.9.14`，主构建系统是 `CMake`，主语言是 `C++20`。
- 根目录 `CMakeLists.txt` 明确要求 **out-of-source build**，默认使用 `build/` 目录。
- 这是一个多模块仓库，不同目录职责清晰，改动前先判断应落在哪一层，不要把逻辑塞进错误目录。

## 2. 主要目录职责

- `llarp/`
  - 核心网络、路由、配置、RPC、DNS、VPN、平台适配等主要实现。
  - 通用逻辑优先放这里，而不是放进可执行程序入口。
- `include/`
  - 对外暴露或较稳定的头文件。
- `daemon/`
  - 可执行入口和目标注册位置。
  - `lokinet`、`lokinet-vpn`、`lokinet-bootstrap`、`lokinet-webserver` 的可执行目标都在这里接线。
  - 新增可执行文件源码后，通常需要同步修改 `daemon/CMakeLists.txt`。
- `webserver/src/`
  - `lokinet-webserver` 后端代码。
  - 当前边界应保持清晰：
    - `http_server_libuv.*` 负责 HTTP/libuv 传输层；
    - `process_supervisor.*` 负责子进程/后台进程管理；
    - `webserver_app.*` 负责路由、RPC 调用、配置读写与接口响应；
    - `lokinet_webserver.cpp` 负责 CLI 入口与启动流程。
- `webserver/webgui/`
  - Web 前端，技术栈是 `React 18 + TypeScript + Vite`。
  - 手改这里的源码，不要手改 `dist/` 产物；需要静态资源更新时运行前端构建。
  - 这是浏览器界面，本身没有独立 CLI 参数；它依赖 `lokinet-webserver` 提供同源 `/api/*` 接口。
- `test/`
  - 主要 C++ 单元测试，核心目标是 `testAll`。
- `gui/`
  - 旧的独立 GUI 工程，构建方式和 `webserver/webgui/` 不同。
  - 如果任务明确是 `lokinet-webserver` 的浏览器界面，不要误改这个目录。
- `external/`
  - 第三方 vendored 依赖，除非任务明确要求升级/修补依赖，否则不要修改。
- `build/`
  - 本地构建产物目录，不要手工编辑，也不要把这里的内容当源码修改。

## 3. 默认工作方式

- 先读相关目录下的 `CMakeLists.txt`、README、入口文件，再开始改代码。
- 优先做 **局部改动**，避免顺手大范围重构。
- 遵循所在文件的既有风格，不要在同一模块内混入另一种命名或组织方式。
- 当前工作区可能是脏的；先看 `git status`，只处理与当前任务相关的文件。
- 不要回滚或覆盖用户已有的未提交修改，除非任务明确要求。
- 不要默认修改 `external/`、`build/`、生成文件、锁文件或二进制产物。

## 4. 构建与验证

### C++ / CMake

首次配置或重新配置时优先使用：

```bash
cmake -S . -B build -DBUILD_DAEMON=ON
```

如果任务涉及测试，使用：

```bash
cmake -S . -B build -DBUILD_DAEMON=ON -DWITH_TESTS=ON
```

如果是缺系统依赖的开发环境，也可考虑：

```bash
cmake -S . -B build -DBUILD_DAEMON=ON -DBUILD_STATIC_DEPS=ON
```

常用构建命令：

```bash
cmake --build build -j"$(nproc)" --target lokinet
cmake --build build -j"$(nproc)" --target lokinet-webserver
cmake --build build -j"$(nproc)" --target testAll
```

说明：

- `lokinet-webserver` 当前只在 `Linux` 或 `Windows` 条件下注册到 `daemon/CMakeLists.txt`。
- 根 `CMakeLists.txt` 要求 `libuv >= 1.28.0`、`libsodium >= 1.0.18`，缺失依赖时优先按仓库现有方式补齐，不要临时改构建逻辑绕过。

### `lokinet` 编译与运行

最常见的开发编译方式：

```bash
cmake -S . -B build -DBUILD_DAEMON=ON
cmake --build build -j"$(nproc)" --target lokinet
```

生成的可执行文件通常位于：

```bash
./build/daemon/lokinet
```

如果需要同时编译 Web 控制面板：

```bash
cmake --build build -j"$(nproc)" --target lokinet lokinet-webserver
```

常见调试/运行方式：

```bash
./build/daemon/lokinet --help
./build/daemon/lokinet --config /path/to/lokinet.ini
./build/daemon/lokinet --generate --config /tmp/lokinet.ini
```

说明：

- `lokinet --generate --config <path>` 很关键，当前 webserver 会用它动态生成配置 schema。
- 如果任务涉及配置编辑、schema、角色切换、INI 默认值，必须意识到前端结构化配置是从这个生成结果推导出来的。
- 新增或修改 `lokinet` CLI 行为时，不仅要改核心实现，还要评估 `webserver_app.cpp` 和前端配置页是否需要同步。

### 单元测试

```bash
cmake --build build --target testAll
./build/test/testAll
```

如果只改了少量模块，至少要保证相关目标成功编译；如果改动影响核心逻辑或公共接口，应补跑 `testAll`。

### Web 前端

```bash
cd webserver/webgui
npm install
npm run build
```

开发调试可用：

```bash
cd webserver/webgui
npm run dev
```

说明：

- 当前 `vite.config.ts` 固定开发地址为 `127.0.0.1:5173`。
- 当前没有配置 `/api` 代理，`npm run dev` 主要用于前端界面开发，不等价于完整联调。
- 做完整联调时，优先使用 `npm run build` 后由 `lokinet-webserver` 从 `webserver/webgui/dist` 提供静态文件。
后端默认从 `webserver/webgui/dist` 提供静态文件；如果页面改了但 `dist/` 未更新，先构建前端再判断后端是否有问题。

### `lokinet-webserver` 启动命令与参数

构建：

```bash
cmake --build build -j"$(nproc)" --target lokinet-webserver
```

帮助：

```bash
./build/daemon/lokinet-webserver --help
```

用法：

```bash
./build/daemon/lokinet-webserver \
  [--port N] \
  [--rpc tcp://127.0.0.1:1190] \
  [--config /path/to/lokinet.ini] \
  [--lokinet-bin /path/to/lokinet] \
  [--pidfile /path/to/lokinet-webserver.pid] \
  [start|stop|status|run]
```

参数说明：

- `--port`
  - Web UI / HTTP 服务监听端口，默认 `18080`。
- `--rpc`
  - Lokinet OMQ RPC 地址，默认 `tcp://127.0.0.1:1190`。
- `--config`
  - Lokinet 配置文件路径，默认使用 `llarp::GetDefaultConfigPath()` 返回值。
- `--lokinet-bin`
  - Lokinet 可执行文件路径，默认 `./build/daemon/lokinet`。
- `--pidfile`
  - `start`/`stop`/`status` 使用的 pid 文件路径，默认由 `ProcessSupervisor::default_pidfile_path("lokinet-webserver.pid")` 生成。

命令说明：

- `run`
  - 前台运行，适合本地调试。
- `start`
  - 后台启动 webserver，并写入 pidfile。
- `stop`
  - 按 pidfile 停止后台 webserver。
- `status`
  - 查看后台 webserver 状态。

常用示例：

```bash
./build/daemon/lokinet-webserver \
  --port 18080 \
  --rpc tcp://127.0.0.1:1190 \
  --lokinet-bin ./build/daemon/lokinet \
  run
```

```bash
./build/daemon/lokinet-webserver \
  --port 18080 \
  --rpc tcp://127.0.0.1:1190 \
  --lokinet-bin ./build/daemon/lokinet \
  start
```

```bash
./build/daemon/lokinet-webserver status
./build/daemon/lokinet-webserver stop
```

补充：

- `--write-pidfile`、`--quiet` 是后台启动流程内部参数，一般不要手动使用。
- Webserver 当前只绑定 `127.0.0.1`，默认访问地址是 `http://127.0.0.1:18080`。

### Web GUI 实际能力与请求参数

说明：

- Web GUI 本身没有独立“启动参数”，它主要消费 `lokinet-webserver` 暴露的 `/api/*` 接口。
- 结构化配置页的字段不是前端硬编码，而是后端通过调用 `lokinet --generate --config <tempfile>` 生成 schema 后返回给前端。
- 当前前端提供 `Client` / `ExitNode` 两种角色切换。
  - 切到 `ExitNode` 时会写入 `[network] exit=true`。
  - 如果配置中已有 `[router] exit`，前端也会同步更新它。
  - 当前前端校验要求 `ExitNode` 至少设置 `[network] keyfile`，并建议设置 `[network] ifaddr`。

核心接口与参数：

- `GET /api/health`
  - 健康检查。
- `GET /api/status`
  - 返回 `rpc_connected` 和 `status`。
- `POST /api/lokinet/start`
  - 可选字段：`config_path`
- `POST /api/lokinet/stop`
  - 无请求字段。
- `GET /api/config`
  - 返回配置文件内容、路径、存在状态。
- `GET /api/config/schema`
  - 支持查询参数 `refresh=1` 或 `refresh=true` 强制刷新 schema。
- `PUT /api/config`
  - 请求体字段：
    - `content`: 完整 INI 文本
    - `restart`: `true/false`
- `GET /api/logs`
  - 返回 webserver 捕获的 lokinet 子进程日志。
- `GET /api/exits`
  - 返回当前 `exitMap`。
- `POST /api/exits`
  - 请求体字段：
    - `exit`: 必填
    - `token`: 可选
    - `range`: 可选
- `DELETE /api/exits`
  - 请求体字段：
    - `range`: 可选

RPC 诊断页对应接口：

- `GET /api/rpc/version`
  - 无参数。
- `GET /api/rpc/get_status`
  - 无参数。
- `POST /api/rpc/logs`
  - 请求体字段：
    - `endpoint`
- `POST /api/rpc/config`
  - 请求体字段：
    - `override`: JSON 对象
    - `reload`: `true/false`
- `POST /api/rpc/dns_query`
  - 请求体字段：
    - `qname`: 必填
    - `qtype`: 可选
    - `endpoint`: 可选
- `POST /api/rpc/lookup_snode`
  - 请求体字段：
    - `snode`: 必填
- `POST /api/rpc/endpoint`
  - 请求体字段：
    - `kill`: 必填，字符串数组
    - `endpoint`: 可选
- `POST /api/rpc/quic_connect`
  - 打开连接时常用字段：
    - `endpoint`
    - `bind`
    - `host`
    - `port`
  - 关闭连接时常用字段：
    - `endpoint`
    - `close`
- `POST /api/rpc/quic_listener`
  - 打开监听时常用字段：
    - `endpoint`
    - `host`
    - `port`
    - `srv-proto`
  - 关闭监听时常用字段：
    - `endpoint`
    - `close`

### 代码格式

仓库已有格式化脚本：

```bash
./contrib/format.sh
./contrib/format.sh verify
```

说明：

- 该脚本主要覆盖 `jni`、`daemon`、`llarp`、`include`、`pybind`。
- `webserver/src/` 当前不在脚本覆盖范围内；修改这里时按现有文件风格保持一致，必要时单独使用 `clang-format`，但不要顺带重排无关代码。

## 5. 修改时的具体约束

- 新增源码文件后，记得同步更新对应 `CMakeLists.txt`，否则不会进入目标构建。
- CLI 参数、默认路径、后台进程行为发生变化时，更新相关 README 或使用说明，尤其是 `webserver/README.md`。
- 如果改的是 `webserver`：
  - 进程管理问题优先收敛在 `process_supervisor.*`；
  - HTTP 层问题优先收敛在 `http_server_libuv.*`；
  - 业务响应、配置、RPC 转发优先落在 `webserver_app.*`；
  - 不要把大段业务逻辑塞回 `lokinet_webserver.cpp`。
- 如果改的是公共核心逻辑：
  - 优先放入 `llarp/` 对应子模块；
  - 评估是否需要补 `test/` 中的覆盖；
  - 避免把平台特定逻辑泄漏到跨平台层。
- 尽量避免无关 rename、批量格式化、文件搬迁，除非任务本身就是重构。

## 6. 提交前检查清单

- 目标文件是否放在正确目录。
- 相关 `CMakeLists.txt` 是否已同步。
- 相关目标是否已成功构建。
- 改动涉及用户可见行为时，README/说明是否同步。
- 改动涉及前端接口时，前后端字段是否一致。
- 改动涉及后台进程、PID 文件、RPC、配置写回时，是否考虑失败路径与超时路径。

## 7. Codex 输出要求

- 回复应优先说明：
  - 改了什么；
  - 为什么这样改；
  - 跑了哪些构建/测试；
  - 还有哪些风险或未验证点。
- 如果因为依赖、平台差异或现有脏工作区导致无法完成验证，要明确说出阻塞点。
- 不要把“建议怎么改”停留在分析层；只要风险可控，应直接落实为代码与文档变更。

## 8. 默认禁区

除非用户明确要求，否则不要主动修改：

- `external/`
- `build/`
- 各类生成产物
- 与当前任务无关的工作区脏文件
- 旧 `gui/` 工程（除非任务明确指定）
