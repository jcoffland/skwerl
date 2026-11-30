// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive} from 'vue'
import {parse, baseName} from './MediaRegistry.js'

// What is wrong with the project as loaded, for the panel that offers to fix it
// (see components/ErrorPanel.vue).
//
// DERIVED state and not a log.  An entry is keyed by the media URI that failed
// and carries the holders still asking for it, so it goes away by itself when
// the file resolves or the component is deleted -- which is what makes it safe
// to leave the tab up for as long as the condition lasts, and what stops a
// stale entry outliving the project it was about.
//
// Two producers.  A missing file is one, and something a LOAD could not carry
// over is the other -- a notice, which has no fix button because there is
// nothing to point anywhere: it says what was dropped and which component it
// was dropped from.  The engine's warnings and the NaN halt (see
// App.onWarn/onHalt) flash in the status bar for three seconds and are then
// lost, including the one that names the component that went bad; they belong
// here too.
//
// TWO stores, and the split matters.  What the panel DRAWS is reactive; the
// bag a fix has to patch is not, because it is the live config object of a
// component in the graph and putting one in a `reactive()` hands back a proxy
// of it.  The panel would then build its patch against an object that is not
// the one the graph holds, and `markRaw` on it is worse -- that flag is
// permanent and would follow the config into everything else that reads it.

// uri -> {uri, kind, source, path, name, keys: []}
const media = reactive({})

// holder key -> {cid, port, data, path}.  Plain, and written in step with `keys`
// above, so a render driven by one always sees the other.
const bags = new Map()

export default media

export const errorCount = () =>
  Object.keys(media).length + Object.keys(notes).length

// Insertion order, which is the order they were found in the graph
export const mediaErrors = () => Object.values(media)

// The components asking for one, as the ids and bags an edit needs
export const mediaHolders = err =>
  (err?.keys ?? []).map(key => bags.get(key)).filter(Boolean)


// One holder could not be given the file it asks for.  `key` is what
// MediaResolve tracks it by (a component id, or one of its face elements);
// `data` is the bag a fix has to patch, which is the same object the view
// behind that element edits, and `path` where it is -- one of a Wavetable's
// banks, `key[i]`, is deeper than its component's own (see MediaResolve).
export function mediaFailed(uri, {key, cid, port, data, path = ['data']}) {
  const at = parse(uri)
  if (!at) return

  const hit = media[uri] ??= {uri, kind: at.kind, source: at.source,
    path: at.path, name: baseName(at.path), keys: []}

  bags.set(key, {cid, port, data, path})
  if (!hit.keys.includes(key)) hit.keys.push(key)
}


// This holder is being resolved again, so whatever it was blamed for is stale.
// Called whether or not the new attempt succeeds: the holder may now be asking
// for a different file, and it must not stay attached to the old one's entry.
// Its banks with it.
export function clearHolder(key) {
  const mine = k => k == key || k.startsWith(`${key}[`)

  for (const k of bags.keys()) if (mine(k)) bags.delete(k)
  delete notes[key]

  for (const [uri, hit] of Object.entries(media)) {
    hit.keys = hit.keys.filter(k => !mine(k))
    if (!hit.keys.length) delete media[uri]
  }
}


export function clearAll() {
  for (const uri of Object.keys(media)) delete media[uri]
  for (const key of Object.keys(notes)) delete notes[key]
  bags.clear()
}


// --- notices -----------------------------------------------------------------
// Something a load could not carry over.  Keyed by the holder, so a component
// resolved again replaces its own notice rather than adding a second one, and
// one that goes away takes its notice with it (see clearHolder).
//
// Derived state like the rest of this file, which is what makes it safe to
// leave up: it lasts exactly as long as the condition does.
const notes = reactive({})

export const notices = () => Object.values(notes)

export function noticed(key, {cid, text}) {
  notes[key] = {key, cid, text}
}
