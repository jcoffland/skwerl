import {KINDS, SOURCES, tree} from './MediaRegistry.js'

// Row model for a media tree: source over kind over folders over items,
// flattened, so it renders as one scrolling list at any depth.  The left panel
// and the gallery dialog are the same tree drawn two ways, so they build their
// rows here.
//
// Only what is open is turned into rows -- the media tree runs to thousands of
// files and a fully expanded one would be that many DOM nodes.
//
// Component libraries are not here: they are containers of components rather
// than files, and only the panel opens them.

const count = node =>
  node.files.length + node.dirs.reduce((n, d) => n + count(d), 0)


export const sources = () =>
  Object.entries(SOURCES).map(([source, spec]) => ({source, label: spec.label}))


export const kindsFor = source =>
  Object.entries(KINDS)
    .filter(([kind, spec]) => kind != 'library' && (source != 'disk' || spec.disk))
    .map(([kind]) => kind)


export const matches = (item, text) =>
  !text || `${item.kind} ${item.path}`.toLowerCase().includes(text)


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


// One source's kinds, each with its folders under it.  `filter` is {kind, text}.
export function kindRows(items, source, opts) {
  const {filter, isOpen, depth = 1, dirsOnly} = opts
  const out = []

  for (const kind of kindsFor(source)) {
    if (filter.kind && filter.kind != kind) continue

    const files = items.filter(i =>
      i.source == source && i.kind == kind && matches(i, filter.text))

    // An empty kind is noise -- unless it is the one being asked for, where it
    // is the answer, and the branch a file is dropped on to force its kind
    if (!files.length && filter.kind != kind) continue

    // Counted in files: a folder marker is how an empty folder exists, not
    // something in the library (see UserMedia.mkdir)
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
