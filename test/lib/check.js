// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The one check a test reports through.  Every test file used to carry its own
// copy of this -- identical apart from the column width and whether a failure
// said FAILED or FAIL.
//
//   import {check, done} from './lib/check.js'
//   check('the pair hold it between them', a === b, `${a} / ${b}`)
//   done('faces')
//
// `detail` is the measured value, and it prints whether or not the check
// passed: a DSP change that MOVES a number, without crossing the threshold the
// check tests, is the thing worth seeing here.
let failed = 0

// Returns the verdict, so a check that makes the next one meaningless can gate
// it: `if (!check('it loaded', comp)) continue`
export const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
  return ok
}

// The same with the condition first, which is how some of these tests read:
// `import {cond as check, done}`
export const cond = (ok, name, detail = '') => check(name, ok, detail)

// A check on a whole value rather than a condition: prints what it got, and
// what it wanted underneath when the two differ.
export const same = (label, got, want) => {
  const ok = JSON.stringify(got) == JSON.stringify(want)
  check(label, ok, JSON.stringify(got))
  if (!ok) console.log(`  ${''.padEnd(52)} wanted ${JSON.stringify(want)}`)
  return ok
}

// A check made by hand, where the condition is not a single expression
export const fail = () => failed++
export const failures = () => failed

// The summary line, and the exit code the runner reads a pass or a fail from.
//
// `process.exitCode`, NOT `process.exit()`.  A test file is a module with
// top-level await, so its last statements run as a microtask continuation --
// and when that continuation lands on the back of the ESM loader's own fs
// close callback, `process.exit()` runs INSIDE a libuv callback.  Node then
// shuts the platform down and uv_thread_join()s a threadpool thread that
// cannot finish, and the process hangs forever with all its output already
// printed.  It hung about one run in twenty-four; seven of them had been
// sitting on this machine for up to six days.  Setting the code instead lets
// the loop drain and node exit on its own.
export const done = name => {
  console.log(failed ? `\n${name}: ${failed} FAILED\n` : `\n${name} ok\n`)
  process.exitCode = failed ? 1 : 0
}
