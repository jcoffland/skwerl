#!/bin/bash
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# Build the freestanding WASM kernels.  Output is checked in, like pffft.wasm,
# so a clone needs no clang -- run this only when a .c changes.
#
#   tools/BuildWasm.sh
set -e

root="$(cd "$(dirname "$0")/.." && pwd)"

for src in "$root"/src/algo/*.c; do
  out="${src%.c}.wasm"

  clang --target=wasm32 -nostdlib -O3 -msimd128 \
    -Wl,--no-entry -Wl,--export-all -Wl,--strip-all \
    -o "$out" "$src"

  echo "built $out ($(stat -c%s "$out") bytes)"
done
