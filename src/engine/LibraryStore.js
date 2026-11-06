import {hidden, isDir, versionOf, versionPath, DIR} from './mediaPath.js'
import {KINDS}  from './mediaKinds.js'
import {hashOf} from './blobHash.js'
import {thin}   from './versions.js'

// The user's library in this browser (see docs/Storage.md, One library): one
// database an account, and one signed out.  An ENTRY is where something is
// kept -- a path in a kind -- and holds a DOCUMENT or a BLOB:
//
//  - A document is JSON, its saves VERSIONS of their own, the head the latest.
//    Written as text, or to a `.skwerl` path.
//  - A blob is bytes named by their hash, held once however many entries hold
//    them.  A blob has no versions: its hash is what it is.
//
// An entry's id never changes: an overwrite keeps it, a move is its `path`.
// Addressed by (kind, path), as the registry asks, and by id through its uris
// (see MediaRegistry.parse), the two tied by an index held in memory.
//
// Deleting leaves a TOMBSTONE: the id, the kind and the path it had as `gone`,
// so what still refers to it can say what was deleted.  Hidden items, folder
// markers and holders go outright: nothing refers to them.
//
// A version is read at its dotted path beside the file (mediaPath.versionPath),
// stamped with when it was saved.  A version of what is not a file of its own
// -- a library entry, which lives in its library -- is kept on a HOLDER: an
// entry with versions, no head, listed nowhere.
//
// A blob is kept while an entry holds it or a version or a scratch lists it in
// its blob table (see blobTable.js); then it goes, with its bytes and its
// preview.  Bytes are written in chunks under a data id; an item written as it
// arrives -- a recording -- is chunks under one of its own until it is
// finished, hashed, and either becomes a blob or, being bytes already held, is
// dropped for the one there.

const VER     = 2
const LIBRARY = 'library'    // id -> {id, kind, path, hash, head, size, mtime,
                             //   meta, done, writing, holder, dirty, rev}
                             //   or a tombstone {id, kind, gone, deleted}
const VERSION = 'versions'   // id -> {id, entry, saved, json, meta, blobs,
                             //   push, share}  or a tombstone {id, entry,
                             //   saved, dropped, push}
const SCRATCH = 'scratch'    // id -> {id, entry, json, blobs, touched, push}
const BLOBS   = 'blobs'      // hash -> {hash, data, size, up}
const DATA    = 'chunks'     // [data, seq] -> {data, seq, chunk}
const PREV    = 'previews'   // key -> {hash, data}

const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


const done = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onerror    = () => reject(tx.error)
  tx.onabort    = () => reject(tx.error)
})


// Arrays sort after strings, so [kind, []] is past every [kind, <path>]
const kindRange = kind => IDBKeyRange.bound([kind], [kind, []])
const dataRange = id =>
  IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])
const savesOf   = id => IDBKeyRange.bound([id, 0], [id, Infinity])

const STALE = 30 * 24 * 3600e3

const sizeOf = data => data?.size ?? data?.byteLength ?? data?.length ?? 0
const uuid   = () => crypto.randomUUID()
const where  = (kind, path) => `${kind}/${path}`

// What is a document: anything written to a Skwerl file, or text that is
// JSON -- other text is bytes like any (Joseph, 2026-11-06: documents are JSON)
const isJSON = text => {
  try {JSON.parse(text); return true} catch (e) {return false}
}
const isDoc = (path, data) => /\.skwerl(-[\w-]+)?$/.test(path) ||
  typeof data == 'string' && isJSON(data)

const textOf = async data => typeof data == 'string' ? data
  : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : data.text()

// The hashes a document's blob table lists, which keep those blobs here
function tableOf(json) {
  try {return Object.keys(JSON.parse(json)?.blobs ?? {})}
  catch (e) {return []}
}

// A preview is of what an entry holds now
const previewKey = rec => rec?.hash ?? rec?.head


// A change here, for sync to take to the account: an entry's `dirty` counted
// up -- a push that sent all of it puts it back to 0, but only if it is still
// at the count it read, so a change mid-push is left to the next one -- and a
// version or a scratch marked `push` until it is sent (see sync.js)
const touch = (rec, was = rec) => {
  rec.dirty = (was?.dirty ?? 0) + 1
  if (was?.rev != undefined) rec.rev = was.rev
  return rec
}


class LibraryStore {
  constructor(name = 'skwerl-library-local') {
    this.listeners = new Set()
    this.writable  = true
    this.synced    = false     // an account's, sync running (see sync.js)
    this.remote    = null      // hash -> Promise<Blob>, from the account
    this.sharing   = null      // the link a save is a remix of (see share.js)
    this.fetching  = new Map() // hash -> Promise<data id>
    this.use(name)
  }


  // Another database: an account signed in to, or out of.  Everything that
  // was read of the last one is forgotten, and every view told.
  use(name) {
    if (name == this.name) return
    this.db?.close()

    this.name     = name
    this.opening  = null
    this.db       = null
    this.lists    = {}          // kind -> Promise<{kind, files}>
    this.writing  = new Map()   // kind/path -> data id, while it is written
    this.ids      = new Map()   // id -> {kind, path, gone}
    this.paths    = new Map()   // kind/path -> id

    for (const kind of Object.keys(KINDS)) this.changed(kind, '')
  }


  // Everything: a kind the app has is a kind you can keep one of
  carries(kind) {return true}


  // Anything that adds or drops an item announces it, so a view of the library
  // refreshes itself whoever did the writing.  Progress on a recording does
  // not count -- a clip appears when it is finalized, not every five seconds.
  onChange(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }


  changed(kind, path) {for (const fn of this.listeners) fn(kind, path)}


  // Once, however many ask at once: the index is read in with it
  open() {return this.opening ??= this.connect()}


  async connect() {
    const open = indexedDB.open(this.name, VER)

    open.onupgradeneeded = e => {
      const db = open.result, tx = open.transaction

      if (e.oldVersion < 1) {
        const lib = db.createObjectStore(LIBRARY, {keyPath: 'id'})
        lib.createIndex('path', ['kind', 'path'], {unique: true})
        lib.createIndex('hash', 'hash')

        const ver = db.createObjectStore(VERSION, {keyPath: 'id'})
        ver.createIndex('entry', ['entry', 'saved'])
        ver.createIndex('blobs', 'blobs', {multiEntry: true})

        db.createObjectStore(SCRATCH, {keyPath: 'id'})
          .createIndex('blobs', 'blobs', {multiEntry: true})
        db.createObjectStore(BLOBS, {keyPath: 'hash'})
        db.createObjectStore(DATA, {keyPath: ['data', 'seq']})
        db.createObjectStore(PREV, {keyPath: 'hash'})
      }

      // What sync reads.  Nothing was sent before there was any, so all of
      // it is to be.
      if (e.oldVersion < 2) {
        const mark = (name, index, field) => {
          const os = tx.objectStore(name)
          os.createIndex(index, field)
          if (e.oldVersion) os.getAll().onsuccess = r => {
            for (const rec of r.target.result) os.put({...rec, [field]: 1})
          }
        }
        mark(LIBRARY, 'dirty', 'dirty')
        mark(VERSION, 'push', 'push')
        mark(SCRATCH, 'push', 'push')
      }
    }

    const db = await req(open)
    const recs = await req(db.transaction(LIBRARY).objectStore(LIBRARY)
      .getAll())
    for (const rec of recs) this.note(rec)

    return this.db = db
  }


  // The index the registry's uris are read through (see MediaRegistry.parse)
  note(rec) {
    this.ids.set(rec.id, {kind: rec.kind, path: rec.path, gone: rec.gone})
    if (rec.path != undefined) this.paths.set(where(rec.kind, rec.path), rec.id)
  }


  unnote(rec) {
    this.ids.delete(rec.id)
    if (this.paths.get(where(rec.kind, rec.path)) == rec.id)
      this.paths.delete(where(rec.kind, rec.path))
  }


  idOf(kind, path) {return this.paths.get(where(kind, path))}
  locate(id)       {return this.ids.get(id)}


  async tx(names, mode = 'readonly') {
    return (await this.open()).transaction(names, mode)
  }


  async store(name, mode) {
    return (await this.tx(name, mode)).objectStore(name)
  }


  // Ask the browser not to evict us under storage pressure.  Chrome decides
  // from site engagement without prompting, so this can only be requested.
  async persist() {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return navigator.storage.persist()
  }


  async usage() {
    const est = await navigator.storage?.estimate?.() ?? {}
    return {usage: est.usage ?? 0, quota: est.quota ?? 0}
  }


  // --- Items ---------------------------------------------------------------
  async record(kind, path) {
    return req((await this.store(LIBRARY)).index('path').get([kind, path]))
  }


  // A document's saves, oldest first -- `all`, with what was dropped here
  // and the account has yet to hear of
  async saves(id, store, all = false) {
    const rows = await req((store ?? await this.store(VERSION)).index('entry')
      .getAll(savesOf(id)))
    return all ? rows : rows.filter(s => !s.dropped)
  }


  // A version let go: gone, if it was never sent; else a tombstone until the
  // account has heard (see sync.js), so the next pull does not bring it back
  async bury(row, os) {
    if (row.push) await req(os.delete(row.id))
    else await req(os.put({id: row.id, entry: row.entry, saved: row.saved,
      blobs: [], dropped: true, push: 1}))
  }


  // An item, or one of a document's versions read at its dotted path
  async get(kind, path) {
    const rec = await this.record(kind, path)
    if (rec || !path || !versionOf(path)) return rec

    const v   = versionOf(path)
    const doc = await this.record(kind, v.path)
    const at  = doc && (await this.saves(doc.id))
      .find(s => s.saved == v.stamp && s.id != doc.head)

    return at && {kind, path, version: at.id, size: at.json.length,
      mtime: at.saved, meta: at.meta ?? {}, done: true}
  }


  // Sorted by path, as the disk listing is.  Cached as a promise, not a result:
  // a tree mounting several kinds at once must not scan one of them twice.
  list(kind) {
    return this.lists[kind] ??= this.scan(kind)
      .catch(err => {delete this.lists[kind]; throw err})
  }


  // Every item record, half-written and hidden ones included
  async all(kind) {
    return req((await this.store(LIBRARY)).index('path').getAll(kindRange(kind)))
  }


  async scan(kind) {
    const files = (await this.all(kind))
      .filter(i => i.done && !i.holder && (isDir(i.path) || !hidden(i.path)))
      .sort((a, b) => a.path.localeCompare(b.path))

    return {kind, files}
  }


  invalidate(kind) {delete this.lists[kind]}


  // Where a blob item's bytes are: what it is being written as, or its
  // blob's -- fetched from the account, a name pulled without its bytes
  async dataOf(item) {
    if (item.writing) return item.writing
    if (!item.hash) return null

    const blob = await req((await this.store(BLOBS)).get(item.hash))
    return blob?.data ?? (blob && this.fetched(item.hash))
  }


  // Once, however many ask at once: fetched, checked against its name, kept
  fetched(hash) {
    let got = this.fetching.get(hash)
    if (got) return got

    got = this.fetch(hash).finally(() => this.fetching.delete(hash))
    this.fetching.set(hash, got)
    return got
  }


  async fetch(hash) {
    if (!this.remote) throw new Error('Not on this device: sign in to fetch it')

    const data = await this.remote(hash)
    if (await hashOf(data) != hash) throw new Error(`Fetched bytes are not ${hash}`)

    const tx    = await this.tx([BLOBS, DATA], 'readwrite')
    const blobs = tx.objectStore(BLOBS)
    const blob  = await req(blobs.get(hash))
    if (blob?.data) return blob.data

    const id = uuid()
    tx.objectStore(DATA).put({data: id, seq: 0, chunk: data})
    blobs.put({...blob, hash, data: id, size: sizeOf(data)})
    await done(tx)

    return id
  }


  // A document is its head's JSON, or the version's asked for.  A blob is what
  // was put, unless it was written in pieces -- then it is the Blob they add up
  // to, which is what a recording is.  An item created but not yet written to
  // is empty, not missing: recovery has to be able to look at what a crash left
  // behind.
  async load(kind, path) {
    const item = await this.get(kind, path)
    if (!item) throw new Error(`No such user media: ${kind}/${path}`)

    const row = item.version ?? item.head
    if (row) return (await req((await this.store(VERSION)).get(row))).json

    const id   = await this.dataOf(item)
    const rows = id ? await req((await this.store(DATA)).getAll(dataRange(id)))
      : []
    if (rows.length == 1) return rows[0].chunk

    return new Blob(rows.map(r => r.chunk),
      {type: item.meta?.mime || 'application/octet-stream'})
  }


  // One chunk, by the number it was appended under
  async chunk(kind, path, seq) {
    const item = await this.get(kind, path)
    const id   = item && await this.dataOf(item)
    if (!id) return null

    return (await req((await this.store(DATA)).get([id, seq])))?.chunk ?? null
  }


  // --- Blobs by hash ------------------------------------------------------
  // What a `blob:` reference reads (see Carried.js): bytes this browser has,
  // whatever holds them, or null
  async blob(hash) {
    const blob = await req((await this.store(BLOBS)).get(hash))
    if (!blob?.data) return null

    const rows = await req((await this.store(DATA)).getAll(dataRange(blob.data)))
    return rows.length == 1 ? rows[0].chunk : new Blob(rows.map(r => r.chunk))
  }


  async blobChunk(hash, seq) {
    const blob = await req((await this.store(BLOBS)).get(hash))
    return blob?.data && (await req((await this.store(DATA))
      .get([blob.data, seq])))?.chunk || null
  }


  async hasBlob(hash) {return !!await req((await this.store(BLOBS)).count(hash))}


  // Bytes kept by their hash and nothing else, for the document about to list
  // them: what is not listed by the next sweep goes.  -> the hash
  async putBlob(data) {
    const hash = await hashOf(data)
    const tx   = await this.tx([BLOBS, DATA], 'readwrite')
    await this.hold(tx, hash, data)
    await done(tx)
    return hash
  }


  // Every blob nothing keeps, gone -- what a write abandoned between putBlob
  // and the save listing it -- and scratch untouched for 30 days, at startup
  async sweep() {
    for (const s of await this.scratches())
      if (STALE < Date.now() - s.touched) await this.dropScratch(s.id)

    for (const hash of await req((await this.store(BLOBS)).getAllKeys()))
      await this.collect(hash)
  }


  // --- Writing -------------------------------------------------------------
  // Bytes stored under their hash, unless they already are
  async hold(tx, hash, data) {
    if (await req(tx.objectStore(BLOBS).count(hash))) return

    const id = uuid()
    tx.objectStore(DATA).put({data: id, seq: 0, chunk: data})
    tx.objectStore(BLOBS).put({hash, data: id, size: sizeOf(data)})
  }


  // A save of a document, which keeps what it replaces where the kind has
  // versions and the path is not hidden: the autosaved session is the app's,
  // not a file of anyone's
  history(kind, path) {return !!KINDS[kind]?.versions && !hidden(path)}


  // One complete item.  Replaces whatever was there and keeps its id -- and a
  // document's saves, which this is one more of.  Hashed or read first:
  // nothing that is not a request can be awaited inside a transaction.
  //
  // `as` is what an item brought from elsewhere already was -- installed from
  // a project, or migrated: its time, and its id where nothing here has that
  // id already.  A dotted version path is a version of the file beside it.
  async put(kind, path, data, meta = {}, as = {}) {
    const v = versionOf(path)
    if (v) {
      await this.addVersion(kind, v.path, v.stamp, () => data, meta)
      return path
    }

    const doc  = isDoc(path, data)
    const json = doc && await textOf(data)
    const hash = !doc && await hashOf(data)
    const now  = as.mtime ?? Date.now()

    const tx   = await this.tx([LIBRARY, VERSION, BLOBS, DATA, PREV],
      'readwrite')
    const lib  = tx.objectStore(LIBRARY)
    const vers = tx.objectStore(VERSION)
    const was  = await req(lib.index('path').get([kind, path]))
    const old  = was?.head && !this.history(kind, path)
      ? await req(vers.get(was.head)) : null
    const same = as.id && await req(lib.get(as.id))
    const id   = was?.id ?? (as.id && (!same || same.gone != undefined)
      ? as.id : uuid())

    const rec = touch({id, kind, path, hash: null, head: null,
      size: sizeOf(data), mtime: now, meta, done: true}, was)

    if (doc) {
      rec.head = uuid()
      vers.put({id: rec.head, entry: id, saved: now, json, meta,
        blobs: tableOf(json), push: 1,
        ...this.sharing ? {share: this.sharing} : {}})
      if (old) vers.delete(old.id)
      if (was?.head) tx.objectStore(PREV).delete(was.head)

    } else {
      await this.hold(tx, hash, data)
      rec.hash = hash
    }

    lib.put(rec)
    await done(tx)
    this.note(rec)
    await this.dropped(was, old?.blobs)
    if (doc && this.history(kind, path) && !this.synced) await this.thin(id)
    this.invalidate(kind)
    this.changed(kind, path)

    return path
  }


  // An item under construction: `done` stays false until update() says so.
  // What stood at the path before is replaced, as put() replaces it.  Bytes:
  // nothing written in pieces is a document.
  async create(kind, path, meta = {}) {
    const data = uuid()
    const tx   = await this.tx(LIBRARY, 'readwrite')
    const was  = await req(tx.objectStore(LIBRARY).index('path')
      .get([kind, path]))

    const rec = touch({id: was?.id ?? uuid(), kind, path, hash: null,
      head: null, writing: data, size: 0, mtime: Date.now(), meta, done: false},
      was)
    tx.objectStore(LIBRARY).put(rec)

    await done(tx)
    this.note(rec)
    await this.dropped(was)
    this.writing.set(where(kind, path), data)
    this.invalidate(kind)

    return path
  }


  async append(kind, path, seq, chunk) {
    const data = this.writing.get(where(kind, path)) ??
      (await this.record(kind, path))?.writing
    if (!data) throw new Error(`Not being written: ${kind}/${path}`)

    await req((await this.store(DATA, 'readwrite')).put({data, seq, chunk}))
  }


  // `done: true` finishes an item being written: its chunks are hashed and
  // become its blob, or are dropped for the blob already holding those bytes
  async update(kind, path, fields) {
    const {meta: add, ...rest} = fields
    let hash = null, size = 0

    const item = await this.record(kind, path)
    if (!item) return null

    if (fields.done && item.writing) {
      const bytes = await this.load(kind, path)
      hash = await hashOf(bytes)
      size = sizeOf(bytes)
    }

    const tx  = await this.tx([LIBRARY, BLOBS, DATA], 'readwrite')
    const lib = tx.objectStore(LIBRARY)
    const now = await req(lib.get(item.id))
    if (!now) return null

    // Merge before the assign: `fields` carries the new meta, so assigning it
    // first would leave nothing of the old one to merge with
    Object.assign(now, rest, {meta: add ? {...now.meta, ...add} : now.meta,
      mtime: Date.now()})

    if (hash && now.writing) {
      const blobs = tx.objectStore(BLOBS)

      if (await req(blobs.count(hash)))
        tx.objectStore(DATA).delete(dataRange(now.writing))
      else blobs.put({hash, data: now.writing, size})

      now.hash = hash
      now.size = size
      delete now.writing
      this.writing.delete(where(kind, path))
    }

    lib.put(touch(now))
    await done(tx)
    this.invalidate(kind)
    if (fields.done != undefined) this.changed(kind, path)

    return now
  }


  // What an entry no longer holds: the chunks of a write it abandoned, and its
  // blob, and what its dropped versions listed, if nothing else keeps them
  async dropped(was, tables = []) {
    if (!was) return

    if (was.writing) {
      const tx = await this.tx(DATA, 'readwrite')
      tx.objectStore(DATA).delete(dataRange(was.writing))
      await done(tx)
    }

    for (const hash of new Set([was.hash, ...tables])) await this.collect(hash)
  }


  // A blob nothing keeps any more, gone with its bytes and its preview
  async collect(hash) {
    if (!hash) return

    const tx = await this.tx([LIBRARY, VERSION, SCRATCH, BLOBS, DATA, PREV],
      'readwrite')
    const held = await Promise.all([
      req(tx.objectStore(LIBRARY).index('hash').count(hash)),
      req(tx.objectStore(VERSION).index('blobs').count(hash)),
      req(tx.objectStore(SCRATCH).index('blobs').count(hash))])
    if (held.some(Boolean)) return

    const blob = await req(tx.objectStore(BLOBS).get(hash))
    if (blob?.data) tx.objectStore(DATA).delete(dataRange(blob.data))
    tx.objectStore(BLOBS).delete(hash)
    tx.objectStore(PREV).delete(hash)

    await done(tx)
  }


  // The same item under another path: one field on one record, so its id,
  // its bytes, its versions and its preview all stay as they are
  async move(kind, path, dest) {
    const tx    = await this.tx(LIBRARY, 'readwrite')
    const index = tx.objectStore(LIBRARY).index('path')

    const [item, taken] = await Promise.all(
      [req(index.get([kind, path])), req(index.get([kind, dest]))])

    if (!item)  throw new Error(`No such user media: ${kind}/${path}`)
    if (taken)  throw new Error(`Already here: ${dest}`)

    tx.objectStore(LIBRARY).put(touch({...item, path: dest}))

    await done(tx)
    this.unnote(item)
    this.note({...item, path: dest})
    this.invalidate(kind)
    this.changed(kind, path)
    this.changed(kind, dest)

    return dest
  }


  // An item and its versions.  Announced while the index still has it, so a
  // listener turning the path back into a uri gets the one that was handed out.
  async remove(kind, path, pulled = false) {
    const v = versionOf(path)
    if (v && !await this.record(kind, path))
      return this.dropVersion(kind, v.path, v.stamp)

    const item = await this.record(kind, path)
    if (!item) return

    // ...and one the account has, so the deletion goes there too.  `pulled`
    // is a deletion the account told of: its tombstone is not sent back.
    const keep = item.done && !item.holder && (isDir(path) || !hidden(path)) ||
      item.rev != undefined
    const dead = {id: item.id, kind, gone: path, deleted: Date.now()}
    if (pulled) Object.assign(dead, {dirty: 0, rev: item.rev})
    else touch(dead, item)

    const tx    = await this.tx([LIBRARY, VERSION], 'readwrite')
    const saves = await this.saves(item.id, tx.objectStore(VERSION), true)
    for (const s of saves) tx.objectStore(VERSION).delete(s.id)
    if (keep) tx.objectStore(LIBRARY).put(dead)
    else tx.objectStore(LIBRARY).delete(item.id)
    await done(tx)

    this.writing.delete(where(kind, path))
    this.invalidate(kind)
    this.changed(kind, path)
    this.unnote(item)
    if (keep) this.note(dead)
    await this.dropped(item, saves.flatMap(s => s.blobs ?? []))
  }


  // Everything a listing shows, and the versions of it, which would otherwise
  // be left behind with nothing to be versions of
  async clear(kind) {
    for (const item of await this.all(kind))
      if (item.done && (item.holder || !hidden(item.path) || isDir(item.path)))
        await this.remove(kind, item.path)
  }


  // --- Versions ------------------------------------------------------------
  // What a document was each time it was saved before its head, newest first,
  // each at the dotted path it is read at
  async versions(kind, path) {
    const rec = await this.record(kind, path)
    if (!rec) return []

    return (await this.saves(rec.id)).filter(s => s.id != rec.head)
      .map(s => ({path: versionPath(path, s.saved), stamp: s.saved,
        size: s.json.length, mtime: s.saved, meta: s.meta ?? {}, done: true}))
      .sort((a, b) => b.stamp - a.stamp)
  }


  // A version at `stamp`, of what `read` gives -- of a document that is not a
  // file of its own, kept on a holder (see Libraries.keepEntry).  One save, one
  // version: a stamp already kept is this very save.
  async addVersion(kind, path, stamp, read, meta = {}) {
    const json = await textOf(await read())

    const tx  = await this.tx([LIBRARY, VERSION], 'readwrite')
    const lib = tx.objectStore(LIBRARY)
    const rec = await req(lib.index('path').get([kind, path])) ??
      {id: uuid(), kind, path, hash: null, head: null, size: 0, mtime: stamp,
        meta: {}, done: true, holder: true}

    const saves = await this.saves(rec.id, tx.objectStore(VERSION))
    if (saves.some(s => s.saved == stamp)) return

    tx.objectStore(VERSION).put({id: uuid(), entry: rec.id, saved: stamp,
      json, meta, blobs: tableOf(json), push: 1})
    lib.put(touch(rec))

    await done(tx)
    this.note(rec)
    if (!this.synced) await this.thin(rec.id)
  }


  // Every save of an entry written again as `fn` makes it, its time as it
  // was: what a migration does to what was kept (see migrateRefs.js).  One
  // the account has is immutable there, so it becomes a new version and the
  // old one goes.  -> how many changed.
  async rewrite(id, fn) {
    let n = 0

    for (const row of await this.saves(id)) {
      const json = await fn(row.json)
      if (json == row.json) continue
      n++

      const os  = await this.store(VERSION, 'readwrite')
      const now = {...row, json, blobs: tableOf(json), push: 1,
        ...row.push ? {} : {id: uuid()}}
      await req(os.put(now))
      if (now.id == row.id) continue

      await this.bury(row, os)
      const lib = await this.store(LIBRARY, 'readwrite')
      const rec = await req(lib.get(id))
      if (rec?.head == row.id) await req(lib.put({...rec, head: now.id}))
    }

    return n
  }


  async dropVersion(kind, path, stamp) {
    const rec  = await this.record(kind, path)
    const gone = rec && (await this.saves(rec.id))
      .find(s => s.saved == stamp && s.id != rec.head)
    if (!gone) return

    await this.bury(gone, await this.store(VERSION, 'readwrite'))
    for (const hash of gone.blobs ?? []) await this.collect(hash)
  }


  // A document's saves thinned (see versions.thin), the head always kept
  async thin(id) {
    const rec   = await req((await this.store(LIBRARY)).get(id))
    const saves = await this.saves(id)
    const kept  = new Set(thin(saves.map(s => s.saved)))
    if (!rec) return

    for (const s of saves)
      if (s.id != rec?.head && !kept.has(s.saved))
        await this.dropVersion(rec.kind, rec.path, s.saved)
  }


  // --- Scratch -------------------------------------------------------------
  // What is being worked on, one a project open (see engine/scratch.js): its
  // JSON with a blob table of everything it and its undo use, which keeps
  // those here
  async putScratch(id, json, fields = {}) {
    await req((await this.store(SCRATCH, 'readwrite')).put({id, json,
      blobs: tableOf(json), touched: Date.now(), push: 1, ...fields}))
  }


  async getScratch(id) {return req((await this.store(SCRATCH)).get(id))}


  // Newest first, without what is in them
  async scratches() {
    return (await req((await this.store(SCRATCH)).getAll()))
      .filter(s => !s.dropped).map(({json, ...rest}) => rest)
      .sort((a, b) => b.touched - a.touched)
  }


  // ...gone, or a tombstone where the account has to hear of it
  async dropScratch(id) {
    const was = await this.getScratch(id)
    if (!was || was.dropped) return

    const os = await this.store(SCRATCH, 'readwrite')
    if (this.synced) await req(os.put({id, dropped: true, blobs: [],
      touched: Date.now(), push: 1}))
    else await req(os.delete(id))

    for (const hash of was.blobs ?? []) await this.collect(hash)
  }


  // An entry made a holder of versions again, its head no file's -- that one
  // buried, if `drop`.  Goes with the migration (see migrateRefs.js).
  async unhead(id, drop = false) {
    const lib = await this.store(LIBRARY)
    const rec = await req(lib.get(id))
    if (!rec) return

    if (drop && rec.head) {
      const os  = await this.store(VERSION, 'readwrite')
      const row = await req(os.get(rec.head))
      if (row) await this.bury(row, os)
    }

    await req((await this.store(LIBRARY, 'readwrite')).put(touch({...rec,
      head: null, holder: true})))
    this.invalidate(rec.kind)
    this.changed(rec.kind, rec.path)
  }


  // --- Sync ----------------------------------------------------------------
  // What has changed here since it was last pushed (see sync.js)
  async dirty() {
    return req((await this.store(LIBRARY)).index('dirty')
      .getAll(IDBKeyRange.lowerBound(1)))
  }


  // Versions or scratch not sent yet
  async unsent(name) {
    return req((await this.store(name)).index('push').getAll(1))
  }


  // ...and one sent, unless it changed since it was read: `at` is the scratch
  // time read.  A scratch's tombstone, heard, is done with.
  async sent(name, id, at) {
    const os  = await this.store(name, 'readwrite')
    const row = await req(os.get(id))
    if (!row || at != undefined && row.touched != at) return

    if (row.dropped) return req(os.delete(id))
    delete row.push
    await req(os.put(row))
  }


  // An entry all sent, unless it changed again since it was read
  async clean(id, dirty, rev) {
    const tx  = await this.tx(LIBRARY, 'readwrite')
    const lib = tx.objectStore(LIBRARY)
    const rec = await req(lib.get(id))
    if (rec?.dirty != dirty) return

    rec.dirty = 0
    if (rev != undefined) rec.rev = rev
    lib.put(rec)
    await done(tx)
  }


  // Whether the account holds a blob, as far as this browser knows
  async isUp(hash) {return !!(await req((await this.store(BLOBS)).get(hash)))?.up}

  // ...a name without bytes, for one that ships
  async up(hash) {
    const os = await this.store(BLOBS, 'readwrite')
    const b  = await req(os.get(hash))
    await req(os.put({data: null, size: 0, ...b, hash, up: 1}))
  }


  // An entry as the account has it, folded into what is here (see sync.js
  // pull): the last write wins, so one changed here and not sent yet stays as
  // it is, to be sent.  A blob comes as a name, its bytes fetched when read; a
  // document's versions as the account lists them, each read by `read(id)`
  // where it is not here -- and one here it does not list is gone, thinned,
  // unless it was never sent.
  //
  // entry: {id, path, kind, hash, head, meta, deleted, rev}, saves: [{id, saved}]
  async merge(entry, saves, read) {
    const now = await req((await this.store(LIBRARY)).get(entry.id))
    if (now?.writing || now?.dirty) return

    if (+entry.deleted) {
      if (now && now.gone == undefined) await this.remove(now.kind, now.path,
        true)
      return
    }

    // Where the account has it, unless something else is there
    const taken = async p => {
      const at = await req((await this.store(LIBRARY)).index('path')
        .get([entry.kind, p]))
      return at && at.id != entry.id
    }
    const stem = entry.path.replace(/(\.[^./]+)?$/, '')
    let path = entry.path
    for (let i = 2; await taken(path); i++)
      path = `${stem} ${i}${entry.path.slice(stem.length)}`

    if (entry.hash && !await req((await this.store(BLOBS)).count(entry.hash)))
      await req((await this.store(BLOBS, 'readwrite')).put({hash: entry.hash,
        data: null, size: 0, up: 1}))

    const have = new Map((await this.saves(entry.id, null, true))
      .map(s => [s.id, s]))
    for (const s of saves)
      if (!have.has(s.id)) {
        const json = await read(s.id)
        await req((await this.store(VERSION, 'readwrite')).put({id: s.id,
          entry: entry.id, saved: +s.saved, json, meta: {},
          blobs: tableOf(json)}))
      }

    const listed = new Set(saves.map(s => s.id))
    for (const s of have.values())
      if (!listed.has(s.id) && !s.push) {
        await req((await this.store(VERSION, 'readwrite')).delete(s.id))
        for (const hash of s.blobs ?? []) await this.collect(hash)
      }

    // A holder of versions says so in its meta: the account gives every
    // document a head, and a holder has none (see sync.js entry)
    const {holder, ...meta} = typeof entry.meta == 'string'
      ? JSON.parse(entry.meta || '{}') : entry.meta ?? {}
    const head = saves.find(s => s.id == entry.head)
    const rec  = {id: entry.id, kind: entry.kind, path, hash: entry.hash ||
      null, head: holder ? null : entry.head || null, size: now?.size ?? 0,
      mtime: head ? +head.saved : now?.mtime ?? Date.now(), meta, done: true,
      dirty: 0, rev: +entry.rev, ...holder ? {holder: true} : {}}

    await req((await this.store(LIBRARY, 'readwrite')).put(rec))
    if (now) this.unnote(now)
    this.note(rec)
    this.invalidate(entry.kind)
    if (now?.path != path || now?.hash != rec.hash || now?.head != rec.head)
      this.changed(entry.kind, path)

    if (now?.hash && now.hash != rec.hash) await this.collect(now.hash)
  }


  // --- Folders -------------------------------------------------------------
  // Idempotent: a folder that already holds the marker is one that exists, and
  // rewriting it would tell every listener the library moved
  async mkdir(kind, path) {
    const marker = `${path}/${DIR}`
    if (!await this.record(kind, marker)) await this.put(kind, marker, '')

    return path
  }


  // A folder is its contents: what is under it, its own marker, and the
  // markers of any folder nested in it
  async removeDir(kind, path) {
    const prefix = `${path}/`

    for (const item of await this.all(kind))
      if (item.path.startsWith(prefix)) await this.remove(kind, item.path)
  }


  // --- Previews ------------------------------------------------------------
  // Generated in the browser and kept by what they are of -- a blob's hash, a
  // document's head -- so a preview outlives a move and is never stale
  preview(kind, path) {
    return this.get(kind, path).then(rec => this.previewOf(previewKey(rec)))
  }


  async putPreview(kind, path, data) {
    await this.putPreviewOf(previewKey(await this.get(kind, path)), data)
  }


  // ...by what they are of, which is all a `blob:` reference has
  async previewOf(key) {
    if (!key) return null
    return (await req((await this.store(PREV)).get(key)))?.data ?? null
  }


  async putPreviewOf(key, data) {
    if (key) await req((await this.store(PREV, 'readwrite')).put({hash: key,
      data}))
  }
}


export {LibraryStore}
export default new LibraryStore
