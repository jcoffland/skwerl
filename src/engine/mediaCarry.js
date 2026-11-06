import registry, {KINDS, parse, idRef, isWaveDoc, isSampleDoc}
  from './MediaRegistry.js'
import {packProject, unpackProject, packLibrary, unpackLibrary}
  from './projectFile.js'
import {refsOf}   from './mediaRefs.js'
import {isPart}   from './projectParts.js'

// What an export takes with it, so that it opens where the user's own media is
// not: the assets it refers to, by id, and the installing of them at the other
// end (see projectFile, docs/Storage.md).  An id is only good in the library
// that minted it, so a file leaving that library must carry what its ids name.

// ...and what a document refers to in turn: a sample document's file, a
// wavetable set's items.  Their readers are loaded when one is met: behind
// them is the whole of the DSP, which an export of anything else has no use for.
async function docRefs(path, data) {
  try {
    if (isSampleDoc(path)) {
      const {sampsOf} = await import('./sampleFile.js')
      return sampsOf(typeof data == 'string' ? data
        : new TextDecoder().decode(data)).map(it => it.src)
    }

    if (isWaveDoc(path)) {
      const {itemsOf} = await import('./wavetableFile.js')
      return itemsOf(path, typeof data == 'string'
        ? new TextEncoder().encode(data) : data).map(it => it.src)
    }
  } catch (e) {}

  return []
}


const bytesOf = async data => data instanceof Blob
  ? new Uint8Array(await data.arrayBuffer()) : data


// What an export carries so it opens where its media is not: every one of the
// user's own a project refers to, and what those refer to, by id.  A project's
// parts travel as parts (see projectParts).
export async function assetsOf(project) {
  const out = new Map

  const add = async uri => {
    const at = parse(uri)
    if (!at?.id || at.missing || out.has(at.id) || isPart(uri)) return

    const data = await registry.raw(uri)
    out.set(at.id, {id: at.id, kind: at.kind, path: at.path,
      meta: (await registry.item(uri))?.meta ?? {}, data})

    for (const inner of await docRefs(at.path, await bytesOf(data)))
      if (inner) await add(inner)
  }

  for (const uri of refsOf(project)) await add(uri)

  return [...out.values()]
}


// The other end: what an export carried goes into this library under the ids
// it had, so the references in what was opened resolve.  One this library
// already has is left as it is -- it is the same asset.
export async function installAssets(assets) {
  const store = registry.store()
  let n = 0

  for (const a of assets) {
    if (store.locate(a.id)?.path != undefined) continue

    const data = KINDS[a.kind]?.text && a.data instanceof Blob
      ? await a.data.text() : a.data
    await store.put(a.kind, await registry.free(a.kind, a.path), data, a.meta,
      {id: a.id})
    n++
  }

  return n
}


const asJSON = doc => JSON.stringify(doc, (k, v) => k == 'src' ? idRef(v) : v,
  2)
const unique = list => [...new Map(list.map(a => [a.id, a])).values()]


// A project or a component library as the library holds it, repacked as an
// export: what it carried already, and what it refers to now.  Null for a kind
// that carries nothing.
export async function carried(kind, raw) {
  if (kind == 'project') {
    const {project, parts, assets} = await unpackProject(raw)
    return packProject(asJSON(project), parts,
      unique([...assets, ...await assetsOf(project)]))
  }

  if (kind == 'library') {
    const {lib, assets} = await unpackLibrary(raw)
    return packLibrary(asJSON(lib),
      unique([...assets, ...await assetsOf(lib)]))
  }

  return null
}
