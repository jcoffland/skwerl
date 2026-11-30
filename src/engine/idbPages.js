// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a paged clip actually lives: this browser's own IndexedDB, in a
// database of its own.
//
// A cache and not a library: what is here can always be built again from the
// source it was built from, so it is dropped without asking when it is stale
// or when there is too much of it.  What it costs is real -- eight gigabytes
// for a twelve hour clip -- and a user who never opens that clip again should
// not be carrying it.
//
// A database of its own, not the library's, and never reached through
// MediaRegistry: the library is one an account and goes to its server (see
// docs/Storage.md), and gigabytes of rebuildable pages must not go with it.
// Opened by the workers too, which know no account.

const NAME  = 'skwerl-pages'
const VER   = 1
const CACHE = 'caches'      // key -> {key, meta, size, mtime, done}
const PAGES = 'pages'       // [key, seq] -> {key, seq, buf}


const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


const done = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onerror    = () => reject(tx.error)
  tx.onabort    = () => reject(tx.error)
})


const pagesOf = key =>
  IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER])

let db
function open() {
  if (db) return db

  const r = indexedDB.open(NAME, VER)
  r.onupgradeneeded = () => {
    r.result.createObjectStore(CACHE, {keyPath: 'key'})
    r.result.createObjectStore(PAGES, {keyPath: ['key', 'seq']})
  }

  return db = req(r).catch(e => {db = null; throw e})
}


const store = async (name, mode = 'readonly') =>
  (await open()).transaction(name, mode).objectStore(name)

const get = async key => req((await store(CACHE)).get(key))


async function remove(key) {
  const tx = (await open()).transaction([CACHE, PAGES], 'readwrite')
  tx.objectStore(CACHE).delete(key)
  tx.objectStore(PAGES).delete(pagesOf(key))
  await done(tx)
}


// The share of the origin's quota the caches may hold between them.  Bytes,
// not a count: a cache is anything from a few megabytes to sixteen gigabytes,
// and the library shares the quota.
const SHARE = 0.5

// Stores the sweep must not take, whatever their age.  A Sampler's take is one,
// for as long as the Sampler holds it: its pages are the master and there is no
// source to build them again from.  Main thread only, where the sweep runs (see
// samplePages).
export const keep = new Set()


// What identifies a cache: the bytes it was built from.  One of the user's own
// is named by its blob's hash (see LibraryStore), so the pages are of exactly
// those bytes, wherever the item has moved and however many items hold them.
// A shipped file has no hash here, so its uri, mtime and size stand in -- a
// clip written again does not read back the pages of what it used to be.
export const cacheKey = (uri, item) => item?.hash ? `blob-${item.hash}`
  : `${uri.replace(/[^\w.-]+/g, '_')}-${item?.mtime ?? 0}-${item?.size ?? 0}`


export function idbPages(key) {
  return {
    async meta() {return (await get(key))?.meta ?? null},

    // The size goes on the record, not just in the meta: what a cache costs
    // is the whole reason there is a limit on how many are kept
    async setMeta(meta) {
      const rec = {key, meta, size: meta.bytes ?? 0, mtime: Date.now(),
        done: !!meta.done}
      await req((await store(CACHE, 'readwrite')).put(rec))
      return rec
    },

    async get(seq) {
      return (await req((await store(PAGES)).get([key, seq])))?.buf ?? null
    },

    async put(seq, buf) {
      await req((await store(PAGES, 'readwrite')).put({key, seq, buf}))
    },

    clear() {return remove(key)},
  }
}


// Everything cached, newest first
const caches = async () =>
  (await req((await store(CACHE)).getAll())).sort((a, b) => b.mtime - a.mtime)


// Keep the newest that fit in SHARE, less the `need` bytes `except` is about
// to be written with, and drop anything a crash left half written.  Run before
// an import rather than after: the point is to have the room.
export async function sweep(except = '', need = 0) {
  const {quota = 0} = await navigator.storage?.estimate?.() ?? {}
  let room = (quota ? quota * SHARE : Infinity) - need

  for (const item of await caches()) {
    if (item.key == except) continue
    room -= item.size ?? 0

    if (!keep.has(item.key) && (!item.done || room < 0))
      await remove(item.key)
  }
}


// A cache whose source is gone, moved or written again can never be read: it
// is only ever looked up under what its source is now (see cacheKey).  `gone`
// is told the source's uri, and answers whether it no longer matches.
export async function forget(gone) {
  for (const item of await caches()) {
    const uri = item.meta?.source?.uri
    if (uri && !keep.has(item.key) && await gone(uri, item.key))
      await remove(item.key)
  }
}

