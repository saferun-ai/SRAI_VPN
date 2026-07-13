#!/usr/bin/env bash
set -euo pipefail

# Pre-download BUILD_STATIC_DEPS archives into the default CMake download cache path:
#   <build_dir>/static-deps-sources/src
#
# Usage:
#   ./contrib/prefetch-static-deps.sh [build_dir]
# Example:
#   ./contrib/prefetch-static-deps.sh build

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="${1:-$ROOT_DIR/build}"
OUT_DIR="$BUILD_DIR/static-deps-sources/src"

mkdir -p "$OUT_DIR"

"$ROOT_DIR/contrib/download-static-deps.sh" "$OUT_DIR"

echo
echo "Done. Prefetched static deps into: $OUT_DIR"
echo ""
echo "Recommended CMake configure (offline/local-first):"
echo "  cmake -S $ROOT_DIR -B $BUILD_DIR \\
    -DBUILD_STATIC_DEPS=ON -DSTATIC_LINK=ON -DBUILD_SHARED_LIBS=OFF \\
    -DLOCAL_MIRROR=file://$OUT_DIR"
