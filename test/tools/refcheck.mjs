// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Every `this.x(...)` a .vue file calls, against what it declares.
//
//   node test/tools/refcheck.mjs src/ui/lanes/LaneView.vue ...
//
// Catches the one class of bug neither the bundler nor any test sees: a Vue
// component resolves its own names at RUNTIME, so a call to a method that was
// never written builds clean and throws the first time the gesture runs.  Four
// of those shipped in a week (see the memory note on string-anchor edits).
//
// Noisy by design -- mixin members and class methods show up as misses, since
// this reads one file and knows nothing of what it inherits.  Read it as a list
// to check, not a list of faults.

import {readFileSync} from 'fs'

// One top-level option block out of a component's script, by name.  Brace
// counted rather than matched, since the block holds objects of its own.
function cut(src, key) {
  const at = src.indexOf(`\n  ${key}: {`)
  if (at < 0) return src

  let i = src.indexOf('{', at), d = 0

  for (; i < src.length; i++) {
    if (src[i] == '{') d++
    else if (src[i] == '}' && !--d) break
  }

  return src.slice(0, at) + src.slice(i)
}

for (const f of process.argv.slice(2)) {
  const s = readFileSync(f, 'utf8')
  const script = s.slice(0, s.indexOf('</script>'))

  const has = new Set()
  // methods / computed: `name(...) {` or `name: {` or `name: v =>`
  for (const m of script.matchAll(/^\s{4}(\w+)\s*[({:]/gm)) has.add(m[1])
  // props and data keys: `name: {type:` / `return {a: 1, b: 2}`
  for (const m of script.matchAll(/^\s{4}(\w+):\s*\{type:/gm)) has.add(m[1])
  for (const m of script.matchAll(/\b(\w+):/g)) has.add(m[1])
  for (const m of script.matchAll(/this\.(\w+)\s*=/g)) has.add(m[1])
  for (const m of script.matchAll(/^import\s+\{([^}]+)\}/gm))
    for (const n of m[1].split(',')) has.add(n.trim())

  const miss = new Set()
  for (const m of script.matchAll(/this\.(\w+)\s*\(/g))
    if (!has.has(m[1])) miss.add(m[1])

  if (miss.size) console.log(`${f}\n  ${[...miss].join(', ')}`)

  // ...and a name used for TWO things.  An instance field wins over a method
  // of the same name, so the method is simply not there and every call to it
  // throws the first time the gesture runs -- which is the same silent shape
  // as a method nobody wrote (Joseph, 2026-09-21: LaneView's `pending`).
  //
  // WITHOUT the watchers: a watcher is NAMED for the thing it watches, so
  // `hover() {...}` beside a `hover` field is how one is written and not a
  // collision at all.  Everything else -- a method, a computed -- is.
  const body = cut(script, 'watch')

  const fields = new Set()
  for (const m of script.matchAll(/this\.(\w+)\s*=[^=]/g)) fields.add(m[1])

  const both = [...fields].filter(n =>
    new RegExp(`^ {4}(?:async\\s+)?${n}\\s*\\(`, 'm').test(body))

  if (both.length)
    console.log(`${f}\n  ${both.join(', ')} -- a field AND a method`)
}
