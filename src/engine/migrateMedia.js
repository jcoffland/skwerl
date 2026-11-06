import ChunkStore from './ChunkStore.js'
import user       from './AssetStore.js'

// The library as it was -- items by path over chunks, in `skwerl-media` --
// moved into assets over blobs (see AssetStore, docs/Storage.md).  Once, on the
// first load that finds the old database, before anything reads the library;
// the old one is deleted only when every item has made it.
//
// Joseph is the only user, so this goes once his library has been through it.

const OLD = 'skwerl-media'

// A cache, never media: rebuilt where it is next wanted (see idbPages)
const SKIP = new Set(['wavecache'])


// Without asking the old database into being by opening it
async function present() {
  const dbs = await indexedDB.databases?.()
  return !dbs || dbs.some(d => d.name == OLD)
}


// Returns how many items moved.  An item written as it arrived and never
// finished -- a take a crash cut short -- moves unfinished, for
// RecordingStore.recover to close out as it would have.
export async function migrate(onProgress = () => {}) {
  if (!await present()) return 0

  const old   = new ChunkStore(OLD)
  const items = (await old.items()).filter(i => !SKIP.has(i.kind))
  let failed  = 0

  for (let i = 0; i < items.length; i++) {
    const {kind, path, meta, mtime, done} = items[i]
    onProgress(i / items.length, path)

    try {
      const data = await old.load(kind, path)

      if (done) await user.put(kind, path, data, meta, {mtime})
      else {
        await user.create(kind, path, meta)
        await user.append(kind, path, 0, data)
      }

    } catch (e) {
      failed++
      console.log(`Moving ${kind}/${path}: ${e.message}`)
    }
  }

  old.db?.close()

  if (failed) console.log(`${OLD} kept: ${failed} items did not move`)
  else indexedDB.deleteDatabase(OLD).onblocked = () =>
    console.log(`${OLD} is open elsewhere; deleted when that closes`)

  return items.length
}
