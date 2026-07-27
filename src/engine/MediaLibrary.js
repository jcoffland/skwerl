import WaveTable from '../algo/WaveTable.js'

// Client for the media directory served under /media (see
// tools/MediaServer.js).  This is the only place that knows how media is
// reached, so pointing it at cloud storage later is a change to this file.
//
// Requests are cached as promises, not results: a gallery mounting fifty
// preview cards at once must not fetch the same list fifty times.

// Optional chaining so Node tooling can import this module too
const BASE = (import.meta.env?.BASE_URL ?? '/') + 'media/'


class MediaLibrary {
  constructor() {
    this.lists    = {}          // kind -> Promise<{files}>
    this.previews = new Map()   // `kind/path` -> Promise<preview>
  }


  url(action, kind, path = '') {
    return BASE + action + '/' + kind +
      (path ? '/' + path.split('/').map(encodeURIComponent).join('/') : '')
  }


  async fetch(action, kind, path) {
    const url = this.url(action, kind, path)
    const rsp = await fetch(url)
    if (!rsp.ok) throw new Error(`${url}: ${rsp.status} ${rsp.statusText}`)
    return rsp
  }


  // [{path, size, mtime}], sorted, paths relative to the kind's root
  list(kind) {
    return this.lists[kind] ??= this.fetch('list', kind)
      .then(rsp => rsp.json())
      .catch(err => {delete this.lists[kind]; throw err})
  }


  // Reduced rows x cols grid for 3D display, generated and cached server side
  preview(kind, path) {
    const key = `${kind}/${path}`
    let hit   = this.previews.get(key)

    if (!hit) {
      hit = this.fetch('preview', kind, path)
        .then(rsp => rsp.arrayBuffer())
        .then(buf => WaveTable.decodePreview(buf))
        .catch(err => {this.previews.delete(key); throw err})
      this.previews.set(key, hit)
    }

    return hit
  }


  // The media file itself
  async load(kind, path) {
    return (await this.fetch('file', kind, path)).arrayBuffer()
  }


}


// Group a flat listing into {name, path, dirs, files} for a folder view
export function tree(files) {
  const root = {name: '', path: '', dirs: [], files: []}

  for (const file of files) {
    const parts = file.path.split('/')
    const name  = parts.pop()
    let node    = root

    for (const part of parts) {
      let next = node.dirs.find(d => d.name == part)
      if (!next) node.dirs.push(next =
        {name: part, path: node.path ? `${node.path}/${part}` : part,
          dirs: [], files: []})
      node = next
    }

    node.files.push({...file, name})
  }

  return root
}


export default new MediaLibrary()
