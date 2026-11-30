// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Every name a TEMPLATE binds, against what its script declares.
//
//   node test/tools/tplcheck.mjs src/ui/kinds/sample/SampleEditor.vue ...
//   test/check.sh                                (every .vue there is)
//
// The sibling of refcheck, which reads the other half: that one checks what the
// script calls, this one what the template binds.  Vue resolves both at RENDER
// time, so `@sel-done="onSelDone"` against a method nobody wrote builds clean,
// says nothing until the component is put on screen, and then only warns.
//
// Written twice before it was kept.  It sat in a scratch directory through two
// of exactly the bugs it finds -- a handler left bound after its method was
// renamed, and a computed used in a template before it was written (Joseph,
// 2026-09-21).  A checker outside the tree is a checker nobody runs.
//
// NOISY BY DESIGN, like refcheck: a mixin's members are declared in another
// file and show up as misses.  Read it as a list to look at, not a list of
// faults -- which is why it prints and does not fail.
import {readFileSync} from 'fs'

// Template-local and global names that no script has to declare
const FREE = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'in', 'of',
  'typeof', 'new', 'return', 'Math', 'JSON', 'String', 'Number', 'Boolean',
  'Array', 'Object', 'Date', 'parseInt', 'parseFloat', 'isFinite', 'isNaN',
  'event', 'arguments', 'this'])

let found = 0

for (const f of process.argv.slice(2)) {
  const src = readFileSync(f, 'utf8')
  const at  = src.indexOf('<template')
  const to  = src.lastIndexOf('</template>')
  if (at < 0 || to < at) continue

  const script = src.slice(0, src.indexOf('</script>'))
  const tpl    = src.slice(at, to)

  const has = new Set()
  // methods, computed and watchers: `name(...) {`, `name: {`, `name: v =>`
  for (const m of script.matchAll(/^\s{4}(?:async\s+)?(\w+)\s*[({:]/gm))
    has.add(m[1])
  // ...and every other `key:` in the script, which covers props and data
  for (const m of script.matchAll(/\b(\w+):/g)) has.add(m[1])
  for (const m of script.matchAll(/this\.(\w+)\s*=/g)) has.add(m[1])
  for (const m of script.matchAll(/^import\s+(?:\{([^}]+)\}|(\w+))/gm))
    for (const n of (m[1] ?? m[2]).split(',')) has.add(n.trim().split(' ')[0])

  // A `v-for="x in xs"` binds its own names for the rest of the template.  Not
  // scoped here -- one set for the file is enough to keep this quiet.
  for (const m of tpl.matchAll(/v-for="\(?([\w,\s]+?)\)?\s+(?:in|of)\s/g))
    for (const n of m[1].split(',')) has.add(n.trim())

  // What the template READS: `@x="..."`, `:x="..."`, `v-if="..."`, `{{...}}`
  const miss = new Set()
  const read = /(?:[:@]|v-)[\w[\].-]*="([^"]*)"|\{\{([^}]*)\}\}/g

  for (const m of tpl.matchAll(read)) {
    const expr = m[1] ?? m[2] ?? ''

    // Identifiers, less anything that is a property (`a.b`), a key in an
    // object literal (`{a: 1}`) or a string.  A template literal keeps its
    // `${}` and loses its prose: a `:title` is usually one, and the words in it
    // are not names (see LanesEditor).
    const bare = expr
      .replace(/`[^`]*`/g, lit =>
        [...lit.matchAll(/\$\{([^}]*)\}/g)].map(m => m[1]).join(' '))
      .replace(/'[^']*'|"[^"]*"/g, '')

    for (const id of bare
      .matchAll(/(?<![.\w$])([A-Za-z_]\w*)\b(?!\s*:)/g)) {
      const n = id[1]
      if (FREE.has(n) || has.has(n)) continue

      miss.add(n)
    }
  }

  if (!miss.size) continue

  found += miss.size
  console.log(`${f}\n  ${[...miss].sort().join(', ')}`)
}

if (!found) console.log('tplcheck: every bound name is declared')
