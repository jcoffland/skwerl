// What a media path MEANS, for every store that holds one.
//
// These used to live in UserMedia, which made the registry depend on the local
// store for rules that are not the local store's: a cloud library hides a
// dotted name and marks an empty folder exactly the same way (see
// docs/File_Access.md).  MediaRegistry re-exports them, so nothing that reads
// them had to move.

export const baseName = path => path.split('/').pop()

// ...and the folder it is in, which is '' at the library's root
export const dirOf = path => {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

// A name in a folder, where the library's root is the empty folder
export const joinPath = (dir, name) => dir ? `${dir}/${name}` : name

// ...and without its extension: what the item was CALLED when it was saved.
// That is the only name a media file carries -- the contents of a curve or a
// pattern hold none -- so it is what anything naming itself after one uses.
export const stemName = path => baseName(path).replace(/\.[^./]+$/, '')

// Dotted names are hidden, matching the disk walker: it is what keeps the
// autosaved session out of the project listing.
export const hidden = path => baseName(path).startsWith('.')

// A folder is part of a path, so one with anything in it needs nothing to
// exist.  An empty one is this: a marker item the tree turns back into a
// folder (see MediaRegistry.tree).  Being an item is also what carries a
// folder through a workspace export.
export const DIR   = '.dir'
export const isDir = path => path.endsWith(`/${DIR}`)

// A saved file's earlier versions sit beside it under a dotted name, so they
// are hidden like any other and one file is all a listing shows.  `stamp` is
// when that version was saved.
export const versionPath = (path, stamp) =>
  joinPath(dirOf(path), `.${baseName(path)}~${stamp}`)

// ...and the stamp back out of one, where it is a version of `path` at all.
// Digits only, so "Song~2.skwerl" is not taken for a version of "Song".
export function stampOf(path, v) {
  const pre = versionPath(path, '')
  const t   = v.startsWith(pre) ? v.slice(pre.length) : ''
  return /^\d+$/.test(t) ? +t : undefined
}

// ...and whether a path is a version of anything
export const isVersion = path => /^\.[^/]*~\d+$/.test(baseName(path))
