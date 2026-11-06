import WaveTable from '../algo/WaveTable.js'
import {KINDS}   from './mediaKinds.js'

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

    // What shipped is what shipped: the registry refuses every write, so this
    // implements none of them.  `save` below is the exception and is not one of
    // these -- it is a developer editing source (see docs/Storage.md).
    this.writable = false
  }


  // Which kinds this source has at all.  Only some of them ship: there is no
  // shipped EQ setting (the presets are a module) and no shipped recording.
  //
  // A QUESTION FOR THE STORE, not a string compared against 'disk'.  It was
  // `source != 'disk' || spec.disk`, written out in three places, which a third
  // source would have had to be added to in all three.
  carries(kind) {return !!KINDS[kind]?.disk}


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


  // Every file's id, read once, so a shipped file is referred to as one of the
  // user's own is (see server/assetIds.js, MediaRegistry.parse).  Without a
  // server to ask there are none, and what ships is reached by path.
  open() {return this.opening ??= this.readIds()}


  async readIds() {
    this.ids   = new Map     // id -> {kind, path}
    this.paths = new Map     // kind/path -> id

    try {
      const rsp = await fetch(BASE + 'ids')
      if (!rsp.ok) return

      for (const [id, [kind, path]] of Object.entries(await rsp.json())) {
        this.ids.set(id, {kind, path})
        this.paths.set(`${kind}/${path}`, id)
      }
    } catch (e) {console.log(`No shipped media ids: ${e.message}`)}
  }


  idOf(kind, path) {return this.paths?.get(`${kind}/${path}`)}
  locate(id)       {return this.ids?.get(id)}


  // Every audio file that ships, by its blob hash (see server/blobIndex.js),
  // read once
  hashes() {
    return this.blobs ??= fetch(BASE + 'blobs').then(r => r.ok ? r.json() : {})
      .catch(() => ({}))
  }


  // What ships of a `blob:` reference: the file whose bytes those are, or null
  async blob(hash) {
    const at = (await this.hashes())[hash]
    return at ? this.load(...at) : null
  }


  // ...and the hash of a file that ships, for what refers to it by path
  async hashOf(kind, path) {
    const all = await this.hashes()
    return Object.keys(all).find(h => all[h][0] == kind && all[h][1] == path)
      ?? null
  }


  // [{path, size, mtime}], sorted, paths relative to the kind's root
  list(kind) {
    return this.lists[kind] ??= this.fetch('list', kind)
      .then(rsp => rsp.json())
      .catch(err => {delete this.lists[kind]; throw err})
  }


  // The listing entry, which is the whole of what a file here has: there is no
  // record beside it the way a stored item carries one
  async get(kind, path) {
    return (await this.list(kind)).files.find(f => f.path == path) ?? null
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
