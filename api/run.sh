#!/bin/sh
# The API: a stock JmpAPI on skwerl.yaml, the secrets merged in last
set -e
here=$(cd "$(dirname "$0")" && pwd)

exec "${JMPAPI:-$HOME/.local/opt/jmpapi/usr/bin/jmpapi}" \
  "$here/skwerl.yaml" "$here/local.yaml"
