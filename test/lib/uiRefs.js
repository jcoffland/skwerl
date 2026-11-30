// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Every help ref the UI declares, read back out of the source.
//
// A ref is DERIVED where it is used -- the file is the declaring component's
// own name and the section is the name the thing already has -- so finding them
// again means reading the source the same way `v-help` does (see
// src/help/vHelp.js).  Nothing lists them: a list would be the third place a
// name is written, and the one that goes stale.
//
// A ref built from a variable cannot be resolved here.  What IS known is its
// KIND, and that is enough to check by: `tool.${t.key}` says every `tool.`
// section of that area is reachable, and a section of a kind nothing declares
// is not.
//
// Used by the drift test and by the coverage tool (test/help.js,
// tools/HelpCheck.js), which ask opposite questions of the same answer.
import {readdirSync, readFileSync, statSync} from 'fs'
import {join} from 'path'

const ABS  = /'(ui\/[\w./-]+:[\w.#-]*)'/g       // a ref written out in full
const LIT  = /v-help="([^"]*)"/g                // ...or relative to the area,
const ARM  = /(?:^|[?:]\s*)'([^':]*)'/g         //    the value or an arm of ?:
const BARE = /v-help[,)\s]/                     // ...or the area's own text
const DYN  = /v-help="[^"]*`([a-z]+)\.\$\{/g    // ...or a kind, built from one
const KEY  = /\bkey:\s*'([\w-]+)'/g             // a tool, which becomes a ref
const FN   = /\bfn:\s*'([^']+)'/g               // ...or a command, by its method
const AREA = /^\s*helpArea:\s*'([^']+)'/m
const NAME = /^\s*name:\s*'([^']+)'/m
const EXT  = /^\s*extends:\s*(\w+)/m             // a template it inherits
const MIX  = /^\s*mixins:\s*\[([^\]]*)\]/m        // ...or mixins it takes
const IMP  = /^import\s+(\w+)\s+from\s+'\.[^']*\/(\w+)\.js'/gm


export function collectUIRefs(src) {
  const areas  = {}
  const areaOf = area => areas[area] ??= {keys: new Set, kinds: new Set}
  const heirs  = []
  const keysOf = {}, mixers = []

  const read = path => {
    const text = readFileSync(path, 'utf8')
    const own  = AREA.exec(text)?.[1] ?? NAME.exec(text)?.[1] ??
      path.split('/').pop().replace(/\.\w+$/, '')

    // A ref written out in full is unambiguous wherever it appears, including
    // in the help system's own source -- which is where the panel's front door
    // is named (see help/panel.js)
    for (const [, ref] of text.matchAll(ABS)) {
      const at = ref.lastIndexOf(':')
      areaOf(ref.slice(3, at)).keys.add(ref.slice(at + 1))
    }

    // The rest are read as USES, so the help system itself is left out of
    // them: vHelp.js writes the syntax down to explain it, and a comment
    // showing `v-help="'tool.snap'"` is not a tool asking for a section.
    if (path.includes('/help/')) return

    // A component that extends another renders its template under its OWN
    // area, so every ref the parent declares is one it declares too
    const ext = EXT.exec(text)?.[1]
    if (ext) heirs.push([own, ext])

    for (const [, val]  of text.matchAll(LIT))
      for (const [, key] of val.matchAll(ARM)) areaOf(own).keys.add(key)
    for (const [, kind] of text.matchAll(DYN)) areaOf(own).kinds.add(kind)
    if (BARE.test(text)) areaOf(own).keys.add('')

    // A view that publishes tools: its keys are turned into refs for it, so
    // the descriptor list is where those refs are written (see panelTools.js)
    // -- and the keys of a local mixin it takes are its too, the tools being
    // published under the VIEW's name (see ui/frameMedia.js)
    keysOf[path.split('/').pop().replace(/\.\w+$/, '')] =
      [...text.matchAll(KEY)].map(([, key]) => key)

    if (text.includes('panelTools.js')) {
      for (const [, key] of text.matchAll(KEY))
        areaOf(own).keys.add(`tool.${key}`)

      const files = Object.fromEntries([...text.matchAll(IMP)]
        .map(([, name, file]) => [name, file]))
      for (const name of MIX.exec(text)?.[1].split(/[\s,]+/) ?? [])
        if (files[name]) mixers.push([own, files[name]])
    }
  }

  const walk = dir => {
    for (const e of readdirSync(dir)) {
      const path = join(dir, e)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(vue|js)$/.test(e)) read(path)
    }
  }

  walk(src)

  // The roll's commands are named by the method each one applies, and the
  // editor builds their refs from it (see ui/kinds/note/NoteEditor.vue)
  const roll = readFileSync(join(src, 'ui/kinds/note/noteTools.js'), 'utf8')
  for (const [, fn] of roll.matchAll(FN))
    areaOf('NoteEditor').keys.add(`tool.${fn}`)

  for (const [own, file] of mixers)
    for (const key of keysOf[file] ?? []) areaOf(own).keys.add(`tool.${key}`)

  for (const [own, ext] of heirs) {
    const to = areaOf(own), from = areas[ext]
    for (const k of from?.keys ?? []) to.keys.add(k)
    for (const k of from?.kinds ?? []) to.kinds.add(k)
  }

  return areas
}


// Whether one section of an area's file has anything asking for it
export const declared = (area, key) =>
  !key || !!area && (area.keys.has(key) ||
    area.kinds.has(key.split('.')[0]))
