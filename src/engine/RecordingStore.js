// Automatic recordings live in IndexedDB, not localStorage: one hour-long clip
// is tens of megabytes and localStorage holds about five.
//
// Chunks are written as they arrive instead of being assembled at the end, so
// memory stays flat however long the engine runs and a clip survives the tab
// dying mid-recording.  A recording is `done` only once it is finalized;
// anything else is an orphan for recover() to close out on the next load.

const DB     = 'skwerl-recordings'
const VER    = 1
const RECS   = 'recordings'
const CHUNKS = 'chunks'

export const MAX_RECORDINGS = 10
export const MIN_SECONDS    = 2      // shorter than this isn't worth keeping


const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


class RecordingStore {
  async open() {
    if (this.db) return this.db

    const open = indexedDB.open(DB, VER)

    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains(RECS))
        db.createObjectStore(RECS, {keyPath: 'id', autoIncrement: true})
      if (!db.objectStoreNames.contains(CHUNKS))
        db.createObjectStore(CHUNKS, {keyPath: ['rec', 'seq']})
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


  // meta: {name, project, mime, ext, slice}
  async create(meta) {
    const rec = await this.store(RECS, 'readwrite')
    return req(rec.add({...meta, date: Date.now(), sec: 0, size: 0,
      chunks: 0, done: false}))
  }


  async append(id, seq, blob) {
    const chunks = await this.store(CHUNKS, 'readwrite')
    await req(chunks.put({rec: id, seq, blob}))
  }


  async update(id, fields) {
    const recs = await this.store(RECS, 'readwrite')
    const rec  = await req(recs.get(id))
    if (!rec) return null

    Object.assign(rec, fields)
    await req(recs.put(rec))

    return rec
  }


  async finish(id, sec, size) {
    return this.update(id, {sec, size, done: true})
  }


  async get(id) {return req((await this.store(RECS)).get(id))}


  // Newest first, which is the order the dialog lists them in
  async list() {
    const recs = await req((await this.store(RECS)).getAll())
    return recs.sort((a, b) => b.date - a.date)
  }


  // The clip itself, reassembled from its chunks
  async blob(id) {
    const rec    = await req((await this.store(RECS)).get(id))
    const range  = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])
    const chunks = await req((await this.store(CHUNKS)).getAll(range))

    return new Blob(chunks.sort((a, b) => a.seq - b.seq).map(c => c.blob),
      {type: rec?.mime || 'audio/webm'})
  }


  async remove(id) {
    const db = await this.open()
    const tx = db.transaction([RECS, CHUNKS], 'readwrite')

    tx.objectStore(RECS).delete(id)
    tx.objectStore(CHUNKS).delete(
      IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]))

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror    = () => reject(tx.error)
    })
  }


  async clear() {
    for (const rec of await this.list()) await this.remove(rec.id)
  }


  // Drop the oldest past the limit.  Called after each recording finalizes, so
  // it only ever has one or two to remove.
  async prune(max = MAX_RECORDINGS) {
    const recs = await this.list()

    for (const rec of recs.slice(max)) await this.remove(rec.id)

    return Math.max(0, recs.length - max)
  }


  // Close out anything a crash left open: its chunks are already stored, so
  // the clip is intact up to the last one written.
  async recover() {
    for (const rec of await this.list()) {
      if (rec.done) continue

      const blob = await this.blob(rec.id)
      const sec  = rec.chunks * (rec.slice || 5)

      if (blob.size && MIN_SECONDS <= sec)
        await this.finish(rec.id, sec, blob.size)
      else await this.remove(rec.id)
    }
  }
}


export default new RecordingStore
