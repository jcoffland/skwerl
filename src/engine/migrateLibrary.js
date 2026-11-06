import user from './LibraryStore.js'

// The library as phase 2 kept it -- asset records over blobs, in
// `skwerl-library` -- copied into the store it is now (see LibraryStore,
// docs/Storage.md, Migration).  Once, into whichever library opens first after
// it, before anything reads that: every item by the id it had, so the
// `asset:` uris projects hold read back as they did.  The old database is
// left as it is, read raw, until the last migration pass deletes it.
//
// A document's earlier saves come with it; a blob had none worth keeping (a
// sample is never versioned).  What was deleted, half-written or only a name
// pulled from the account without its bytes does not come.
//
// Joseph is the only user, so this goes once his library has been through it.

const OLD  = 'skwerl-library'
const DONE = 'skwerl-library-moved'

const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


// Without asking the old database into being by opening it
async function present() {
  try {if (localStorage.getItem(DONE)) return false} catch (e) {}
  const dbs = await indexedDB.databases?.()
  return !!dbs?.some(d => d.name == OLD)
}


function mark(name) {
  try {localStorage.setItem(DONE, name)} catch (e) {}
}


// Returns how many items moved
export async function migrate(onProgress = () => {}) {
  if (!await present()) return 0

  const db   = await req(indexedDB.open(OLD))
  const read = (name, q) => req(db.transaction(name).objectStore(name)
    .getAll(q))

  // A blob's bytes as they were put: one chunk is what was put, more are the
  // Blob they add up to.  Null for a name without its bytes.
  async function bytes(hash) {
    const [blob] = await read('blobs', hash)
    if (!blob?.data) return null

    const rows = await read('data', IDBKeyRange.bound([blob.data, 0],
      [blob.data, Number.MAX_SAFE_INTEGER]))
    return rows.length == 1 ? rows[0].chunk : new Blob(rows.map(r => r.chunk))
  }

  const recs = (await read('assets')).filter(r => r.gone == undefined &&
    r.done && !r.writing)
  let moved = 0, failed = 0

  for (let i = 0; i < recs.length; i++) {
    const r = recs[i]
    onProgress(i / recs.length, r.path)

    try {
      if (!r.holder) {
        const data = await bytes(r.hash)
        if (data == null) throw new Error('its bytes are not here')
        await user.put(r.kind, r.path, data, r.meta ?? {},
          {id: r.id, mtime: r.mtime})
      }

      // ...and its earlier saves, where it is a document
      if (r.holder || (await user.get(r.kind, r.path))?.head)
        for (const v of r.versions ?? []) {
          const data = await bytes(v.hash)
          if (data != null) await user.addVersion(r.kind, r.path, v.stamp,
            () => data, v.meta ?? {})
        }

      moved++

    } catch (e) {
      failed++
      console.log(`Moving ${r.kind}/${r.path}: ${e.message}`)
    }
  }

  db.close()
  mark(user.name)
  if (failed) console.log(`${OLD}: ${failed} items did not move`)

  return moved
}
