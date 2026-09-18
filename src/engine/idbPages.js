import user from './UserMedia.js'

// Where a paged clip actually lives: this browser's own IndexedDB, under a kind
// of its own so it lists, sizes and clears like everything else (see
// UserMedia).
//
// A cache and not a library: what is here can always be built again from the
// source it was built from, so it is dropped without asking when it is stale
// or when there are too many of them.  What it costs is real -- eight gigabytes
// for a twelve hour clip -- and a user who never opens that clip again should
// not be carrying it.
//
// The one place that names the local store on purpose, rather than going
// through MediaRegistry: this must NOT follow the source the library is kept in
// (see docs/File_Access.md).  Eight gigabytes of rebuildable int16 pages is not
// something to put on a network, and `wavecache` was never a media kind.

const KIND = 'wavecache'

// How many clips keep a cache.  Small: these are big, and the one being
// edited is the one that matters.
const KEEP = 3

// Stores the sweep must not take, whatever their age.  A take being recorded is
// one: its pages are the master and there is no source to build them again from
// (see SampleServer).
export const keep = new Set()


// What identifies a cache.  The source's own mtime and size are in it, so a
// clip written again does not read back the pages of what it used to be.
export const cacheKey = (uri, item) =>
  `${uri.replace(/[^\w.-]+/g, '_')}-${item?.mtime ?? 0}-${item?.size ?? 0}`


export function idbPages(key) {
  return {
    async meta() {return (await user.get(KIND, key))?.meta ?? null},

    async setMeta(meta) {
      if (!await user.get(KIND, key)) await user.create(KIND, key, meta)

      // The size goes on the item, not just in the meta: what a cache costs
      // is the whole reason there is a limit on how many are kept
      return user.update(KIND, key,
        {meta, size: meta.bytes ?? 0, done: !!meta.done})
    },

    get(seq)      {return user.chunk(KIND, key, seq)},
    put(seq, buf) {return user.append(KIND, key, seq, buf)},
    clear()       {return user.remove(KIND, key)},
  }
}


// Everything cached, newest first
export const caches = async () =>
  (await user.all(KIND)).sort((a, b) => b.mtime - a.mtime)


// Drop the ones past KEEP, and anything a crash left half written.  Run before
// an import rather than after: the point is to have the room.
export async function sweep(except = '') {
  const spare = path => path == except || keep.has(path)
  const all   = await caches()
  const live  = all.filter(i => i.done && !spare(i.path))

  for (const item of all)
    if (!spare(item.path) && (!item.done || KEEP <= live.indexOf(item)))
      await user.remove(KIND, item.path)
}


export async function usage() {
  let bytes = 0
  for (const item of await caches()) bytes += item.size ?? 0

  return bytes
}
