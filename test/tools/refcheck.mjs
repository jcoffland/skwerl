// Every `this.x(...)` a .vue file calls, against what it declares.
//
//   node test/tools/refcheck.mjs src/ui/LaneView.vue ...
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
}
