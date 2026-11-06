import registry, {KINDS, idRef} from './MediaRegistry.js'
import {packProject, unpackProject, packLibrary, unpackLibrary}
  from './projectFile.js'
import {hashOf} from './blobHash.js'

// What an export takes with it, so that it opens anywhere: the bytes of every
// blob its table lists, by hash (see projectFile, docs/Storage.md, Sharing).
// Everything else it uses it carries already -- documents are copies.  The
// other end keeps each by its hash, so nothing can collide.


// hash -> bytes, of every blob a document lists
export async function blobsOf(doc) {
  const out = new Map
  for (const hash of Object.keys(doc?.blobs ?? {}))
    out.set(hash, await registry.raw(`blob:${hash}`))
  return out
}


// ...and kept here, each checked against its name.  -> how many.
export async function installBlobs(blobs = new Map) {
  const store = registry.store('user')
  let n = 0

  for (const [hash, data] of blobs) {
    if (await store.hasBlob(hash)) continue
    if (await hashOf(data) != hash) throw new Error(`Not what it says: ${hash}`)
    await store.putBlob(data)
    n++
  }

  return n
}


// What an export from before blob tables carried: the user's own media by
// the ids they had there, put into this library under them, so the
// references in what was opened resolve -- and carried by the project as it
// loads (see carry.js).  Goes with the migration of references.
export async function installAssets(assets = []) {
  const store = registry.store('user')
  let n = 0

  for (const a of assets) {
    if (store.locate(a.id)?.path != undefined) continue

    const data = KINDS[a.kind]?.text && a.data instanceof Blob
      ? await a.data.text() : a.data
    const path = await registry.free(a.kind, a.path)
    await store.put(a.kind, path, data, a.meta, {id: a.id})
    n++

    // ...and a library is of use only once it is loaded
    if (a.kind == 'library')
      await (await import('./Libraries.js')).default.load(path)
  }

  return n
}


const asJSON = doc => JSON.stringify(doc, (k, v) => k == 'src' ? idRef(v) : v,
  2)


// A project or a component library as the library holds it, repacked as an
// export with its blobs.  Null for a kind that carries nothing.
export async function carried(kind, raw) {
  if (kind == 'project') {
    const {project, parts} = await unpackProject(raw)
    return packProject(asJSON(project), parts, await blobsOf(project))
  }

  if (kind == 'library') {
    const {lib} = await unpackLibrary(raw)
    return packLibrary(asJSON(lib), await blobsOf(lib))
  }

  return null
}
