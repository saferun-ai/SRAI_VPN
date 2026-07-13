# 静态依赖构建指南（BUILD_STATIC_DEPS）

本文总结在本仓库中使用 CMake 进行静态依赖构建的推荐流程。

## 1) 前置依赖（Ubuntu）

```bash
sudo apt update
sudo apt install -y \
  build-essential cmake pkg-config git curl \
  autoconf automake libtool \
  bison flex
```

> `bison/flex` 用于 `unbound` 配置解析器生成；缺失时常见错误为 `yacc: command not found`。

---

## 2) 预下载 BUILD_STATIC_DEPS 依赖包（推荐）

已提供脚本：`contrib/prefetch-static-deps.sh`

默认将所有依赖下载到：`build/static-deps-sources/src`

```bash
./contrib/prefetch-static-deps.sh build
```

---

## 3) 配置与编译（静态依赖）

推荐参数：

```bash
cmake -S . -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_STATIC_DEPS=ON \
  -DSTATIC_LINK=ON \
  -DBUILD_SHARED_LIBS=OFF \
  -DWITH_LTO=OFF

cmake --build build -j"$(nproc)"
```

说明：
- `BUILD_STATIC_DEPS=ON`：下载/构建第三方依赖并静态链接。
- `STATIC_LINK=ON`：与 `BUILD_STATIC_DEPS` 配套，必须启用。
- `BUILD_SHARED_LIBS=OFF`：关闭共享库构建。
- `WITH_LTO=OFF`：规避部分环境下 `libsodium` 的 `cpuid` + LTO 汇编约束编译错误。

---

## 4) `LOCAL_MIRROR` 是否必须？

不是必须。

- 同一个 `build` 目录下，若 `build/static-deps-sources/src` 已有匹配 tarball，构建会复用本地缓存。
- `-DLOCAL_MIRROR=file://...` 主要用于：
  - 强制本地优先（离线/内网更稳）
  - 多个 build 目录共享同一依赖缓存

可选用法：

```bash
cmake -S . -B build \
  -DBUILD_STATIC_DEPS=ON -DSTATIC_LINK=ON -DBUILD_SHARED_LIBS=OFF \
  -DWITH_LTO=OFF \
  -DLOCAL_MIRROR=file://$PWD/build/static-deps-sources/src
```

---

## 5) 常见问题速查

### Q1: zlib 下载 404（`https://zlib.net/zlib-1.2.13.tar.xz`）

原因：上游地址可能失效。可先运行预下载脚本（已包含回退源），或使用本地镜像目录。

### Q2: `/bin/bash: yacc: command not found`

安装：

```bash
sudo apt install -y bison flex
```

### Q3: `libsodium ... impossible constraint in asm`

通常为 LTO 与工具链/汇编约束组合问题。使用：

```bash
-DWITH_LTO=OFF
```

---

## 6) 完整推荐流程（一键复现）

```bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config git curl autoconf automake libtool bison flex

./contrib/prefetch-static-deps.sh build

cmake -S . -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_STATIC_DEPS=ON -DSTATIC_LINK=ON -DBUILD_SHARED_LIBS=OFF \
  -DWITH_LTO=OFF

cmake --build build -j"$(nproc)"
```
