import WaveTable from '../algo/WaveTable.js'

// Client for the media directory served under /media (see
// server/MediaServer.js).  This is the only place that knows how media is
// reached, so pointing it at cloud storage later is a change to this file.
//
// Requests are cached as promises, not results: a gallery mounting fifty
// preview cards at once must not fetch the same list fifty times.

// Optional chaining so Node tooling can import this module too
const BASE = (import.meta.env?.BASE_URL ?? '/') + 'media/'

// Kinds the server generates a preview for, and how to read it back.  A kind
// with no entry has none; the caller renders the item itself.
const DECODE = {wavetable: buf => WaveTable.decodePreview(buf)}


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


  // Reduced grid for display, generated and cached server side
  preview(kind, path) {
    if (!DECODE[kind]) return Promise.resolve(null)

    const key = `${kind}/${path}`
    let hit   = this.previews.get(key)

    if (!hit) {
      hit = this.fetch('preview', kind, path)
        .then(rsp => rsp.arrayBuffer())
        .then(DECODE[kind])
        .catch(err => {this.previews.delete(key); throw err})
      this.previews.set(key, hit)
    }

    return hit
  }


  // The media file itself
  async load(kind, path) {
    return (await this.fetch('file', kind, path)).arrayBuffer()
  }


  // Write one back.  Dev only and libraries only -- a shipped library is source
  // and is edited in place, the way a class face is (see server/MediaServer,
  // engine/Libraries.store).  There is no route to this in a build, which is
  // what makes trying it there an error rather than a silent no-op.
  async save(kind, path, text) {
    const url = this.url('file', kind, path)
    const rsp = await fetch(url, {method: 'PUT',
      headers: {'Content-Type': 'application/json'}, body: text})
    const out = await rsp.json().catch(() => ({}))

    if (!rsp.ok) throw new Error(out.error || `${rsp.status} ${rsp.statusText}`)

    return out.written
  }


}


export default new MediaLibrary()
