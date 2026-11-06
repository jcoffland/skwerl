import user from './LibraryStore.js'
import disk from './MediaLibrary.js'
import {hashOf} from './blobHash.js'

// What documents carry (see docs/Storage.md, The blob table): the audio they
// refer to by hash, `blob:<hash>`, and the documents they hold copies of,
// `doc:<kind>/<id>` -- two sources of the registry beside the library and what
// ships, listing nothing, reached only through the references.
//
// Each is one index over every document loaded -- the project, the libraries,
// a document opened -- learned from their tables (see learn).  A hash is the
// bytes, so two tables naming one agree on what it is; a carried document's
// id is minted where it is copied in (see blobTable.reid), so two containers
// never share one.  What a container carries is decided when it is written,
// by what it reaches (see blobTable.writeTables).

// `<id>/<name>`: a path whose last part is the name, so an extension says what
// it is as a path in the library does
const idOf   = path => path.split('/')[0]
const pathOf = (id, name) => name ? `${id}/${name}` : id


// Bytes by their hash: what this browser has, else what ships, else the
// account's (`remote`, set by sync while signed in), else what the open link
// shares (`shared`, see share.js) -- kept here once fetched, checked against
// their name
class Blobs {
  constructor() {
    this.info     = new Map   // hash -> {kind, name, meta}
    this.writable = false
    this.readOnly = 'Audio is never changed in place: save it as a new file'
    this.remote   = null      // hash -> Promise<Blob>
    this.shared   = null      // ...through a link
  }


  carries() {return false}
  learn(hash, entry) {if (!this.info.has(hash)) this.info.set(hash, entry)}

  at(hash) {
    const i = this.info.get(hash)
    return {source: 'blob', kind: i?.kind ?? 'sample',
      path: pathOf(hash, i?.name), hash}
  }

  uriOf(kind, path) {return `blob:${idOf(path)}`}


  async get(kind, path) {
    const hash = idOf(path), i = this.info.get(hash)
    return {path, hash, mtime: 0, meta: i?.meta ?? {}, done: true}
  }


  async load(kind, path) {
    const hash = idOf(path)
    const here = await user.blob(hash) ?? await disk.blob?.(hash)
    if (here) return here

    let data = null
    for (const from of [this.remote, this.shared].filter(Boolean))
      try {data = await from(hash); break} catch (e) {}

    if (!data) throw new Error('Not on this device: sign in to fetch it')
    if (await hashOf(data) != hash) throw new Error('Fetched bytes are not it')

    await user.putBlob(data)
    return data
  }


  preview(kind, path) {return user.previewOf(idOf(path))}
  putPreview(kind, path, data) {return user.putPreviewOf(idOf(path), data)}
}


// The documents containers carry, by id, edited in place: a write here is the
// container's to save (see App, `doc` changes)
class Docs {
  constructor() {
    this.docs      = new Map   // id -> {kind, name, from, doc}
    this.listeners = new Set
    this.writable  = true
  }


  carries() {return false}
  learn(id, entry) {this.docs.set(id, entry)}
  entry(id) {return this.docs.get(id)}

  at(kind, id) {
    const d = this.docs.get(id)
    return {source: 'doc', kind: d?.kind ?? kind, path: pathOf(id, d?.name),
      ...(d ? {} : {missing: true})}
  }

  uriOf(kind, path) {return `doc:${kind}/${idOf(path)}`}


  onChange(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }


  async get(kind, path) {
    const d = this.docs.get(idOf(path))
    return d && {path, size: 0, mtime: 0, meta: {}, done: true}
  }


  async load(kind, path) {
    const d = this.docs.get(idOf(path))
    if (!d) throw new Error('Not carried here')
    return JSON.stringify(d.doc)
  }


  async put(kind, path, data) {
    const id = idOf(path), d = this.docs.get(id)
    if (!d) throw new Error('Not carried here')

    const text = typeof data == 'string' ? data : await data.text()
    this.docs.set(id, {...d, doc: JSON.parse(text)})
    for (const fn of this.listeners) fn(kind, path)
    return path
  }
}


export const blobs = new Blobs
export const docs  = new Docs


// A container's tables learned: what its references mean
export function learn(container) {
  for (const [hash, entry] of Object.entries(container?.blobs ?? {}))
    blobs.learn(hash, entry)
  for (const [id, entry] of Object.entries(container?.docs ?? {}))
    docs.learn(id, entry)
}
