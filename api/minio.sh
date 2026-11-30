#!/bin/sh
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# The object store, on this machine: MinIO's own binary, its credentials from
# api/minio.env (gitignored), its data outside the repo.
#
#   MINIO_ROOT_USER=...
#   MINIO_ROOT_PASSWORD=...
set -e
here=$(cd "$(dirname "$0")" && pwd)
data=${SKWERL_MINIO:-$HOME/.local/share/skwerl/minio}

mkdir -p "$data"
set -a; . "$here/minio.env"; set +a

exec "${MINIO:-$HOME/go/bin/minio}" server --address 127.0.0.1:9000 \
  --console-address 127.0.0.1:9001 "$data"
