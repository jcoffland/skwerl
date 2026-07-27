import media     from './MediaLibrary.js'
import WaveTable  from '../algo/WaveTable.js'

// A project references a media table by path rather than embedding it, and the
// samples never travel through the command system either: the undo history is
// part of the saved project, so a 1.4MB table in a patch is stored twice (with
// its inverse) and blows the localStorage quota on the next autosave.
//
// So `src` is all that persists, and this fetches the rest.  It also BUILDS
// the band-limited pyramid here, on the main thread, and hands the worker the
// finished arrays: decoding and building cost tens of milliseconds, which on
// the audio thread is a dropout -- an audible click on every table change.
//
// What each worker component holds is tracked here by component id, not on the
// config, so a copy of a component (a new id) resolves for itself and nothing
// about the samples has to survive a save.

const KIND     = 'wavetable'   // extend when a second media kind appears
const loaded   = new Map()     // component id -> the table the worker has
const inflight = new Set()


// What a component's config asks for, as a comparable key
const wanted = data => {
  if (typeof data?.src == 'string' && data.src) return data.src
  if (data?.table) return `embedded:${data.table.length}:${data.table.slice(0, 32)}`
  return null
}


export default async function resolveMedia(graph, engine, path = '') {
  const jobs = []
  const live = new Set()

  // One media holder: a component, or a named element of a linked compound
  // (whose leaf the UI can't see -- the worker hoists its data onto the face).
  const request = (cid, port, data) => {
    const key = port == undefined ? cid : `${cid}.${port}`
    live.add(key)

    const want = wanted(data)
    if (want == (loaded.get(key) ?? null) || inflight.has(key)) return

    inflight.add(key)
    jobs.push(load(data, key, want, engine, cid, port)
      .finally(() => inflight.delete(key)))
  }

  const walk = (graph, path) => {
    for (const [id, comp] of Object.entries(graph?.components || {})) {
      const cid = path ? `${path}/${id}` : id

      request(cid, undefined, comp.data)
      for (const [port, el] of Object.entries(comp.state || {}))
        request(cid, port, el?.data)

      walk(comp.data?.graph, cid)
    }
  }

  walk(graph, path)

  // Holders that went away
  if (!path) for (const key of loaded.keys())
    if (!live.has(key) && !inflight.has(key)) loaded.delete(key)

  if (jobs.length) await Promise.all(jobs)
  return jobs.length
}


// Hand a component's table to the worker, or clear it back to the default.
// `loaded` is set either way, so an unavailable file falls back instead of
// refetching on every command; nothing here is persisted, so a reload retries.
async function load(data, key, want, engine, cid, port) {
  let levels = null
  let size   = null

  if (want)
    try {
      const table = data.src ?
        WaveTable.fromWav(await media.load(KIND, data.src)) :
        WaveTable.fromBase64(data.table, data.frameSize || 2048)

      levels = table.levels
      size   = table.size

    } catch (e) {
      console.log(`Wavetable ${want} unavailable: ${e.message}`)
    }

  loaded.set(key, want)
  engine?.previewEdit(cid, [
    ['set', ['data', '_levels'], levels],
    ['set', ['data', '_size'], size],
  ], port)
}


// Play a table without committing to it.  The next resolveMedia sees that the
// worker holds something the config doesn't ask for and puts it back, so
// cancelling an audition needs no bookkeeping of its own.
export async function audition(cid, port, src, engine) {
  try {
    const table = WaveTable.fromWav(await media.load(KIND, src))
    loaded.set(port == undefined ? cid : `${cid}.${port}`, src)
    engine?.previewEdit(cid, [
      ['set', ['data', '_levels'], table.levels],
      ['set', ['data', '_size'], table.size],
    ], port)
    return true

  } catch (e) {
    console.log(`Wavetable ${src} unavailable: ${e.message}`)
    return false
  }
}
