#!/bin/bash
# Builds MAME (Neo Geo driver only) to WebAssembly for the in-browser test bench.
# Output: ntmneo.js + ntmneo.wasm in $BUILD/mame. No game or BIOS data is involved.
# Usage: tools/emu/build-mame-wasm.sh [build-dir]   (default local/emu/build)
set -euo pipefail
BUILD=${1:-local/emu/build}
EMSDK=${EMSDK_DIR:-$HOME/.local/opt/emsdk}
EMVER=3.1.74          # MAME docs require >= 3.1.35; 3.1.74 is what we tested
MAMETAG=mame0285
mkdir -p "$BUILD"
BUILD=$(cd "$BUILD" && pwd)
test -d "$EMSDK" || git clone -q --depth 1 https://github.com/emscripten-core/emsdk.git "$EMSDK"
( cd "$EMSDK" && ./emsdk install $EMVER >/dev/null && ./emsdk activate $EMVER >/dev/null )
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1
test -d "$BUILD/mame" || git clone -q --depth 1 --branch $MAMETAG https://github.com/mamedev/mame.git "$BUILD/mame"
cd "$BUILD/mame"
# MAME's emscripten config only allows C++ exception catching in a few functions; turfmast
# throws (and catches) during machine start, so catching must be enabled at link time or
# the module aborts with "Exception thrown, but exception catching is not enabled".
emmake make -j"$(nproc)" SUBTARGET=ntmneo SOURCES=src/mame/neogeo/neogeo.cpp REGENIE=1 \
  WEBASSEMBLY=1 OPTIMIZE=s NOWERROR=1 \
  ARCHOPTS="-sNO_DISABLE_EXCEPTION_CATCHING" LDOPTS="-sNO_DISABLE_EXCEPTION_CATCHING"
ls -la ntmneo.js ntmneo.wasm
