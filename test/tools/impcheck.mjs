// Every named import, against what the module actually exports.
//
//   node test/tools/impcheck.mjs src/components/ClipEditor.vue ...
//
// Same blind spot as refcheck: an import added to the wrong file, or never
// added at all, is a runtime ReferenceError and a clean build.

import {readFileSync} from 'fs'
import {dirname, resolve} from 'path'

for (const f of process.argv.slice(2)) {
  const s = readFileSync(f, 'utf8')

  for (const m of s.matchAll(/import\s+(?:(\w+)\s*,\s*)?\{([^}]+)\}\s*from\s*'(\.[^']+)'/gs)) {
    const names = m[2].split(',').map(n => n.trim().split(/\s+as\s+/)[0]).filter(Boolean)
    const path  = resolve(dirname(f), m[3])

    let src
    try {src = readFileSync(path, 'utf8')} catch {continue}

    for (const n of names) {
      const re = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${n}\\b|export\\s*\\{[^}]*\\b${n}\\b`)
      if (!re.test(src)) console.log(`${f}: '${n}' is not exported by ${m[3]}`)
    }
  }
}
