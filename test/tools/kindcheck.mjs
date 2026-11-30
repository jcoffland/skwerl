// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A COMPUTED called as a method, or a METHOD read as a truth.
//
//   node test/tools/kindcheck.mjs src/ui/kinds/sample/SampleEditor.vue ...
//
// Vue puts both on the instance under their own names, so neither mistake is a
// syntax error and neither is caught by a build:
//
//   this.footY()   -- a computed is its VALUE.  Calling it throws, but only
//                     once something mounts and reaches that line.
//   if (this.cueSnap) -- a method is a FUNCTION, so this is always true.  A
//                     switch written this way can never be off.
//
// Four of these in one session, every one found by a browser round trip
// (Joseph, 2026-09-22): `footY()` threw on mount, `cueAt()` made a chop do
// nothing, and `cueSnap` made a snap that could not be turned off.
//
// The template counts as code: `:class="{on: cueSnap}"` is the same mistake as
// the one in `snapOne`, and it is the half a person actually sees.
//
// NOT NOISY, which is the whole bargain (see dupcheck).  Two shapes are legal
// and are left alone:
//
//   a computed that RETURNS A FUNCTION, which is then called -- `this.at(p)`
//   a method PASSED as a callback -- `removeEventListener('up', this.onUp)`
//
// So the method half only reads a bare `this.name` where a TRUTH is wanted: a
// condition, a negation, a ternary, or a value in a class object.  Passing one
// anywhere else is how a callback is handed over and is not a mistake.
import {readFileSync} from 'fs'

// A computed whose value is itself a function is meant to be called
const RETURNS_FN = /return\s*(?:\([\w$,\s]*\)|[\w$]+)\s*=>|return\s+function\b/

// Where reading a bare method can only have meant its value.  `REF` is the
// name NOT followed by a call: `this.left()` is the method being used, which is
// the whole point of having one.
const REF = 'this\\.NAME(?![\\w$]|\\s*\\()'
const TRUTHY = [
  `if\\s*\\([^)]*${REF}`, `${REF}\\s*\\?`, `!\\s*${REF}`,
  `&&\\s*${REF}`, `\\|\\|\\s*${REF}`, `return\\s+${REF}\\s*$`,
  `[:{,]\\s*${REF}\\s*[,}]`,
]


// The names declared at the top level of one option block, with their bodies
function membersIn(src, key) {
  const at = src.indexOf(`\n  ${key}: {`)
  const out = new Map()
  if (at < 0) return out

  let depth = 0, end = src.length
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] == '{') depth++
    else if (src[i] == '}' && !--depth) {end = i; break}
  }

  const body = src.slice(at, end)

  for (const m of body.matchAll(/(?:^|\n)    ([A-Za-z_$][\w$]*)\(\)[ \t]*\{/g)) {
    // ...and that member's own body, to its matching brace
    let d = 0, stop = body.length
    for (let i = m.index + m[0].length - 1; i < body.length; i++) {
      if (body[i] == '{') d++
      else if (body[i] == '}' && !--d) {stop = i; break}
    }

    out.set(m[1], body.slice(m.index, stop))
  }

  return out
}


let bad = 0

for (const file of process.argv.slice(2)) {
  const src = readFileSync(file, 'utf8')
  if (!/\n  (computed|methods): \{/.test(src)) continue

  const computed = membersIn(src, 'computed')
  const methods  = membersIn(src, 'methods')
  const lines    = src.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^    [A-Za-z_$][\w$]*\(\)[ \t]*\{/.test(line)) continue   // a decl

    for (const m of line.matchAll(/this\.([A-Za-z_$][\w$]*)\(/g)) {
      const name = m[1]
      if (!computed.has(name) || methods.has(name)) continue
      if (RETURNS_FN.test(computed.get(name))) continue

      console.log(`${file}:${i + 1}  computed \`${name}\` called as a method`)
      bad++
    }

    for (const name of methods.keys()) {
      if (computed.has(name)) continue
      if (!TRUTHY.some(re =>
        new RegExp(re.replaceAll('NAME', name)).test(line))) continue

      console.log(`${file}:${i + 1}  method \`${name}\` read as a truth`)
      bad++
    }
  }
}

if (bad) {
  console.log(`\n${bad} computed/method mix-up${bad == 1 ? '' : 's'}`)
  process.exitCode = 1
}
