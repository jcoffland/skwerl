// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {KINDS} from './MediaRegistry.js'
import {hidden, isDir, isVersion} from './mediaPath.js'
import {ZipWriter, ZipReader} from './zip.js'

// Everything the library holds, in one file: every media kind -- projects and
// libraries among them -- plus the localStorage settings.  It is an ordinary
// zip, so a workspace can be opened with any unzip and a single project pulled
// back out of it.
//
// The one pair that is always a FILE on disk, whatever is holding the library
// (see docs/Storage.md): a backup of a store is the one thing that cannot
// go through one.
//
// manifest.json is the archive; the reader trusts it rather than the entry
// names.  It is what carries each item's kind, path and meta, and meta is not
// optional -- a recording without its mime and duration is unplayable.
// Previews are left out: they regenerate from the item they belong to.

export const VERSION  = 1
export const MANIFEST = 'manifest.json'
export const EXT      = '.skwerlspace'

// Deflating means holding the packed copy as well, and what gets this big is
// audio, which barely compresses
const STORE_OVER = 64 << 20

// Whichever store the library is being kept in, read per call: a transfer runs
// for minutes and the store under it is not this module's to pin
const store = () => registry.store()


// The four groups the export dialog can turn off; everything else travels.
// A dotted item is the app's own state -- a file's saved versions, or else the
// autosaved session.  A folder marker is dotted too, but it is part of the
// library it names.
const groupOf = item =>
  item.kind == 'recording' ? 'recordings'
    : isVersion(item.path) ? 'versions'
      : hidden(item.path) && !isDir(item.path) ? 'session' : 'media'


const wanted = (items, opts) =>
  items.filter(i => groupOf(i) == 'media' || opts[groupOf(i)])


// Skwerl's own localStorage keys, named rather than swept up: the app is not
// the only thing writing to the origin -- a browser extension's keys sit in
// the same storage -- and none of that belongs in a workspace.  A preference
// added elsewhere has to be added here to travel.
const PREFS = ['settings', 'libOpen', 'libSplit', 'sidePanelWidth', 'panelTab',
  'panelFrac', 'panelMid', 'renderFormat', 'helpFrac', 'helpMid', 'helpFollow',
  'waveTool', 'waveSnap', 'waveSnapEdge', 'waveSnapCue', 'waveSnapDiv',
  'banksOrder', 'mediaOrder', 'mediaPlace']


function readPrefs() {
  const out = {}

  for (const key of PREFS) {
    const value = localStorage.getItem(key)
    if (value != null) out[key] = value
  }

  return out
}


// Every stored item, as the manifest records it, and each of its versions at
// the dotted path it is read and written at (see LibraryStore).  Sizes come from
// the records, so this costs nothing: no data is read.
async function contents() {
  const out = []
  const add = (kind, item) => out.push({file: `${kind}/${item.path}`, kind,
    path: item.path, id: item.id, size: item.size, mtime: item.mtime,
    meta: item.meta})

  for (const kind of Object.keys(KINDS))
    for (const item of await store().all(kind)) {
      if (item.done && !item.holder) add(kind, item)
      if (item.versions?.length)
        for (const v of await store().versions(kind, item.path)) add(kind, v)
    }

  return out
}


// {media: {count, bytes}, ...} for the dialog, either side of the transfer
export function summarize(items, prefs) {
  const zero = () => ({count: 0, bytes: 0})
  const out  = {media: zero(), recordings: zero(), versions: zero(),
    session: zero(), settings: zero()}

  for (const item of items) {
    const group = out[groupOf(item)]
    group.count++
    group.bytes += item.size || 0
  }

  for (const [key, value] of Object.entries(prefs || {})) {
    out.settings.count++
    out.settings.bytes += key.length + value.length
  }

  return out
}


// What is here to write out
export async function scan() {
  const items = await contents()
  const prefs = readPrefs()

  return {items, prefs, groups: summarize(items, prefs)}
}


// opts: {recordings, versions, session, settings}.  Returns how many items
// were written; the archive itself is whatever the sink was built to produce.
export async function exportSpace(sink, opts = {}, prog = null) {
  const {items, prefs} = await scan()
  const list = wanted(items, opts)
  const zip  = new ZipWriter(sink)

  await zip.add(MANIFEST, JSON.stringify({
    skwerlspace: VERSION,
    created:     new Date().toISOString(),
    settings:    opts.settings ? prefs : {},
    items:       list,
  }, null, 2) + '\n')

  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (prog?.stopped()) throw new Error('Export cancelled')
    prog?.set(i / list.length, `Writing ${item.path}`)

    await zip.add(item.file, await store().load(item.kind, item.path),
      {mtime: item.mtime,
        store: item.kind == 'recording' || STORE_OVER < item.size})
  }

  prog?.set(1, 'Finishing')
  await zip.finish()

  return list.length
}


// The manifest without touching the rest, so the dialog can show what is in a
// file before anything is written.  An item whose payload is missing is
// dropped here rather than failing the import half way through.
export async function readSpace(blob) {
  const zip      = await ZipReader.open(blob)
  const manifest = await zip.json(MANIFEST).catch(() => null)

  if (manifest?.skwerlspace != VERSION)
    throw new Error('Not a Skwerl workspace file')

  const items = (manifest.items || [])
    .filter(i => KINDS[i.kind] && i.path && zip.has(i.file))

  // Filtered here rather than on the way out too, so a file written before
  // the list existed cannot put a stranger's keys into this browser
  const prefs = Object.fromEntries(Object.entries(manifest.settings || {})
    .filter(([key]) => PREFS.includes(key)))

  return {zip, items, prefs, created: manifest.created,
    groups: summarize(items, prefs)}
}


// opts: {recordings, versions, session, settings, replace}.  Replacing clears
// each kind the file carries; the autosaved session survives it either way --
// it is hidden, so clear() does not see it, and only an imported one
// overwrites it.
export async function importSpace(space, opts = {}, prog = null) {
  const list = wanted(space.items, opts)

  if (opts.replace)
    for (const kind of new Set(list.map(i => i.kind))) await store().clear(kind)

  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (prog?.stopped()) throw new Error('Import cancelled')
    prog?.set(i / list.length, `Reading ${item.path}`)

    // Under the id it had, so what referred to it there finds it here
    const data = await space.zip.blobOf(item.file)
    await store().put(item.kind, item.path,
      KINDS[item.kind].text ? await data.text() : data, item.meta || {},
      {id: item.id, mtime: item.mtime})
  }

  if (opts.settings)
    for (const [key, value] of Object.entries(space.prefs))
      localStorage.setItem(key, value)

  prog?.set(1, 'Finishing')

  return {count: list.length, session: list.some(i => groupOf(i) == 'session')}
}
