import registry, {parse, baseName, format} from './MediaRegistry.js'
import {stamp} from './mediaPath.js'

// Media a project owned rather than referenced -- what there was before a
// Sampler's take had to be saved by name (Joseph, 2026-11-05).  A take kept
// then became an ordinary user sample under a dotted name, out of every
// listing, carried in the .skwerl file under `parts/` and put back on open
// (see projectFile.js).  Nothing makes one now: a take is saved into `takes/`
// or dropped (see SampleFace.keepTake), and a project refers to it like any
// sample.  What is here reads the old ones, and brings them out into the open.

// A dotted BASENAME is what is hidden, not a dotted folder
const PREFIX = '.part-'
const KIND   = 'sample'
const PART   = /^\.part-(.+)-(\d+)-\d+\.wav$/


export const isPart = uri => {
  const at = parse(uri)
  return at?.source == 'user' && baseName(at.path).startsWith(PREFIX)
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
    await registry.write(KIND, name, blob, {mime: 'audio/wav'})

  return parts.size
}


// Every part there is, moved into `takes/` where it can be seen and deleted,
// named for the component and the time it was recorded.  Its id keeps every
// reference to it.  Run on every start: an old project file opened since has
// put its parts back in hidden.
export async function partsToTakes() {
  let n = 0

  for (const item of await registry.store().all(KIND)) {
    const m = PART.exec(baseName(item.path))
    if (!item.done || !m) continue

    const dest = await registry.free(KIND,
      `takes/${m[1]} ${stamp(new Date(+m[2]))}.wav`)
    await registry.move(format('user', KIND, item.path), dest)
    n++
  }

  return n
}
