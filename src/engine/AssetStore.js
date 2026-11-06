import {hidden, isDir, isVersion, versionOf, versionPath, DIR}
  from './mediaPath.js'
import {hashOf} from './blobHash.js'

// The user's library, kept as ASSETS over BLOBS (see docs/Storage.md, Part 2).
//
// An asset is a record with an id that never changes -- kind, path, meta, the
// hash of what it holds now and the versions it held before.  A blob is bytes
// named by their hash, held once however many assets hold them.  So a move is
// a field written on one record, a save of what is already there stores
// nothing, and a version kept of a file is the same blob as the file it was
// kept from.
//
// Addressed by (kind, path), as the store it replaced was, and by id through
// the registry's uris: `asset:<kind>/<id>` (see MediaRegistry.parse).  The two
// are tied by an index held in memory, so that a uri can be read back without
// waiting on the database.
//
// Deleting a file leaves a TOMBSTONE: its id and kind, the path it had as
// `gone`, and no path -- so it is in no listing and its path is free -- so that
// what still refers to it can say what was deleted rather than name an id.
// Hidden items, folder markers and holders go outright: nothing refers to them.
//
// A version is read as it always was, at its dotted path beside the file
// (mediaPath.versionPath), but it is an entry in the file's own record now,
// not an item of its own.  A version of something that is not a file of its
// own -- a library entry, which lives in its library -- is kept on a HOLDER: a
// record with versions and nothing else, listed nowhere.
//
// A change here is a record's `dirty` counted up; a push that has sent all of
// a record puts it back to 0, but only if it is still at the count it read --
// a change mid-push leaves it to the next one (see sync.js).  `up` is the
// saves already on the server, by their stamps; `local` keeps a record out of
// the account altogether (see keepLocal).
//
// A blob can be a name without its bytes: one pulled from the account (see
// merge) has `data: null` until something reads it, when `remote` -- set by
// sync.js while signed in -- fetches it, and it is checked and kept.
//
// Bytes are written in chunks under a data id, and a blob names the data id
// its bytes are under.  An item written as it arrives -- a recording -- is
// chunks under a data id of its own until it is finished, hashed and either
// becomes a blob or, being bytes already held, is dropped for the one there.

const DB     = 'skwerl-library'
const VER    = 3
const ASSETS = 'assets'     // id -> {id, kind, path, hash, size, mtime, meta,
                            //   done, writing, versions, held, holder, dirty,
                            //   up, local}
                            //   or a tombstone {id, kind, gone, deleted}
const BLOBS  = 'blobs'      // hash -> {hash, data, size, used}
const DATA   = 'data'       // [data, seq] -> {data, seq, chunk}
const PREV   = 'previews'   // hash -> {hash, data}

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

const sizeOf = data => data?.size ?? data?.byteLength ?? data?.length ?? 0
const USED   = 3600e3      // ms a blob's last read is good to
const uuid   = () => crypto.randomUUID()
const where  = (kind, path) => `${kind}/${path}`


// A record changed here, with what it carried from the one it replaces: the
// saves already pushed, and whether it stays on this device
function touch(rec, was = rec) {
  rec.dirty = (was?.dirty ?? 0) + 1
  rec.up    = was?.up ?? []
  if (was?.local) rec.local = 1
  return rec
}


// Saves a record has that the account has not been sent
const unsent = rec => [...(rec.versions ?? []).map(v => v.stamp),
  ...rec.hash ? [rec.mtime] : []].some(s => !rec.up?.includes(s))


// Every blob a record keeps alive, which is what the `held` index is over: a
// blob nothing holds is collected
function held(rec) {
  rec.held = [...new Set([rec.hash, ...(rec.versions ?? []).map(v => v.hash)]
    .filter(Boolean))]
  return rec
}


// Version 1 kept a version as an item of its own, at its dotted path.  Each
// becomes an entry in the record of the file it is a version of -- or of a
// holder, where that file is not an item (a library entry).  Records only:
// the bytes are already where they belong.
function foldVersions(assets, recs) {
  const at = new Map(recs.map(r => [where(r.kind, r.path), r]))

  for (const r of recs) {
    const v = versionOf(r.path)
    if (!v) continue

    let base = at.get(where(r.kind, v.path))
    if (!base) at.set(where(r.kind, v.path), base = {id: uuid(), kind: r.kind,
      path: v.path, hash: null, size: 0, mtime: v.stamp, meta: {}, done: true,
      holder: true})

    ;(base.versions ??= []).push(
      {stamp: v.stamp, hash: r.hash, size: r.size, meta: r.meta})
    at.delete(where(r.kind, r.path))
    assets.delete(r.id)
  }

  // Nothing has been pushed yet (see markAll)
  for (const r of at.values()) assets.put(held(touch(r)))
}


// Before version 3 nothing was pushed anywhere, so all of it has changed
function markAll(assets, recs) {
  for (const r of recs) if (r.gone == undefined) assets.put(touch(r))
}


class AssetStore {
  constructor(name = DB) {
    this.name      = name
    this.lists     = {}          // kind -> Promise<{kind, files}>
    this.listeners = new Set()
    this.writing   = new Map()   // kind/path -> data id, while it is written
    this.ids       = new Map()   // id -> {kind, path}
    this.paths     = new Map()   // kind/path -> id
    this.writable  = true
    this.remote    = null        // hash -> Blob, from the account (see sync.js)
    this.fetching  = new Map()   // hash -> Promise<data id>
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
      const db = open.result
      const tx = open.transaction

      if (e.oldVersion < 1) {
        db.createObjectStore(ASSETS, {keyPath: 'id'})
          .createIndex('path', ['kind', 'path'], {unique: true})
        db.createObjectStore(BLOBS, {keyPath: 'hash'})
        db.createObjectStore(DATA, {keyPath: ['data', 'seq']})
        db.createObjectStore(PREV, {keyPath: 'hash'})
      }

      const assets = tx.objectStore(ASSETS)
      if (e.oldVersion < 2) {
        if (assets.indexNames.contains('hash')) assets.deleteIndex('hash')
        assets.createIndex('held', 'held', {multiEntry: true})
      }
      if (e.oldVersion < 3) assets.createIndex('dirty', 'dirty')

      // One pass over what was there: folding marks what it writes, so the
      // two are never both run over the same records
      const fix = e.oldVersion == 1 ? foldVersions : markAll
      if (e.oldVersion == 1 || e.oldVersion == 2)
        assets.getAll().onsuccess = r => fix(assets, r.target.result)
    }

    this.db = await req(open)

    const recs = await req(this.db.transaction(ASSETS).objectStore(ASSETS)
      .getAll())
    for (const rec of recs) this.note(rec)

    return this.db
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
    return req((await this.store(ASSETS)).index('path').get([kind, path]))
  }


  // An item, or one of its versions read at its dotted path
  async get(kind, path) {
    const rec = await this.record(kind, path)
    if (rec || !isVersion(path)) return rec

    const v  = versionOf(path)
    const at = (await this.record(kind, v.path))?.versions
      ?.find(x => x.stamp == v.stamp)

    return at && {kind, path, hash: at.hash, size: at.size, mtime: at.stamp,
      meta: at.meta, done: true}
  }


  // Sorted by path, as the disk listing is.  Cached as a promise, not a result:
  // a tree mounting several kinds at once must not scan one of them twice.
  list(kind) {
    return this.lists[kind] ??= this.scan(kind)
      .catch(err => {delete this.lists[kind]; throw err})
  }


  // Every item record, half-written and hidden ones included
  async all(kind) {
    return req((await this.store(ASSETS)).index('path').getAll(kindRange(kind)))
  }


  async scan(kind) {
    const files = (await this.all(kind))
      .filter(i => i.done && !i.holder && (isDir(i.path) || !hidden(i.path)))
      .sort((a, b) => a.path.localeCompare(b.path))

    return {kind, files}
  }


  invalidate(kind) {delete this.lists[kind]}


  // Where an item's bytes are: what it is being written as, or its blob's
  async dataOf(item) {
    if (item.writing) return item.writing
    if (!item.hash) return null

    const blob = await req((await this.store(BLOBS)).get(item.hash))
    if (!blob) return null
    if (blob.data && USED < Date.now() - (blob.used ?? 0)) this.used(blob)

    return blob.data ?? this.fetched(item.hash)
  }


  // When bytes were last read, which is what is let go first when there is no
  // room (see sync.js evict).  Coarse, so a read is not a write each time.
  async used(blob) {
    const tx = await this.tx(BLOBS, 'readwrite')
    tx.objectStore(BLOBS).put({...blob, used: Date.now()})
    await done(tx).catch(() => {})
  }


  // Blobs whose bytes are here, the least recently read first
  async byUse() {
    return (await req((await this.store(BLOBS)).getAll()))
      .filter(b => b.data).sort((a, b) => (a.used ?? 0) - (b.used ?? 0))
  }


  // The records holding a blob, as the head or as a version
  async holdersOf(hash) {
    return req((await this.store(ASSETS)).index('held').getAll(hash))
  }


  // Bytes let go: the name stays, as does its preview, and a read fetches them
  // again (see fetched)
  async forget(hash) {
    const tx    = await this.tx([BLOBS, DATA], 'readwrite')
    const blobs = tx.objectStore(BLOBS)
    const blob  = await req(blobs.get(hash))
    if (!blob?.data) return 0

    tx.objectStore(DATA).delete(dataRange(blob.data))
    blobs.put({...blob, data: null})
    await done(tx)

    return blob.size
  }


  // Bytes this device has the name of and not yet the bytes: fetched, checked
  // against their name, kept.  Once, however many ask at once.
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
    if (await hashOf(data) != hash)
      throw new Error(`Fetched bytes are not ${hash}`)

    const tx    = await this.tx([BLOBS, DATA], 'readwrite')
    const blobs = tx.objectStore(BLOBS)
    const blob  = await req(blobs.get(hash))
    if (blob?.data) return blob.data

    const id = uuid()
    tx.objectStore(DATA).put({data: id, seq: 0, chunk: data})
    blobs.put({hash, data: id, size: sizeOf(data)})
    await done(tx)

    return id
  }


  // What was put comes back, unless it was written in pieces -- then it is the
  // Blob they add up to, which is what a recording is.  An item created but
  // not yet written to is empty, not missing: recovery has to be able to look
  // at what a crash left behind.
  async load(kind, path) {
    const item = await this.get(kind, path)
    if (!item) throw new Error(`No such user media: ${kind}/${path}`)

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


  // --- Writing -------------------------------------------------------------
  // Bytes stored under their hash, unless they already are
  // A name pulled without its bytes takes them now.
  async hold(tx, hash, data) {
    if ((await req(tx.objectStore(BLOBS).get(hash)))?.data) return

    const id = uuid()
    tx.objectStore(DATA).put({data: id, seq: 0, chunk: data})
    tx.objectStore(BLOBS).put({hash, data: id, size: sizeOf(data)})
  }


  // One complete item.  Replaces whatever was there and keeps its id and its
  // versions.  Hashed first: nothing that is not a request can be awaited
  // inside a transaction.
  //
  // `as` is what an item brought from elsewhere already was -- moved out of
  // the old store, or read back from a workspace: its time, and its id where
  // nothing here has that id already.  A dotted version path is a version of
  // the file beside it, as a workspace carries one.
  async put(kind, path, data, meta = {}, as = {}) {
    const v = versionOf(path)
    if (v) {
      await this.addVersion(kind, v.path, v.stamp, () => data, meta)
      return path
    }

    const hash = await hashOf(data)
    const tx   = await this.tx([ASSETS, BLOBS, DATA], 'readwrite')
    const was  = await req(tx.objectStore(ASSETS).index('path')
      .get([kind, path]))
    const same = as.id && await req(tx.objectStore(ASSETS).get(as.id))
    const free = as.id && (!same || same.gone != undefined)

    await this.hold(tx, hash, data)

    const rec = held(touch({id: was?.id ?? (free ? as.id : uuid()), kind,
      path, hash, size: sizeOf(data), mtime: as.mtime ?? Date.now(), meta,
      done: true, versions: was?.versions}, was))
    tx.objectStore(ASSETS).put(rec)

    await done(tx)
    this.note(rec)
    await this.dropped(was, rec.held)
    this.invalidate(kind)
    this.changed(kind, path)

    return path
  }


  // An item under construction: `done` stays false until update() says so.
  // What stood at the path before is replaced, as put() replaces it.
  async create(kind, path, meta = {}) {
    const data = uuid()
    const tx   = await this.tx(ASSETS, 'readwrite')
    const was  = await req(tx.objectStore(ASSETS).index('path')
      .get([kind, path]))

    const rec = held(touch({id: was?.id ?? uuid(), kind, path, hash: null,
      writing: data, size: 0, mtime: Date.now(), meta, done: false,
      versions: was?.versions}, was))
    tx.objectStore(ASSETS).put(rec)

    await done(tx)
    this.note(rec)
    await this.dropped(was, rec.held)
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

    const tx    = await this.tx([ASSETS, BLOBS, DATA], 'readwrite')
    const items = tx.objectStore(ASSETS)
    const now   = await req(items.get(item.id))
    if (!now) return null

    // Merge before the assign: `fields` carries the new meta, so assigning it
    // first would leave nothing of the old one to merge with
    Object.assign(now, rest, {meta: add ? {...now.meta, ...add} : now.meta,
      mtime: Date.now()})

    if (hash && now.writing) {
      const blobs = tx.objectStore(BLOBS)

      if ((await req(blobs.get(hash)))?.data)
        tx.objectStore(DATA).delete(dataRange(now.writing))
      else blobs.put({hash, data: now.writing, size})

      now.hash = hash
      delete now.writing
      this.writing.delete(where(kind, path))
    }

    items.put(held(touch(now)))
    await done(tx)
    this.invalidate(kind)
    if (fields.done != undefined) this.changed(kind, path)

    return now
  }


  // What an item no longer holds: the chunks of a write it abandoned, and any
  // blob of its -- but those it still `keep`s -- that nothing holds now
  async dropped(was, keep = []) {
    if (!was) return

    if (was.writing) {
      const tx = await this.tx(DATA, 'readwrite')
      tx.objectStore(DATA).delete(dataRange(was.writing))
      await done(tx)
    }

    for (const hash of was.held ?? [])
      if (!keep.includes(hash)) await this.collect(hash)
  }


  // A blob no asset holds any more, gone with its bytes and its preview
  async collect(hash) {
    const tx = await this.tx([ASSETS, BLOBS, DATA, PREV], 'readwrite')
    if (await req(tx.objectStore(ASSETS).index('held').count(hash))) return

    const blob = await req(tx.objectStore(BLOBS).get(hash))
    if (blob?.data) tx.objectStore(DATA).delete(dataRange(blob.data))
    tx.objectStore(BLOBS).delete(hash)
    tx.objectStore(PREV).delete(hash)

    await done(tx)
  }


  // The same item under another path: one field on one record, so its id,
  // its bytes, its versions and its preview all stay as they are
  async move(kind, path, dest) {
    const tx    = await this.tx(ASSETS, 'readwrite')
    const index = tx.objectStore(ASSETS).index('path')

    const [item, taken] = await Promise.all(
      [req(index.get([kind, path])), req(index.get([kind, dest]))])

    if (!item)  throw new Error(`No such user media: ${kind}/${path}`)
    if (taken)  throw new Error(`Already here: ${dest}`)

    tx.objectStore(ASSETS).put(touch({...item, path: dest}))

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
  // `pulled` is a deletion the account told of rather than one made here: its
  // tombstone is not sent back.  A folder's marker leaves one too, so a folder
  // emptied on one device goes on the others.
  async remove(kind, path, pulled = false) {
    const v = versionOf(path)
    if (v && !await this.record(kind, path))
      return this.dropVersion(kind, v.path, v.stamp)

    const item = await this.record(kind, path)
    if (!item) return

    const keep = item.done && !item.holder && (isDir(path) || !hidden(path))
    const dead = {id: item.id, kind, gone: path, deleted: Date.now()}
    if (pulled) Object.assign(dead, {dirty: 0, up: item.up ?? []})
    else touch(dead, item)

    const tx = await this.tx(ASSETS, 'readwrite')
    if (keep) tx.objectStore(ASSETS).put(dead)
    else tx.objectStore(ASSETS).delete(item.id)
    await done(tx)

    this.writing.delete(where(kind, path))
    this.invalidate(kind)
    this.changed(kind, path)
    this.unnote(item)
    if (keep) this.note(dead)
    await this.dropped(item)
  }


  // Everything a listing shows, and the versions of it, which would otherwise
  // be left behind with nothing to be versions of
  async clear(kind) {
    for (const item of await this.all(kind))
      if (item.done && (item.holder || !hidden(item.path) || isDir(item.path)))
        await this.remove(kind, item.path)
  }


  // --- Sync ----------------------------------------------------------------
  // What has changed here since it was last pushed (see sync.js)
  async dirty() {
    return req((await this.store(ASSETS)).index('dirty')
      .getAll(IDBKeyRange.lowerBound(1)))
  }


  // One of a record's saves on the server, by its stamp.  Not a change.
  async pushed(id, saved) {
    const tx    = await this.tx(ASSETS, 'readwrite')
    const items = tx.objectStore(ASSETS)
    const rec   = await req(items.get(id))
    if (!rec) return

    rec.up = [...new Set([...rec.up ?? [], saved])]
    items.put(rec)
    await done(tx)
  }


  // ...and all of it there, unless it changed again since it was read
  async clean(id, dirty) {
    const tx    = await this.tx(ASSETS, 'readwrite')
    const items = tx.objectStore(ASSETS)
    const rec   = await req(items.get(id))
    if (rec?.dirty != dirty) return

    rec.dirty = 0
    items.put(rec)
    await done(tx)
  }


  // An asset as the account has it, folded into what is here: every save either
  // side has, the latest the head and the rest versions -- the last write wins
  // and the other is kept (Joseph, 2026-11-05) -- and the account's saves
  // marked sent.  A save whose bytes are not here is a blob with a name and no
  // bytes, fetched on first read.  Not a change here: nothing is pushed for it,
  // though what was waiting to be still is.
  //
  // asset: {id, kind, path, rev}, saves: [{saved, hash, size, meta}]
  //
  // Deleted in the account, it is deleted here -- unless this device has saves
  // the account has not seen, which outlive the deletion and go up.  Deleted
  // here and not sent yet, it waits for that to go; deleted here and sent, a
  // save since on another device brings it back.
  async merge(asset, saves) {
    const now = await req((await this.store(ASSETS)).get(asset.id))
    if (now?.writing) return

    if (asset.deleted) {
      if (now && now.gone == undefined && !unsent(now))
        await this.remove(now.kind, now.path, true)
      return
    }

    if (now?.gone != undefined && now.dirty || !saves.length) return

    const tx    = await this.tx([ASSETS, BLOBS], 'readwrite')
    const items = tx.objectStore(ASSETS)
    const blobs = tx.objectStore(BLOBS)
    const dead  = await req(items.get(asset.id))
    const was   = dead?.gone == undefined ? dead : null

    // Where the account has it, unless something else is there
    let path = was?.path ?? asset.path
    const there = async p =>
      (await req(items.index('path').get([asset.kind, p])))?.id
    if (path != asset.path && !await there(asset.path)) path = asset.path

    const stem = asset.path.replace(/(\.[^./]+)?$/, '')
    for (let i = 2; ![undefined, asset.id].includes(await there(path)); i++)
      path = `${stem} ${i}${asset.path.slice(stem.length)}`

    // Every save, by when: the account's, and what only this device has
    const all = new Map(saves.map(s => [s.saved, s]))
    const add = (saved, {hash, size, meta}) =>
      all.has(saved) || all.set(saved, {saved, hash, size, meta})

    for (const v of was?.versions ?? []) add(v.stamp, v)
    if (was?.hash) add(was.mtime, was)

    const list = [...all.values()].sort((a, b) => a.saved - b.saved)
    const head = list.at(-1)

    for (const s of saves)
      if (!await req(blobs.count(s.hash)))
        blobs.put({hash: s.hash, data: null, size: s.size})

    const rec = held({...was, id: asset.id, kind: asset.kind, path,
      hash: head.hash, size: head.size, mtime: head.saved, meta: head.meta,
      done: true, rev: asset.rev, dirty: was?.dirty ?? 0,
      versions: list.slice(0, -1).map(s =>
        ({stamp: s.saved, hash: s.hash, size: s.size, meta: s.meta})),
      up: [...new Set([...was?.up ?? [], ...saves.map(s => s.saved)])]})
    items.put(rec)
    await done(tx)

    if (dead) this.unnote(dead)
    this.note(rec)
    this.invalidate(asset.kind)
    if (was?.hash != rec.hash || was?.path != rec.path)
      this.changed(asset.kind, rec.path)
  }


  // What is here now stays here, out of the account this browser signs in to
  // -- on asking, at a first sign-in (see App.adopt)
  async keepLocal() {
    const tx    = await this.tx(ASSETS, 'readwrite')
    const items = tx.objectStore(ASSETS)

    for (const rec of await req(items.getAll()))
      if (rec.gone == undefined) items.put({...rec, local: 1, dirty: 0})

    await done(tx)
  }


  // --- Versions ------------------------------------------------------------
  // What a file was each time it was saved, newest first, each at the dotted
  // path it is read at
  async versions(kind, path) {
    return ((await this.record(kind, path))?.versions ?? [])
      .map(v => ({path: versionPath(path, v.stamp), stamp: v.stamp,
        size: v.size, mtime: v.stamp, meta: v.meta, done: true}))
      .sort((a, b) => b.stamp - a.stamp)
  }


  // A version at `stamp`: what the file holds now, or what `read` gives.  One
  // save, one version -- a stamp already kept is this very save.
  async addVersion(kind, path, stamp, read = null, meta = {}) {
    const data = read && await read()
    const hash = data != null && await hashOf(data)

    const tx    = await this.tx([ASSETS, BLOBS, DATA], 'readwrite')
    const items = tx.objectStore(ASSETS)
    const was   = await req(items.index('path').get([kind, path]))

    if (was?.versions?.some(v => v.stamp == stamp)) return
    if (!hash && !was?.hash) return

    const rec = was ?? {id: uuid(), kind, path, hash: null, size: 0,
      mtime: stamp, meta: {}, done: true, holder: true}

    if (hash) await this.hold(tx, hash, data)

    rec.versions = [...rec.versions ?? [], hash
      ? {stamp, hash, size: sizeOf(data), meta}
      : {stamp, hash: rec.hash, size: rec.size, meta: rec.meta}]
    items.put(held(touch(rec)))

    await done(tx)
    this.note(rec)
  }


  async dropVersion(kind, path, stamp) {
    const tx    = await this.tx(ASSETS, 'readwrite')
    const items = tx.objectStore(ASSETS)
    const rec   = await req(items.index('path').get([kind, path]))
    const gone  = rec?.versions?.find(v => v.stamp == stamp)
    if (!gone) return

    rec.versions = rec.versions.filter(v => v != gone)
    items.put(held(touch(rec)))

    await done(tx)
    await this.collect(gone.hash)
  }


  // --- Folders -------------------------------------------------------------
  // Idempotent: a folder that already holds the marker is one that exists, and
  // rewriting it would tell every listener the library moved
  async mkdir(kind, path) {
    const marker = `${path}/${DIR}`
    if (!await this.record(kind, marker))
      await this.put(kind, marker, new Blob([]))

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
  // Generated in the browser and kept by the bytes they are of, so a preview
  // outlives a move and is never of anything but what is there
  async preview(kind, path) {
    const hash = (await this.get(kind, path))?.hash
    if (!hash) return null

    return (await req((await this.store(PREV)).get(hash)))?.data ?? null
  }


  async putPreview(kind, path, data) {
    const hash = (await this.get(kind, path))?.hash
    if (!hash) return

    await req((await this.store(PREV, 'readwrite')).put({hash, data}))
  }
}


export {AssetStore}
export default new AssetStore
