import ChunkStore from './ChunkStore.js'

// Where a paged clip actually lives: this browser's own IndexedDB, in a
// database of its own (see ChunkStore).
//
// A cache and not a library: what is here can always be built again from the
// source it was built from, so it is dropped without asking when it is stale
// or when there is too much of it.  What it costs is real -- eight gigabytes
// for a twelve hour clip -- and a user who never opens that clip again should
// not be carrying it.
//
// A database of its own, not the library's, and never reached through
// MediaRegistry: the library is what goes to a server one day (see
// docs/Storage.md), and gigabytes of rebuildable pages must not go with it.

const KIND  = 'wavecache'
const pages = new ChunkStore('skwerl-cache')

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
    async meta() {return (await pages.get(KIND, key))?.meta ?? null},

    async setMeta(meta) {
      if (!await pages.get(KIND, key)) await pages.create(KIND, key, meta)

      // The size goes on the item, not just in the meta: what a cache costs
      // is the whole reason there is a limit on how many are kept
      return pages.update(KIND, key,
        {meta, size: meta.bytes ?? 0, done: !!meta.done})
    },

    get(seq)      {return pages.chunk(KIND, key, seq)},
    put(seq, buf) {return pages.append(KIND, key, seq, buf)},
    clear()       {return pages.remove(KIND, key)},
  }
}


// Everything cached, newest first
export const caches = async () =>
  (await pages.all(KIND)).sort((a, b) => b.mtime - a.mtime)


// Keep the newest that fit in SHARE, less the `need` bytes `except` is about
// to be written with, and drop anything a crash left half written.  Run before
// an import rather than after: the point is to have the room.
export async function sweep(except = '', need = 0) {
  const {quota} = await pages.usage()
  let room = (quota ? quota * SHARE : Infinity) - need

  for (const item of await caches()) {
    if (item.path == except) continue
    room -= item.size ?? 0

    if (!keep.has(item.path) && (!item.done || room < 0))
      await pages.remove(KIND, item.path)
  }
}


// A cache whose source is gone, moved or written again can never be read: it
// is only ever looked up under what its source is now (see cacheKey).  `gone`
// is told the source's uri, and answers whether it no longer matches.
export async function forget(gone) {
  for (const item of await caches()) {
    const uri = item.meta?.source?.uri
    if (uri && !keep.has(item.path) && await gone(uri, item.path))
      await pages.remove(KIND, item.path)
  }
}


export async function usage() {
  let bytes = 0
  for (const item of await caches()) bytes += item.size ?? 0

  return bytes
}
