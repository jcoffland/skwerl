import disk  from './MediaLibrary.js'
import user  from './LibraryStore.js'
import {blobs, docs, learn} from './Carried.js'
import {reach, reid} from './blobTable.js'
import {baseName, dirOf, joinPath, stemName, isDir}
  from './mediaPath.js'
import {KINDS} from './mediaKinds.js'

// One way to reach every kind of data Skwerl holds, whatever is holding it.
// Sources are `disk` (shipped, read-only), `user` (this browser, and the
// account it syncs with), and what documents carry: `blob` (audio by hash)
// and `doc` (copies of documents) -- see docs/Storage.md and Carried.js.
// Everything above this module works in URIs and never talks to a store
// directly.
//
// What a store has to implement is in docs/Storage.md.  The optional half
// is called through `?.` here and nowhere else: a source that ships things has
// no writes, no folders and no change to announce.

// What a path means, and what the library holds, are the same wherever it is
// held -- so neither is any one store's (see mediaPath.js, mediaKinds.js).
// Re-exported, so nothing that reads them had to move.
export {baseName, dirOf, joinPath, stemName, hidden, DIR, isDir}
  from './mediaPath.js'
export {KINDS} from './mediaKinds.js'

export const SOURCES = {disk: {label: 'Skwerl'}, user: {label: 'Local'}}

const providers = {disk, user, blob: blobs, doc: docs}

const URI = /^(\w+):(\w+)\/(.+)$/


// `disk:wavetable/cymatics/Bass/Growl 01.wav`.  A bare path is a disk wavetable:
// it is how every project written so far stores one.
//
// The user's own and what ships are `asset:<kind>/<id>`, and read back as where
// that asset is NOW -- so a reference survives the item being moved or renamed
// (see docs/Storage.md).  An id neither has reads back with the id for a path,
// which no store has, and `missing` -- and `gone`, the path it had, where it
// was deleted here.
export function parse(uri) {
  if (!uri) return null
  if (uri.startsWith('blob:')) return blobs.at(uri.slice(5))

  const m = URI.exec(uri)
  if (m?.[1] == 'doc') return docs.at(m[2], m[3])
  if (m?.[1] == 'asset' && KINDS[m[2]]) {
    const mine = user.locate(m[3])
    if (mine?.path != undefined)
      return {source: 'user', kind: mine.kind, path: mine.path, id: m[3]}

    const ship = disk.locate(m[3])
    if (ship) return {source: 'disk', kind: ship.kind, path: ship.path, id: m[3]}

    return {source: 'user', kind: m[2], path: m[3], id: m[3], missing: true,
      gone: mine?.gone}
  }

  if (m && providers[m[1]] && KINDS[m[2]])
    return {source: m[1], kind: m[2], path: m[3]}

  return {source: 'disk', kind: 'wavetable', path: uri}
}


// ...and back.  An item with an id is named by it, wherever it is.
export function format(source, kind, path) {
  const as = providers[source]?.uriOf?.(kind, path)
  if (as) return as

  const id = providers[source]?.idOf?.(kind, path)
  return id ? `asset:${kind}/${id}` : `${source}:${kind}/${path}`
}


// A reference by path, as its id: what a file saved before there were ids
// holds (see upgrade.fixRefs) -- `user:` and `disk:` uris, and the bare path an
// old project meant a shipped wavetable by.  One with no id, as it was.
export function idRef(uri) {
  if (typeof uri != 'string' || uri.startsWith('asset:')) return uri

  const at = parse(uri)
  const to = format(at.source, at.kind, at.path)
  return to.startsWith('asset:') ? to : uri
}


// A document going into a store, with what it carries: every copy it refers
// to under an id of its own and its blobs listed, so it reads anywhere -- a
// container shares no id with another (see blobTable.reid).  What is not a
// document, carries nothing, or lists all it carries already goes as it is.
async function tabled(data) {
  const text = typeof data == 'string' ? data
    : data instanceof Blob && data.size < 64 << 20 ? await data.text() : null
  if (text == null || !/(blob|doc):/.test(text)) return data

  let doc
  try {doc = JSON.parse(text)} catch (e) {return data}
  if (!doc || typeof doc != 'object') return data

  // A container already, as a project's or a library's save writes it
  const {blobs: b = {}, docs: d = {}, ...body} = doc
  const r = reach(body, id => d[id] ?? docs.entry(id))
  if ([...r.blobs].every(h => b[h]) && [...r.docs].every(id => d[id]))
    return data

  const out = reid(body, {blob: hash => b[hash] ?? blobs.info.get(hash),
    doc: id => d[id] ?? docs.entry(id)})
  learn(out)

  const json = JSON.stringify({...body,
    ...Object.keys(out.blobs).length ? {blobs: out.blobs} : {},
    ...Object.keys(out.docs).length ? {docs: out.docs} : {}},
    null, /\n {2}"/.test(text) ? 2 : 0)
  return typeof data == 'string' ? json : new Blob([json])
}


// Why a reference reads nothing, in words
function missing(at) {
  return new Error(at.gone ? `${baseName(at.gone)} was deleted`
    : `Not in this library: a ${at.kind}`)
}

// One of a file's earlier versions, where it is read (see MediaRegistry.versions)
export function versionURI(uri, version) {
  const {source, kind} = parse(uri)
  return format(source, kind, version.path)
}

// Which of the two wavetable formats a path is.  The extension and not the kind,
// because both live under `wavetable` -- they are the same thing to go looking
// for, and only a reader cares which it got.
export const WT_EXT = '.skwerl-wt'

// ...and a SAMPLE DOCUMENT, which lives under `sample` beside the audio files.
// It holds no audio at all: it names one and says which stretches of it to
// play and what to do to each (see engine/sampleDoc.js).
export const SAMP_EXT = '.skwerl-samp'

export const isWaveDoc = path => !!path && path.endsWith(WT_EXT)
export const isSampleDoc = path => !!path && path.endsWith(SAMP_EXT)


// `kind:curve growl` -- either half may be missing
export function parseQuery(query) {
  const words = []
  let kind    = null

  for (const word of String(query || '').trim().split(/\s+/)) {
    const m = /^kind:(\w+)$/.exec(word)
    if (m && KINDS[m[1]]) kind = m[1]
    else if (word) words.push(word.toLowerCase())
  }

  return {kind, text: words.join(' ')}
}


// Group a flat listing into {name, path, dirs, files} for a folder view.  A
// folder marker makes the folder it names and nothing else, which is how an
// empty one is reached at all (see LibraryStore.mkdir).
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

    if (!file.dir) node.files.push({...file, name})
  }

  return root
}


class MediaRegistry {
  constructor() {
    // Overwriting is asked about in one place: every write the user asks for
    // goes through put(), while one nothing asked for -- the session project, a
    // library's own persistence, a recording -- goes through write().  The UI
    // installs the hook; without one a write just proceeds.
    this.confirm = null

    // Where a write that names no source goes.  `user`, the only writable one;
    // it goes away when there is one library (see docs/Storage.md).
    this.defaultSource = 'user'
  }


  // The user's library open and what ships named, which is what the uris are
  // read through
  ready() {return Promise.all([user.open(), disk.open()])}


  store(source = this.defaultSource) {
    const s = providers[source]
    if (!s) throw new Error(`Unknown media source: ${source}`)
    return s
  }


  // ...and one that can be written to.  Shipped media is what shipped, and
  // someone else's says so itself.
  writeStore(source) {
    const store = this.store(source)
    if (!store.writable)
      throw new Error(store.readOnly ?? 'Built-in media is read-only')
    return store
  }


  // Whether a source has a kind at all, which is the source's own answer --
  // the shipped set holds no EQ settings and no recordings, and a third source
  // will have a list of its own.  The one place that question is asked.
  carries(source, kind) {
    return !!KINDS[kind] && !!this.store(source).carries(kind)
  }


  // Which source/kind pairs exist at all
  *slots(filter = {}) {
    for (const source of Object.keys(providers)) {
      if (filter.source && filter.source != source) continue

      for (const kind of Object.keys(KINDS)) {
        if (filter.kind && filter.kind != kind) continue
        if (!this.carries(source, kind)) continue
        yield {source, kind}
      }
    }
  }


  // Every item a filter allows, flat.  A source that cannot be reached is
  // reported as empty rather than failing the whole listing: no media server
  // in a bare checkout must not empty the user's own library.
  //
  // `dirs` asks for folder markers along with the files -- what a tree wants
  // and a listing of media does not.
  async list(filter = {}) {
    const jobs = [...this.slots(filter)].map(async ({source, kind}) => {
      let files = []

      try {files = (await this.store(source).list(kind)).files}
      catch (e) {
        console.log(`No ${source} ${kind} media: ${e.message}`)
        return []
      }

      return files.map(f => ({...f, source, kind, dir: isDir(f.path),
        name: baseName(f.path), uri: format(source, kind, f.path)}))
    })

    const items = (await Promise.all(jobs)).flat()
      .filter(i => filter.dirs || !i.dir)
    const want  = filter.text?.toLowerCase()

    return want
      ? items.filter(i => `${i.kind} ${i.path}`.toLowerCase().includes(want))
      : items
  }


  // --- One item ------------------------------------------------------------
  raw(uri) {
    const at = parse(uri)
    if (at.missing) return Promise.reject(missing(at))

    return this.store(at.source).load(at.kind, at.path)
  }


  // The record -- size, mtime, meta -- without reading what is in it.  A file
  // on disk has only what its listing said.
  item(uri) {
    const {source, kind, path} = parse(uri)
    return this.store(source).get(kind, path)
  }


  async bytes(uri) {
    const data = await this.raw(uri)
    if (data instanceof ArrayBuffer) return data
    if (typeof data == 'string') return new TextEncoder().encode(data).buffer
    return data.arrayBuffer()
  }


  // ...and what a document read carries learned, so what it refers to reads
  // for whoever reads it next (see Carried.js)
  async text(uri) {
    const data = await this.raw(uri)
    const text = typeof data == 'string' ? data
      : data instanceof ArrayBuffer ? new TextDecoder().decode(data)
      : await data.text()

    if (/"(blobs|docs)"\s*:/.test(text))
      try {learn(JSON.parse(text))} catch (e) {}

    return text
  }


  async json(uri) {return JSON.parse(await this.text(uri))}


  // Whatever the source has ready; null means the caller should render the
  // item itself.  Disk previews are generated server-side, user previews are
  // generated in the browser and cached on write.
  async preview(uri) {
    const {source, kind, path} = parse(uri)

    try {return await this.store(source).preview(kind, path)}
    catch (e) {return null}
  }


  // One built here, offered back to the store holding the item.  A source that
  // caches nothing drops it, and it is made again next session.
  putPreview(uri, data) {
    const {source, kind, path} = parse(uri)
    return this.store(source).putPreview?.(kind, path, data)
  }


  // --- Writing -------------------------------------------------------------
  async exists(kind, path, source) {
    return !!await this.store(source).get(kind, path)
  }


  // A write the user asked for, so the overwrite question is asked here and
  // nowhere else.  Returns null if it was declined, so a caller can tell that
  // from a write.
  async put(kind, path, data, meta, source) {
    if (this.confirm && await this.exists(kind, path, source) &&
      !await this.confirm(kind, path)) return null

    return this.write(kind, path, data, meta, source)
  }


  // ...and one nothing asked for: an autosave, a library persisting itself, a
  // project installing its own media.  There is no slot to defend.  Either
  // keeps what it replaces where the kind has versions (see
  // LibraryStore.history).
  async write(kind, path, data, meta, source) {
    return this.writeStore(source).put(kind, path,
      await tabled(data), meta)
  }


  // A file's versions go with it: they are its own (see LibraryStore)
  async remove(uri) {
    const {source, kind, path} = parse(uri)
    return this.writeStore(source).remove(kind, path)
  }


  // --- Versions ------------------------------------------------------------
  // What a file was each time it was saved, newest first, each read at a
  // dotted path beside it (see mediaPath.versionPath).  A source that ships
  // things has none.
  async versions(uri) {
    const {source, kind, path} = parse(uri)
    return await this.store(source).versions?.(kind, path) ?? []
  }


  // ...and one of them gone for good
  removeVersion(uri, version) {
    const {source, kind, path} = parse(uri)
    return this.writeStore(source).dropVersion(kind, path, version.stamp)
  }


  // A version of `path` as it was at `stamp`, of what `read` gives: a document
  // that is not a stored file of its own -- a library entry lives in its
  // library's (see Libraries.keepEntry).  Thinned by the store.
  addVersion(kind, path, stamp, read, meta, source) {
    return this.writeStore(source).addVersion(kind, path, stamp, read,
      meta ?? {})
  }


  // Somewhere else in the same kind.  What an item IS does not change with the
  // folder it sits in, and one of the user's own is referred to by its id, so
  // nothing that refers to it notices -- unless it is referred to by path (an old
  // project's `user:` uri), which a move breaks as it always did.
  //
  // A move can land on something, so it asks the same question a save does and
  // in the same place (see put).  Null means it was declined, so a caller can
  // tell that from a move that happened.
  //
  // The store refuses to move onto an occupied path rather than deciding for
  // itself what an overwrite means, so what stood there is dropped here first
  // -- after the answer, never before it.
  async move(uri, dest) {
    const {source, kind, path} = parse(uri)
    if (dest == path) return uri

    const store = this.writeStore(source)

    if (await this.exists(kind, dest, source)) {
      if (this.confirm && !await this.confirm(kind, dest)) return null
      await this.remove(format(source, kind, dest))
    }

    await store.move(kind, path, dest)

    return format(source, kind, dest)
  }


  // Everything under a folder, re-keyed -- which is what renaming one is.  A
  // folder is a prefix rather than a thing, so there is nothing to rename: the
  // marker that makes an empty one exist is an item like any other and travels
  // with the rest (see mediaPath.DIR).
  //
  // `onClash` is asked ONCE, with every path already taken at the destination,
  // and answers whether to replace them -- a folder-full of separate dialogs is
  // not a question, it is an obstacle.  Without one a collision refuses the
  // whole rename rather than quietly writing over anything.
  //
  // Returns how many items moved, or null if it was declined.
  async moveDir(kind, path, dest, source, onClash = null) {
    const store = this.writeStore(source)
    const from  = `${path}/`

    const jobs = (await store.all(kind))
      .filter(i => i.path.startsWith(from))
      .map(i => ({from: i.path, to: `${dest}/${i.path.slice(from.length)}`}))
      .filter(j => j.to != j.from)

    if (!jobs.length) return 0

    const taken = new Set()
    for (const job of jobs)
      if (await store.get(kind, job.to)) taken.add(job.to)

    if (taken.size && !await onClash?.([...taken])) return null

    // All of what is replaced first, and its versions with it (see remove):
    // left behind, they would read as the history of what took its place
    for (const path of taken)
      await this.remove(format(source ?? this.defaultSource, kind, path))
    for (const job of jobs) await store.move(kind, job.from, job.to)

    return jobs.length
  }


  // A name nothing has, beside the one asked for: `kick.wav`, else `kick 2.wav`
  async free(kind, path, source) {
    if (!await this.exists(kind, path, source)) return path

    const name = baseName(path), stem = stemName(path)
    const ext  = name.slice(stem.length)

    for (let i = 2; ; i++) {
      const next = joinPath(dirOf(path), `${stem} ${i}${ext}`)
      if (!await this.exists(kind, next, source)) return next
    }
  }


  mkdir(kind, path, source) {return this.writeStore(source).mkdir(kind, path)}


  removeDir(kind, path, source) {
    return this.writeStore(source).removeDir(kind, path)
  }


  // Anything that adds or drops an item says so here, so a view of the library
  // does not have to be told by whoever happened to write it.  The SOURCE comes
  // with it: a listener holding something derived from an item needs the uri,
  // and the source is half of one.
  onChange(fn) {
    const offs = Object.entries(providers).map(([source, store]) =>
      store.onChange?.((kind, path) => fn(source, kind, path))).filter(Boolean)

    return () => offs.forEach(off => off())
  }


  writable(uri) {return !!providers[parse(uri)?.source]?.writable}
}


export default new MediaRegistry
