// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Two entries under one KEY of one object literal.
//
//   node test/tools/keycheck.mjs src/ui/kinds/sample/SampleEditor.vue ...
//
// The second wins and the first is simply not there -- no warning, no build
// error.  A `watch:` with two handlers for one property, a `methods:` with two
// methods of one name, a table with a duplicated row: all the same shape, and
// all silent (Joseph's suite, 2026-09-22: two `docStamp` watchers, one of which
// did nothing).
//
// Per BRACE, not per indent: two sibling objects at the same depth are two
// objects, and a key in each of them is no collision at all.  So this walks the
// text with a stack and asks which `{` a key belongs to.
//
// Like dupcheck and unlike the other two, this one is NOT noisy: what it prints
// is a mistake.
import {readFileSync} from 'fs'

const KEY = /(?:^|[{,;])\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\s*:/g


// The same text with every comment and string blanked, lengths preserved, so a
// brace in one is not a brace (the same pass dupcheck makes)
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
  const s   = bare(raw.includes('</script>')
    ? raw.slice(0, raw.indexOf('</script>')) : raw)

  // Which `{` each offset is inside, and the keys seen in each of them
  const open = []
  const keys = new Map()          // brace position -> Set of names
  const dup  = []

  KEY.lastIndex = 0
  // The name comes off the RAW text: `bare` blanks a quoted key but keeps every
  // offset, so the span is the same span
  const found = [...s.matchAll(KEY)].map(m => {
    const name = m[1] ?? m[2] ?? m[3]
    const at   = m.index + m[0].lastIndexOf(name)

    return {at: m.index + m[0].length - 1,
      name: raw.slice(at, at + name.length)}
  })
  let next = 0

  for (let i = 0; i < s.length; i++) {
    while (next < found.length && found[next].at == i) {
      const frame = open[open.length - 1] ?? -1
      const set   = keys.get(frame) ?? new Set()
      const {name} = found[next++]

      if (set.has(name)) dup.push(name)
      set.add(name)
      keys.set(frame, set)
    }

    if (s[i] == '{') open.push(i)
    else if (s[i] == '}') {
      keys.delete(open.pop() ?? -1)
    }
  }

  if (dup.length) console.log(`${f}\n  ${[...new Set(dup)].join(', ')}`)
}
