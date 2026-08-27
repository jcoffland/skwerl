import registry, {parse, baseName, format} from './MediaRegistry.js'
import {saveStream} from './mediaSave.js'
import user from './UserMedia.js'

// Media a project owns rather than references.
//
// A Sampler that has recorded something holds audio no library item points at,
// and the project cannot reference its way there -- so it has to be carried.
// It is kept as an ordinary user sample under a dotted name, which is what
// keeps it out of the library listing (see UserMedia.hidden), and referenced by
// `data.src` like any other sample.  Nothing in MediaResolve or the worker has
// to know the difference.
//
// That covers this browser.  Getting it onto another one is what the .skwerl
// container is for: saving collects these into the file and opening puts them
// back (see projectFile.js).

// A dotted BASENAME is what is hidden, not a dotted folder
const PREFIX = '.part-'
const KIND   = 'sample'

let seq = 0


export const isPart = uri => {
  const at = parse(uri)
  return at?.source == 'user' && baseName(at.path).startsWith(PREFIX)
}


// A name no other component's part can collide with, including across a copy of
// the component that brought its own
export const partName = id =>
  `${PREFIX}${String(id).replace(/[^\w-]/g, '_')}-${Date.now()}-${seq++}.wav`


// Store one and hand back the uri to reference it by.  Straight to `user`, not
// through registry.put: this is the app's own bookkeeping and there is nothing
// for the overwrite hook to ask about.
export async function putPart(name, blob, meta = {}) {
  await user.put(KIND, name, blob, {mime: 'audio/wav', ...meta})

  return format('user', KIND, name)
}


// ...and one written as it is read, for a take too long to hold: its pages are
// on disk already and the wav is built from them in chunks (see mediaSave.
// saveStream, waveStream.streamStore)
export function putPartStream(name, blocks, info) {
  return saveStream(KIND, name, blocks, info)
}


// Every part a project references, by the name it goes into the container
// under.  Walks compounds too: a Sampler nested inside one is still holding
// its own recording.
export function partsOf(project) {
  const found = new Set()

  const walk = graph => {
    for (const comp of Object.values(graph?.components || {})) {
      for (const bag of [comp.data, ...Object.values(comp.state || {})
        .map(el => el?.data)])
        if (bag?.src && isPart(bag.src)) found.add(bag.src)

      walk(comp.data?.graph)
    }
  }

  walk(project)

  return found
}


// ...and their bytes, ready for the container.  One that has gone missing is
// left out rather than failing the save: a project that saves without a
// recording it can no longer find beats one that will not save at all.
export async function collectParts(project) {
  const parts = new Map

  for (const uri of partsOf(project))
    try {
      parts.set(baseName(parse(uri).path), await registry.raw(uri))

    } catch (e) {
      console.log(`Project part ${uri} missing: ${e.message}`)
    }

  return parts
}


// The other direction: what came out of a container goes into this browser's
// store, so the uris the project already holds resolve.  Anything of the same
// name is replaced -- the file being opened is the authority on its own media.
export async function installParts(parts) {
  for (const [name, blob] of parts)
    await user.put(KIND, name, blob, {mime: 'audio/wav'})

  return parts.size
}
