// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {KINDS, SOURCES, tree} from './MediaRegistry.js'

// Row model for a media tree: source over kind over folders over items,
// flattened, so it renders as one scrolling list at any depth.  The left panel
// and the gallery dialog are the same tree drawn two ways, so they build their
// rows here.
//
// Only what is open is turned into rows -- the media tree runs to thousands of
// files and a fully expanded one would be that many DOM nodes.
//
// Component libraries are not here by default: in the left panel they are
// containers of components rather than files, and the panel builds those rows
// itself.  A caller naming `library` in `filter.kinds` gets the FILES, which is
// what a dialog opening or saving one wants.

// Every file under a folder, at any depth
export const count = node =>
  node.files.length + node.dirs.reduce((n, d) => n + count(d), 0)


export const sources = () =>
  Object.entries(SOURCES).map(([source, spec]) => ({source, label: spec.label}))


// Libraries only where they are asked for as FILES: the left panel draws the
// loaded ones itself (see LibraryTree.libRows), the browser lists the files
export const kindsFor = (source, libraries = false) =>
  Object.keys(KINDS).filter(kind =>
    (libraries || kind != 'library') && registry.carries(source, kind))


export const matches = (item, text) =>
  !text || `${item.kind} ${item.path}`.toLowerCase().includes(text)


// How big an item is, as a row or a preview says it
export const sizeText = size => size < 1024 ? `${size} B`
  : size < 1048576 ? `${(size / 1024).toFixed(0)} KB`
  : size < 1073741824 ? `${(size / 1048576).toFixed(1)} MB`
  : `${(size / 1073741824).toFixed(1)} GB`


// How long a clip runs: tenths under a minute, then m:ss and h:mm:ss
export function secText(sec) {
  if (sec < 59.95) return `${sec.toFixed(1)}s`

  const t = Math.round(sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor(t / 60) % 60
  const s = String(t % 60).padStart(2, '0')

  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}


// Folders then files, depth first.  The gallery takes `dirsOnly`: its tree
// navigates and its grid shows the files, so a file row there would be a
// second, worse way to pick one.
export function fileRows(base, files, depth, isOpen, dirsOnly) {
  const out  = []
  const walk = (node, depth) => {
    for (const dir of node.dirs) {
      const key = `${base}/${dir.path}`
      out.push({key, depth, type: 'dir', label: dir.name, count: count(dir),
        hasDirs: !!dir.dirs.length, dir: {...dir, base}})
      if (isOpen(key)) walk(dir, depth + 1)
    }

    if (dirsOnly) return

    for (const file of node.files)
      out.push({key: file.uri, depth, type: 'item', label: file.name,
        item: file})
  }

  walk(tree(files), depth)

  return out
}


// One source's kinds, each with its folders under it.  `filter` is
// {kind, text, kinds} -- `kinds` being the whole of what a place offers, where
// the browser is for one (see engine/mediaPlaces.js), and `kind` the one
// narrowed to within it.
export function kindRows(items, source, opts) {
  const {filter, isOpen, depth = 1, dirsOnly, libraries} = opts
  const out = []

  // An explicit set says what it wants, libraries included; without one the
  // default view is what applies
  const kinds = filter.kinds
    ? filter.kinds.filter(k => registry.carries(source, k))
    : kindsFor(source, libraries)

  for (const kind of kinds) {
    if (filter.kind && filter.kind != kind) continue

    const files = items.filter(i =>
      i.source == source && i.kind == kind && matches(i, filter.text))

    // An empty kind is noise -- unless it is one being asked for, where it is
    // the answer: the branch a file is dropped on to force its kind, and the
    // folder a save with nothing in it yet has to be able to land in
    if (!files.length && filter.kind != kind && !filter.kinds?.includes(kind))
      continue

    // Counted in files: a folder marker is how an empty folder exists, not
    // something in the library (see LibraryStore.mkdir)
    const key = `${source}/${kind}`
    out.push({key, depth, type: 'kind', kind, source,
      label: KINDS[kind].label, icon: KINDS[kind].icon,
      count: files.filter(f => !f.dir).length, files})

    if (!isOpen(key)) continue

    // Folders and items carry their slot, so a caller holding one row knows
    // what source and kind it came from without walking back up
    for (const row of fileRows(key, files, depth + 1, isOpen, dirsOnly))
      out.push({...row, source, kind})
  }

  return out
}
