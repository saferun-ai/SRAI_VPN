#!/usr/bin/env bash
set -euo pipefail

# Download the dependency tarballs used by cmake/StaticBuild.cmake into a local mirror directory.
# Usage: ./contrib/download-static-deps.sh [output_dir]

OUT_DIR="${1:-$PWD/static-deps-mirror}"
mkdir -p "$OUT_DIR"

DOWNLOAD_ROUNDS="${DOWNLOAD_ROUNDS:-3}"
CURL_RETRY_COUNT="${CURL_RETRY_COUNT:-5}"
CURL_RETRY_DELAY="${CURL_RETRY_DELAY:-2}"
CURL_CONNECT_TIMEOUT="${CURL_CONNECT_TIMEOUT:-20}"

log() {
  printf "[%s] %s\n" "$(date +"%H:%M:%S")" "$*"
}

calc_hash() {
  local algo="$1" file="$2"
  case "$algo" in
    SHA256)
      if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$file" | awk '{print tolower($1)}'
      else
        shasum -a 256 "$file" | awk '{print tolower($1)}'
      fi
      ;;
    SHA512)
      if command -v sha512sum >/dev/null 2>&1; then
        sha512sum "$file" | awk '{print tolower($1)}'
      else
        shasum -a 512 "$file" | awk '{print tolower($1)}'
      fi
      ;;
    SHA3_256)
      python3 - "$file" <<'PY'
import hashlib
import pathlib
import sys

p = pathlib.Path(sys.argv[1])
h = hashlib.sha3_256()
with p.open("rb") as f:
    for chunk in iter(lambda: f.read(1024 * 1024), b""):
        h.update(chunk)
print(h.hexdigest())
PY
      ;;
    *)
      echo "Unsupported hash algorithm: $algo" >&2
      return 1
      ;;
  esac
}

verify_file() {
  local file="$1" algo="$2" expected="$3"
  local got
  got="$(calc_hash "$algo" "$file")"
  if [[ "$got" != "${expected,,}" ]]; then
    echo "Hash mismatch for $file" >&2
    echo "  expected (${algo}): ${expected,,}" >&2
    echo "  got      (${algo}): $got" >&2
    return 1
  fi
}

download_one() {
  local filename="$1" algo="$2" expected="$3"
  shift 3
  local target="$OUT_DIR/$filename"

  if [[ -f "$target" ]]; then
    log "Found $filename, verifying..."
    verify_file "$target" "$algo" "$expected"
    log "OK: $filename"
    return 0
  fi

  local tmp="$target.part"
  rm -f "$tmp"

  local ok=0
  local round
  for ((round=1; round<=DOWNLOAD_ROUNDS; round++)); do
    for url in "$@"; do
      log "Downloading $filename (round ${round}/${DOWNLOAD_ROUNDS}) from $url"
      if curl -fL \
          --retry "$CURL_RETRY_COUNT" \
          --retry-all-errors \
          --retry-delay "$CURL_RETRY_DELAY" \
          --connect-timeout "$CURL_CONNECT_TIMEOUT" \
          -o "$tmp" \
          "$url"; then
        verify_file "$tmp" "$algo" "$expected"
        mv "$tmp" "$target"
        log "Saved: $target"
        ok=1
        break 2
      else
        log "Failed: $url"
        rm -f "$tmp"
      fi
    done
  done

  if [[ "$ok" -ne 1 ]]; then
    echo "All mirrors failed for $filename" >&2
    return 1
  fi
}

EXPAT_TAG="R_2_5_0"
SODIUM_VERSION="1.0.18"
ZMQ_VERSION="4.3.4"
LIBUV_VERSION="1.44.2"

# Versions and hashes mirror cmake/StaticBuild.cmake

download_one \
  "openssl-3.0.7.tar.gz" \
  "SHA256" \
  "83049d042a260e696f62406ac5c08bf706fd84383f945cf21bd61e9ed95c396e" \
  "https://www.openssl.org/source/openssl-3.0.7.tar.gz" \
  "https://mirror.openssl-library.org/source/openssl-3.0.7.tar.gz" \
  "https://mirror.viaduck.org/openssl/openssl-3.0.7.tar.gz"

download_one \
  "expat-2.5.0.tar.xz" \
  "SHA512" \
  "2da73b991b7c0c54440485c787e5edeb3567230204e31b3cac1c3a6713ec6f9f1554d3afffc0f8336168dfd5df02db4a69bcf21b4d959723d14162d13ab87516" \
  "https://github.com/libexpat/libexpat/releases/download/${EXPAT_TAG}/expat-2.5.0.tar.xz"

download_one \
  "unbound-1.17.0.tar.gz" \
  "SHA512" \
  "f6b9f279330fb19b5feca09524959940aad8c4e064528aa82b369c726d77e9e8e5ca23f366f6e9edcf2c061b96f482ed7a2c26ac70fc15ae5762b3d7e36a5284" \
  "https://mirror.nju.edu.cn/buildroot/unbound/unbound-1.17.0.tar.gz" \
  "https://mirrors.omnios.org/unbound/unbound-1.17.0.tar.gz" \
  "https://nlnetlabs.nl/downloads/unbound/unbound-1.17.0.tar.gz"

download_one \
  "sqlite-autoconf-3400000.tar.gz" \
  "SHA3_256" \
  "7ee8f02b21edb4489df5082b5cf5b7ef47bcebcdb0e209bf14240db69633c878" \
  "https://www.sqlite.org/2022/sqlite-autoconf-3400000.tar.gz" \
  "https://mirrors.aliyun.com/blfs/conglomeration/sqlite/sqlite-autoconf-3400000.tar.gz"

download_one \
  "libsodium-1.0.18.tar.gz" \
  "SHA512" \
  "17e8638e46d8f6f7d024fe5559eccf2b8baf23e143fadd472a7d29d228b186d86686a5e6920385fe2020729119a5f12f989c3a782afbd05a8db4819bb18666ef" \
  "https://download.libsodium.org/libsodium/releases/libsodium-1.0.18.tar.gz" \
  "https://github.com/jedisct1/libsodium/releases/download/${SODIUM_VERSION}-RELEASE/libsodium-1.0.18.tar.gz"

download_one \
  "zeromq-4.3.4.tar.gz" \
  "SHA512" \
  "e198ef9f82d392754caadd547537666d4fba0afd7d027749b3adae450516bcf284d241d4616cad3cb4ad9af8c10373d456de92dc6d115b037941659f141e7c0e" \
  "https://github.com/zeromq/libzmq/releases/download/v${ZMQ_VERSION}/zeromq-4.3.4.tar.gz"

download_one \
  "libuv-v1.44.2.tar.gz" \
  "SHA512" \
  "91197ff9303112567bbb915bbb88058050e2ad1c048815a3b57c054635d5dc7df458b956089d785475290132236cb0edcfae830f5d749de29a9a3213eeaf0b20" \
  "https://dist.libuv.org/dist/v${LIBUV_VERSION}/libuv-v1.44.2.tar.gz" \
  "https://mirrors.aliyun.com/blfs/11.2/l/libuv-v1.44.2.tar.gz" \
  "https://mirror.fsf.org/dragora/v3/sources/libuv-v1.44.2.tar.gz"

download_one \
  "zlib-1.2.13.tar.xz" \
  "SHA256" \
  "d14c38e313afc35a9a8760dadf26042f51ea0f5d154b0630a31da0540107fb98" \
  "https://zlib.net/zlib-1.2.13.tar.xz" \
  "https://zlib.net/fossils/zlib-1.2.13.tar.xz" \
  "https://distfiles.macports.org/zlib/zlib-1.2.13.tar.xz"

download_one \
  "curl-7.86.0.tar.xz" \
  "SHA512" \
  "18e03a3c00f22125e07bddb18becbf5acdca22baeb7b29f45ef189a5c56f95b2d51247813f7a9a90f04eb051739e9aa7d3a1c5be397bae75d763a2b918d1b656" \
  "https://curl.haxx.se/download/curl-7.86.0.tar.xz" \
  "https://curl.askapache.com/curl-7.86.0.tar.xz"

log "All done. Local mirror: $OUT_DIR"
log "Use with CMake: -DLOCAL_MIRROR=file://$OUT_DIR -DBUILD_STATIC_DEPS=ON -DSTATIC_LINK=ON"
log "Download tuning: DOWNLOAD_ROUNDS=$DOWNLOAD_ROUNDS CURL_RETRY_COUNT=$CURL_RETRY_COUNT CURL_RETRY_DELAY=$CURL_RETRY_DELAY CURL_CONNECT_TIMEOUT=$CURL_CONNECT_TIMEOUT"
