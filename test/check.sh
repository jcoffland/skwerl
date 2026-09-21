#!/bin/sh
# The three static checkers, over the whole tree.
#
#   test/check.sh
#
# Each reads one half of the seam Vue resolves at RUNTIME, where neither the
# bundler nor any test can see a mistake:
#
#   refcheck   what a script CALLS, against what it declares
#   tplcheck   what a template BINDS, against the same
#   impcheck   what a file USES, against what it imports
#
# All three are NOISY: a mixin's members live in another file and read as
# misses.  They are a list to look at, not a verdict -- so this prints how many
# files each one read.  Without that an empty run and a clean run look the same,
# and they are not: every one of these takes its files as ARGUMENTS, and run
# with none they check nothing at all and say nothing about it.  Which is how
# they were run for a whole session, and reported as clean (Joseph, 2026-09-21).
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

vue=$(find src -name '*.vue' | sort)
all=$(find src -name '*.vue' -o -name '*.js' | sort)

echo "== refcheck  ($(echo "$vue" | wc -l) components)"
node test/tools/refcheck.mjs $vue

echo
echo "== tplcheck  ($(echo "$vue" | wc -l) components)"
node test/tools/tplcheck.mjs $vue

echo
echo "== impcheck  ($(echo "$all" | wc -l) files)"
node test/tools/impcheck.mjs $all
