#!/bin/sh
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# JmpAPI's accounts -- users, sessions, groups and their procedures -- and
# Skwerl's library (api/library.sql) loaded into the `skwerl` database, the
# password from api/local.yaml.  Run again after an upgrade: tables are
# created if missing, routines dropped and made again.
#
# JmpAPI's SQL is written for a database named `jmpapi`, and clears its
# routines out of `mysql.proc`, which this user may not touch; both are
# rewritten on the way in.
set -e
here=$(cd "$(dirname "$0")" && pwd)
share=${JMPAPI_SHARE:-$HOME/.local/opt/jmpapi/usr/share/jmpapi}
pass=$(sed -n 's/^ *db-pass: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p' \
  "$here/local.yaml")

db() { mariadb -h 127.0.0.1 -u skwerl -p"$pass" skwerl "$@"; }

db -N -e "SELECT CONCAT('DROP ', routine_type, ' IF EXISTS \`',
    routine_name, '\`;')
  FROM information_schema.routines WHERE routine_schema = 'skwerl'" | db

sed 's/^ALTER DATABASE jmpapi/ALTER DATABASE skwerl/' "$share/schema.sql" | db
sed -e '/^DELETE FROM mysql.proc/d' -e 's/jmpapi\.//g' \
  "$share/procedures.sql" | db

db < "$here/library.sql"

echo "skwerl: accounts and library loaded"
