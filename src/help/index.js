// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The help texts, and what turns a ref into one.
//
// One Markdown file per thing there is to explain, under the language it is
// written in:
//
//   src/help/en/AutoTune.md                    a class, by its type
//   src/help/en/lib/strings/Electric Guitar.md a library entry, by its name
//   src/help/en/ui/MenuBar.md                  a part of the UI, by its area
//
// The file opens with what the thing itself is, then a section per element:
//
//   ## input.audio
//   The audio to tune.
//
// Sections are named `<kind>.<name>` (see parse.js), where the name is the one
// the UI addresses the element by -- `input`, `output` and `state` for a
// component's ports and elements, and `tool`, `item`, `tab` or `part` for a
// piece of the UI.  So writing help is writing down names that already exist,
// and a section for a name that is not there is caught by test/help.js rather
// than silently never showing.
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


// --- Search ------------------------------------------------------------------
// Reading about something you cannot point at: a control on a component that is
// not in the patch yet, a menu you would have to open first, a trap you half
// remember.  Every section is a candidate, so what a search returns is a REF
// and picking one is the same thing as hovering whatever answers to it.
//
// This is the one thing that has to read every file, so it is the one thing
// that asks for them.  Nothing else does: the panel loads what it is pointed
// at, and a patch of six components still loads six small files (see fileFor).
let every = null

export async function loadAll() {
  if (every) return every

  const out = []

  await Promise.all(Object.entries(FILES).map(async ([path, load]) => {
    const m = /^\.\/([^/]+)\/(.*)\.md$/.exec(path)
    if (!m || m[1] != LANG) return

    // Whatever has already landed is reused, and what has not is kept -- so a
    // search warms the panel and the panel warms the search
    const help = files[path] ?? parseHelp(await load())
    files[path] = help

    for (const [key, text] of Object.entries(help))
      out.push({ref: `${m[2]}:${key}`, who: m[2], key, text})
  }))

  every = out
  return out
}


// The name a result is listed under: the subject, then the element -- `Filter`,
// `Filter · input.cutoff`.  A library entry and a part of the UI are named by
// their last segment, the directory above being where the file lives rather
// than what it is about.
export const refLabel = ref => {
  const {who, key} = splitRef(ref)
  const subject = who.split('/').pop()
  return key ? `${subject} · ${key}` : subject
}


// What matches, best first.  A hit in the NAME beats one in the text -- someone
// typing "cutoff" wants the cutoff, not every text that mentions one -- and an
// earlier hit beats a later one, which puts `input.cutoff` above
// `state.cutoffTrace`.
export function searchHelp(query, limit = 60) {
  const q = query.trim().toLowerCase()
  if (q.length < 2 || !every) return []

  const out = []

  for (const e of every) {
    const at  = `${e.who} ${e.key}`.toLowerCase().indexOf(q)
    const hit = at < 0 ? e.text.toLowerCase().indexOf(q) : -1
    if (at < 0 && hit < 0) continue

    out.push({...e, rank: at < 0 ? 1e4 + hit : at})
  }

  out.sort((a, b) => a.rank - b.rank || a.ref.localeCompare(b.ref))
  return out.slice(0, limit)
}


// One line of what a result says, for the list under the search box.  The
// markup goes: this is a line of prose in a row, not a rendered text.
export const snippet = (text, n = 90) => {
  const line = text.replace(/[#*`_>|-]/g, '').split('\n')
    .map(l => l.trim()).find(Boolean) ?? ''
  return line.length <= n ? line : line.slice(0, n - 1) + '…'
}
