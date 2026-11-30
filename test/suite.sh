#!/bin/sh
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# The whole suite: build the mirror, then every test/*.js in parallel.
#
#   test/suite.sh                 the lot
#   test/suite.sh curve seq       just those, by name
#
# Runs share test/.work, and that is safe because build.sh renames its tree into
# place rather than rebuilding in place -- so a suite already running always
# sees a complete tree.  Giving each run its own would need the seven tests that
# hardcode ./.work/ to stop doing that; three of those are static imports.
#
# `test/*.js` is a SHELL glob and non-recursive on purpose.  `node --test test/`
# walks the directory itself, does not skip dotted ones, and would run every
# file in test/.work -- the whole mirrored engine -- as a few hundred passing
# "tests".  Helpers live in test/lib and test/tools where the glob cannot see
# them.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)

# --test-timeout, because a hung test is otherwise a hung suite with no output
# naming it.  Nothing here legitimately runs for two minutes; fdn.js is the
# longest at ~9s.  Node has no default timeout of its own.
TIMEOUT=${SKWERL_TEST_TIMEOUT:-120000}

"$root/test/build.sh" > /dev/null

if [ $# -gt 0 ]; then
  set -- $(for n in "$@"; do echo "$root/test/${n%.js}.js"; done)
else
  set -- "$root"/test/*.js
fi

# --no-concurrent-sweeping is NOT a tuning knob, it is a workaround.  sampler.js
# hung about one run in twenty, always AFTER printing everything and setting its
# exit code, blocked in node::WorkerThreadsTaskRunner::BlockingDrain() -- a
# concurrent-sweeper task posted to the platform as the process winds down and
# then never dequeued, so the drain that node does on the way out waits for a
# count that never reaches zero.  Measured over 96 runs each: 5/96 hung on
# stock node, 7/96 with --no-concurrent-marking, 0/96 with this.  It costs
# nothing measurable (2274ms vs 2292ms on sampler.js) and the runner passes its
# own execArgv down to each test process, which is what makes one flag here
# enough.  NODE_OPTIONS will not carry it -- node rejects it there.
set +e
node --no-concurrent-sweeping \
     --test --test-timeout="$TIMEOUT" --test-reporter=spec "$@"
rc=$?
set -e

exit $rc
