// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Two members of one class with the SAME NAME.
//
//   node test/tools/dupcheck.mjs src/engine/SampleSource.js ...
//
// The last one wins, silently, and every call to the first goes somewhere else
// -- with the arguments of the call that was written, so it does not throw: it
// answers nonsense.  A position mapper named `read` was replaced by a
// bulk-copy `read` added an hour later, and what came back was the argument it
// was handed rather than the position it should have mapped to (Joseph's
// suite, 2026-09-22).
//
// Same family as refcheck's field-and-method check, for the plain classes
// refcheck does not read.  Unlike the others this one is NOT noisy: a name
// declared twice in one class body is always a mistake, so anything it prints
// is one.
//
// Per CLASS BODY, at its own depth: an override in a subclass further down the
// file is not a collision, and neither is an `if (` inside a method.  `get x`
// and `set x` are a pair by design; two getters are not.
import {readFileSync} from 'fs'

const MEMBER =
  /(?:^|\n)[ \t]*((?:(?:static|get|set|async)[ \t]+)*)\*?[ \t]*([A-Za-z_$][\w$]*)[ \t]*\(/g

const WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'do',
  'else', 'function', 'typeof', 'await', 'new', 'delete', 'throw'])


// The same text with every comment and string literal blanked, so a brace in
// one is not a brace.  Lengths are preserved: every offset still means what it
// meant.
function bare(s) {
  const out = s.split('')
  let i = 0

  const blank = (from, to) => {
    for (let j = from; j < to && j < out.length; j++)
      if (out[j] != '\n') out[j] = ' '
  }

  while (i < s.length) {
    const c = s[i], d = s[i + 1]

    if (c == '/' && d == '/') {
      const end = s.indexOf('\n', i)
      blank(i, end < 0 ? s.length : end)
      i = end < 0 ? s.length : end

    } else if (c == '/' && d == '*') {
      const end = s.indexOf('*/', i + 2)
      blank(i, end < 0 ? s.length : end + 2)
      i = end < 0 ? s.length : end + 2

    } else if (c == '"' || c == "'" || c == '`') {
      let j = i + 1
      while (j < s.length && s[j] != c) j += s[j] == '\\' ? 2 : 1
      blank(i + 1, j)
      i = j + 1

    } else i++
  }

  return out.join('')
}


for (const f of process.argv.slice(2)) {
  const raw = readFileSync(f, 'utf8')
  const s   = bare(raw)
  if (!/\bclass\s+[A-Za-z_$]/.test(s)) continue

  // Where each class body opens, and the depth it opens at
  const bodies = []

  for (const m of s.matchAll(/\bclass\s+[\w$]*[^{]*\{/g))
    bodies.push({at: m.index + m[0].length - 1})

  // One pass for depth, marking each class body's extent
  const depth = new Int32Array(s.length)
  let d = 0

  for (let i = 0; i < s.length; i++) {
    if (s[i] == '}') d--
    depth[i] = d
    if (s[i] == '{') d++
  }

  for (const b of bodies) {
    const open = depth[b.at]
    let end    = s.length

    for (let i = b.at + 1; i < s.length; i++)
      if (s[i] == '}' && depth[i] == open) {end = i; break}

    const seen = new Set()
    const dup  = []

    MEMBER.lastIndex = 0
    for (const m of s.matchAll(MEMBER)) {
      const at = m.index + m[0].length - 1      // the `(`

      if (at < b.at || end <= at) continue
      if (depth[at] != open + 1) continue       // a statement inside a method
      if (WORDS.has(m[2])) continue

      const kind = /\b(get|set)\b/.exec(m[1])?.[1] ?? ''
      const key  = `${kind}${m[2]}`

      if (seen.has(key)) dup.push(m[2])
      seen.add(key)
    }

    if (dup.length) console.log(`${f}\n  ${[...new Set(dup)].join(', ')}`)
  }
}
