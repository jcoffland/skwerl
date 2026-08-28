// The help texts, and what turns a ref into one.
//
// One Markdown file per component, under the language it is written in:
//
//   src/help/en/AutoTune.md                    a class, by its type
//   src/help/en/lib/strings/Electric Guitar.md a library entry, by its name
//
// The file opens with what the component itself is, then a section per element:
//
//   ## input.audio
//   The audio to tune.
//
// Sections are named `<input|output|state>.<name>` (see parse.js), where the
// name is the one the UI addresses the element by -- so writing help for a
// component is writing down the names it already has, and a section for a name
// that is not there is caught by test/help.js rather than silently never
// showing.
//
// Nothing here is bundled up front: a file is fetched the first time something
// asks for it, so a patch of six components loads six small files and not the
// whole manual.  The store is reactive, so the box fills in when it lands.
//
// Only the UI ever loads any of this.  The worker knows where a help text lives
// (see engine/helpRef.js) and never what it says.

import {reactive}  from 'vue'
import {splitRef}  from '../engine/helpRef.js'
import {parseHelp} from './parse.js'


const LANG  = 'en'
const FILES = import.meta.glob('./*/**/*.md', {query: '?raw', import: 'default'})

// path -> {key: markdown} once it has landed, null if it would not load.
// Reactive, and written only from the load itself: a lookup happens inside a
// computed, and one that wrote what it reads would make the computed recompute
// itself.
const files = reactive({})

// ...so what stops a second fetch is kept out of it
const asked = new Set()


// The file for one `who`: null where there is none to load, undefined while one
// is on its way -- the caller waits rather than falling through to a candidate
// that would have lost to this one.
function fileFor(who) {
  const path = `./${LANG}/${who}.md`
  if (!FILES[path]) return null

  const have = files[path]
  if (have !== undefined) return have

  if (!asked.has(path)) {
    asked.add(path)
    FILES[path]().then(src => files[path] = parseHelp(src))
      .catch(() => files[path] = null)
  }

  return undefined
}


// The first candidate with something to say (see uiElement.elHelp).  Undefined
// while a file it needs is loading, null once every candidate has been asked
// and none of them answered.
export function helpText(chain) {
  for (const c of chain ?? []) {
    if (c.text != undefined) return c.text

    const {who, key} = splitRef(c.ref)
    const file = fileFor(who)

    if (file === undefined) return undefined
    if (file?.[key] != undefined) return file[key]
  }

  return null
}
