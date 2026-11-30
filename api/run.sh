#!/bin/sh
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# The API: a stock JmpAPI on skwerl.yaml, the secrets merged in last.  From
# the repo's root, which is where its `exec` steps name api/sign.js from, with
# what that needs to reach S3 in its environment (api/s3.env, gitignored).
set -e
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."
set -a; . "$here/s3.env"; set +a

exec "${JMPAPI:-$HOME/.local/opt/jmpapi/usr/bin/jmpapi}" \
  "$here/skwerl.yaml" "$here/local.yaml"
