import {hidden, isDir, isVersion, DIR} from './mediaPath.js'

// Everything the user owns lives in one IndexedDB database: wavetables,
// samples, curves, MIDI, projects, component libraries and recordings.  Nothing
// media-shaped goes to localStorage -- a 30MB clip and a 5MB quota do not mix.
//
// Items are stored as bytes or text, never as live objects, so a user item and
// a disk file are the same thing to everything above the registry, and an
// item's size is always known.
//
// Data is written in chunks so a recording can be stored as it arrives: memory
// stays flat however long the engine runs, and a clip survives the tab dying
// mid-take.  Everything else writes one chunk and is `done` at once; anything
// left `done: false` by a crash is an orphan for the owner to close out.
//
// One store of several: what the app asks of any of them is in
// docs/File_Access.md, and nothing above MediaRegistry names this one.

const DB   = 'skwerl-media'
const VER  = 1
const ITEM = 'items'      // [kind, path] -> {kind, path, size, mtime, meta, done}
const DATA = 'data'       // [kind, path, seq] -> chunk
const PREV = 'previews'   // [kind, path] -> {mtime, data}


const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


const done = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onerror    = () => reject(tx.error)
})


// Arrays sort after strings, so [kind, []] is past every [kind, <path>]
const kindRange  = kind => IDBKeyRange.bound([kind], [kind, []])
const chunkRange = (kind, path) =>
  IDBKeyRange.bound([kind, path, 0], [kind, path, Number.MAX_SAFE_INTEGER])

const sizeOf = data => data?.size ?? data?.byteLength ?? data?.length ?? 0

class UserMedia {
  constructor() {
    this.lists     = {}          // kind -> Promise<{kind, files}>
    this.listeners = new Set()
    this.writable  = true
  }


  // Everything: a kind the app has is a kind you can keep one of
  carries(kind) {return true}


  // Anything that adds or drops an item announces it, so a view of the library
  // refreshes itself whoever did the writing.  Progress on a recording does
  // not count -- a clip appears when it is finalized, not every five seconds.
  //
  // The item is named, so a listener holding anything derived from it can drop
  // just that one (see mediaPreview); a listener that only needs to know that
  // something moved ignores the arguments.
  onChange(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }


  changed(kind, path) {for (const fn of this.listeners) fn(kind, path)}


  async open() {
    if (this.db) return this.db

    const open = indexedDB.open(DB, VER)

    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains(ITEM))
        db.createObjectStore(ITEM, {keyPath: ['kind', 'path']})
      if (!db.objectStoreNames.contains(DATA))
        db.createObjectStore(DATA, {keyPath: ['kind', 'path', 'seq']})
      if (!db.objectStoreNames.contains(PREV))
        db.createObjectStore(PREV, {keyPath: ['kind', 'path']})
    }

    return this.db = await req(open)
  }


  async store(name, mode = 'readonly') {
    const db = await this.open()
    return db.transaction(name, mode).objectStore(name)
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
  async get(kind, path) {
    return req((await this.store(ITEM)).get([kind, path]))
  }


  // Sorted by path, as the disk listing is.  Cached as a promise, not a result:
  // a tree mounting several kinds at once must not scan one of them twice.
  list(kind) {
    return this.lists[kind] ??= this.scan(kind)
      .catch(err => {delete this.lists[kind]; throw err})
  }


  // Every item record, half-written and hidden ones included
  async all(kind) {
    return req((await this.store(ITEM)).getAll(kindRange(kind)))
  }


  async scan(kind) {
    const files = (await this.all(kind))
      .filter(i => i.done && (isDir(i.path) || !hidden(i.path)))
      .sort((a, b) => a.path.localeCompare(b.path))

    return {kind, files}
  }


  invalidate(kind) {delete this.lists[kind]}


  // --- Writing -------------------------------------------------------------
  // An item under construction: `done` stays false until finish()
  async create(kind, path, meta = {}) {
    const items = await this.store(ITEM, 'readwrite')
    await req(items.put(
      {kind, path, size: 0, mtime: Date.now(), meta, done: false}))
    this.invalidate(kind)

    return path
  }


  async append(kind, path, seq, chunk) {
    const data = await this.store(DATA, 'readwrite')
    await req(data.put({kind, path, seq, chunk}))
  }


  async update(kind, path, fields) {
    const items = await this.store(ITEM, 'readwrite')
    const item  = await req(items.get([kind, path]))
    if (!item) return null

    // Merge before the assign: `fields` carries the new meta, so assigning it
    // first would leave nothing of the old one to merge with.
    const meta = fields.meta ? {...item.meta, ...fields.meta} : item.meta

    Object.assign(item, fields, {meta, mtime: Date.now()})
    await req(items.put(item))
    this.invalidate(kind)
    if (fields.done != undefined) this.changed(kind, path)

    return item
  }


  // One complete item.  Replaces whatever was there, chunks included.
  //
  // All or nothing: a record that cannot be cloned throws out of `put` with
  // the requests before it already queued, and a transaction left to itself
  // commits them -- the data replaced under a record still describing the old.
  async put(kind, path, data, meta = {}) {
    const db = await this.open()
    const tx = db.transaction([ITEM, DATA, PREV], 'readwrite')

    try {
      tx.objectStore(DATA).delete(chunkRange(kind, path))
      tx.objectStore(DATA).put({kind, path, seq: 0, chunk: data})
      tx.objectStore(PREV).delete([kind, path])
      tx.objectStore(ITEM).put({kind, path, size: sizeOf(data),
        mtime: Date.now(), meta, done: true})

    } catch (e) {
      tx.abort()
      throw e
    }

    await done(tx)
    this.invalidate(kind)
    this.changed(kind, path)

    return path
  }


  // The same item under another path: the record, its chunks and its preview,
  // re-keyed in one transaction so a move interrupted half way cannot leave a
  // clip split between two names.  The chunks go one at a time -- a twelve
  // hour recording is thousands of them and reading them all in to write them
  // back out is the one thing chunked storage exists to avoid.
  async move(kind, path, dest) {
    const db = await this.open()
    const tx = db.transaction([ITEM, DATA, PREV], 'readwrite')
    const items = tx.objectStore(ITEM)
    const data  = tx.objectStore(DATA)
    const prevs = tx.objectStore(PREV)

    const [item, taken] = await Promise.all(
      [req(items.get([kind, path])), req(items.get([kind, dest]))])

    if (!item)  throw new Error(`No such user media: ${kind}/${path}`)
    if (taken)  throw new Error(`Already here: ${dest}`)

    items.delete([kind, path])
    items.put({...item, path: dest})

    // The cursor's range is this path's chunks, and what is written is under
    // another one, so a re-keyed chunk cannot come back around
    await new Promise((resolve, reject) => {
      const cur = data.openCursor(chunkRange(kind, path))

      cur.onsuccess = () => {
        if (!cur.result) return resolve()
        data.put({...cur.result.value, path: dest})
        cur.result.delete()
        cur.result.continue()
      }

      cur.onerror = () => reject(cur.error)
    })

    const prev = await req(prevs.get([kind, path]))
    if (prev) {
      prevs.delete([kind, path])
      prevs.put({...prev, path: dest})
    }

    await done(tx)
    this.invalidate(kind)
    this.changed(kind, path)
    this.changed(kind, dest)

    return dest
  }


  // What was put comes back, unless it was written in pieces -- then it is the
  // Blob they add up to, which is what a recording is.  An item created but
  // not yet written to is empty, not missing: recovery has to be able to look
  // at what a crash left behind.
  async load(kind, path) {
    const rows = await req(
      (await this.store(DATA)).getAll(chunkRange(kind, path)))
    if (rows.length == 1) return rows[0].chunk

    const item = await this.get(kind, path)
    if (!rows.length && !item)
      throw new Error(`No such user media: ${kind}/${path}`)

    return new Blob(rows.sort((a, b) => a.seq - b.seq).map(r => r.chunk),
      {type: item?.meta?.mime || 'application/octet-stream'})
  }


  // One chunk, by the number it was appended under.  What `load` does for an
  // item small enough to want all of at once, for one that is not: a clip
  // cached in pages is read a page at a time and never assembled (see
  // PageStore).
  async chunk(kind, path, seq) {
    return (await req((await this.store(DATA)).get([kind, path, seq])))?.chunk
      ?? null
  }


  async remove(kind, path) {
    const db = await this.open()
    const tx = db.transaction([ITEM, DATA, PREV], 'readwrite')

    tx.objectStore(ITEM).delete([kind, path])
    tx.objectStore(DATA).delete(chunkRange(kind, path))
    tx.objectStore(PREV).delete([kind, path])

    await done(tx)
    this.invalidate(kind)
    this.changed(kind, path)
  }


  // Everything a listing shows, and the versions of it, which would otherwise
  // be left behind with nothing to be versions of
  async clear(kind) {
    for (const item of await this.all(kind))
      if (item.done &&
        (!hidden(item.path) || isDir(item.path) || isVersion(item.path)))
        await this.remove(kind, item.path)
  }


  // --- Folders -------------------------------------------------------------
  // Idempotent: a folder that already holds the marker is one that exists, and
  // rewriting it would tell every listener the library moved
  async mkdir(kind, path) {
    const marker = `${path}/${DIR}`
    if (!await this.get(kind, marker))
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
  // Generated in the browser and kept beside the item, the way the dev server
  // caches disk previews on disk.  Stale once the item is written again.
  async preview(kind, path) {
    const [hit, item] = await Promise.all([
      req((await this.store(PREV)).get([kind, path])), this.get(kind, path)])

    return hit && hit.mtime == item?.mtime ? hit.data : null
  }


  async putPreview(kind, path, data) {
    const item  = await this.get(kind, path)
    if (!item) return

    const prev = await this.store(PREV, 'readwrite')
    await req(prev.put({kind, path, mtime: item.mtime, data}))
  }
}


export default new UserMedia
