import registry, {parse, isWaveDoc} from './MediaRegistry.js'
import {samples}  from './mediaAudio.js'
import WaveTable  from '../algo/WaveTable.js'
import {docSamples} from './wtWave.js'
import {RAW_SIZE, docKey, frameOf, renderFrame, posOf} from './frameDoc.js'
import {clipSeconds} from './WaveCache.js'
import {openPaged, closeSample, HOLD_SECONDS} from './samplePages.js'
import {derive, isDefault} from '../algo/waveParams.js'
import {mediaFailed, clearHolder} from './projectErrors.js'
import {elRef}     from './Compound.js'
import {pubState}  from './CompoundMap.js'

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

// `src` is a media URI; a bare path is read as a built-in wavetable, which is
// how every project written before the library existed stores one.
const loaded   = new Map()     // component id -> the table the worker has
const inflight = new Set()

// Media INSIDE a linked compound, harvested where the tree is whole.
//
// A media reference is an instance setting like any other: it is stored on the
// instance beside the knob positions and pushed down on expand, exactly as a
// port value is (see Libraries.refConfig, which says so).  What is different is
// that a value IS the setting while a `src` is a pointer somebody has to
// dereference -- and dereferencing happens up here, because a fetch and a
// band-limited pyramid on the audio thread is a dropout.
//
// This walk runs over the UI's graph, and a linked compound crosses to the UI as
// its face alone (see CompoundMap.faceOnly).  So a table held deeper than that
// face -- a leaf inside a compound nested in a linked one -- was never fetched,
// and the component played its default instead: the same patch sounded one way
// linked and another imported, with every visible setting identical.
//
// App.command expands every reference before sending the graph on, so the whole
// tree exists there for one moment.  This is that moment kept: what it finds is
// requested by every later walk, so those holders stay live and the sweep at the
// end of a full resolve does not evict them.  renderSong needs none of it -- it
// expands the project before resolving, which is why an offline render always
// got this right.
const deep = new Map()         // top-level component id -> [{path, data}]


// The leaves a compound's own face publishes a bag for.  Crossing into a linked
// compound the UI can still SEE, those are already reached by the walk -- only
// what its face does not publish is stranded.
const faceLeaves = cfg => new Set((cfg.ui || [])
  .filter(u => u.state).map(u => elRef(u)?.id).filter(Boolean))


// Everything under `config` that the walk below cannot reach, by the path it
// answers to.  Leaves only: below a ref boundary a nested face is a
// republication of the leaf's own bag, and the leaf is what the worker keys.
export function harvestMedia(id, config) {
  const out = []

  const walk = (cfg, path, inRef) => {
    const kids = cfg.data?.graph?.components
    if (!kids) {
      if (inRef && wanted(cfg.data)) out.push({path, data: cfg.data})
      return
    }

    const skip = !inRef && cfg.ref ? faceLeaves(cfg) : null

    for (const [k, inner] of Object.entries(kids))
      if (!skip?.has(k))
        walk(inner, path ? `${path}/${k}` : k, inRef || !!cfg.ref)
  }

  walk(config, '', false)

  if (out.length) deep.set(id, out)
  else deep.delete(id)
}


// A component that went away, or the whole graph replaced
export function dropMedia(id) {
  if (id == undefined) deep.clear()
  else deep.delete(id)
}


// One fetch and one pyramid however many components ask for the same thing.
// `want` is already the identity of what a holder wants -- the uri with its
// edits, or a document's fingerprint -- so it is the key.
//
// Only the table branches.  A SAMPLE is cached a layer down already, by uri (see
// mediaAudio), and the one branch that must never be shared is the paged window:
// `openPaged` registers a filler against the component that asked, so that one
// is per holder by construction (see samplePages).  Deciding from `data` rather
// than from what came back, since which branch a sample takes is only known
// after its length has been read.
const decoded = new Map()      // want -> Promise<values>

const cacheable = data =>
  !!data?.frames?.length || !data?.src || parse(data.src).kind == 'wavetable'

// ...and the samples themselves, where the holder was handed some.  For the one
// side that needs the audio rather than a note of which sample it was: a
// Sampler's take appends to what it was holding, and this is where that comes
// from (see AudioEngine.onTake).  They are the decode cache's own arrays, so
// this costs a reference.
const sent = new Map()

export const sentSamples = cid => sent.get(cid) ?? null


// What a component's config asks for, as a comparable key.  The edits are part
// of it: they are what turns the base into the buffer, so changing them asks
// for something the worker is not holding (see decode).
const wanted = data => {
  const edits = (data?.edits?.length ? `#${JSON.stringify(data.edits)}` : '') +
    (isDefault(data?.params) ? '' : `#${JSON.stringify(data.params)}`)

  // A document held INLINE, which is what an oscillator authoring its own frames
  // holds instead of a path -- and it wins over one, since a component asked to
  // edit its frames is no longer playing the file they came from.
  //
  // Keyed by the document's FINGERPRINT (see frameDoc.docKey).  Not by its JSON:
  // this runs on every command, and a 256-frame document is over a megabyte of
  // it.
  if (data?.frames?.length) return `doc:${docKey(data.frames)}`

  if (typeof data?.src == 'string' && data.src) return data.src + edits
  if (data?.table) return `embedded:${data.table.length}:${data.table.slice(0, 32)}`
  return null
}


// `held` is whose worker is being tracked.  The engine's is the default; an
// offline render passes its own, because the worker holding its media is not
// the one playing and neither can answer for the other's (see renderSong.js).
export default async function resolveMedia(graph, engine, path = '',
    held = loaded) {
  const jobs = []
  const live = new Set()

  // One media holder: a component, or a named element of a compound, which
  // publishes the bag of the leaf behind it (see CompoundMap.hoistFace).  Where
  // those are one bag the face is the holder, since it is the name the UI
  // addresses -- an audition is cancelled by forgetting that key (see
  // audition), and fetching by both names would build the same table twice.
  const bags = new Set()

  // What is still wanted anywhere, so the decode cache can be pruned to it
  const wants = new Set()

  const request = (cid, port, data) => {
    if (data && bags.has(data)) return
    if (data) bags.add(data)

    const key = port == undefined ? cid : `${cid}.${port}`
    live.add(key)

    const want = wanted(data)
    if (want) wants.add(want)
    if (want == (held.get(key) ?? null) || inflight.has(key)) return

    inflight.add(key)
    jobs.push(load(data, key, want, engine, cid, port, held)
      .finally(() => inflight.delete(key)))
  }

  const walk = (graph, path) => {
    for (const [id, comp] of Object.entries(graph?.components || {})) {
      const cid = path ? `${path}/${id}` : id

      // Face elements first: where one shares its leaf's bag, the face name is
      // the holder and the leaf's own request below is the duplicate.  Through
      // the PUBLICATION, since a compound's bag is the leaf's and lives there
      // (see CompoundMap.pubState).
      for (const port of Object.keys(comp.pub?.state ?? comp.state ?? {}))
        request(cid, port, pubState(comp, port)?.data)

      request(cid, undefined, comp.data)
      walk(comp.data?.graph, cid)

      // ...and whatever is buried where this walk cannot follow, which is
      // inside a linked compound (see harvestMedia).  Addressed by the leaf's
      // own path, which is what the worker keys its components by.
      for (const h of deep.get(cid) || [])
        request(`${cid}/${h.path}`, undefined, h.data)
    }
  }

  walk(graph, path)

  // Holders that went away, and whatever was being kept filled for them
  if (!path) for (const key of held.keys())
    if (!live.has(key) && !inflight.has(key)) {
      held.delete(key)
      sent.delete(key)
      closeSample(key)
      clearHolder(key)      // ...including one blamed for a missing file
    }

  // ...and tables nothing asks for any more.  A pyramid is megabytes, so this
  // is held only for as long as something is playing it.
  if (!path) for (const want of decoded.keys())
    if (!wants.has(want)) decoded.delete(want)

  if (jobs.length) await Promise.all(jobs)
  return jobs.length
}


// Every cache key the worker might be holding.  All of them are sent every
// time, so switching a component from one kind of media to another leaves
// nothing of the old behind -- including a take, which a newly loaded sample
// replaces.
const CLEAR = {_levels: null, _size: null, _samples: null, _window: null,
  _take: null, _frame: null}


// ONE frame of a document rebuilt, as the op to send with the edit that changed
// it (see ui/FrameEditor.hostPreview).
//
// A component playing a document reads the band-limited pyramid, not the
// descriptions, and building one is an FFT per level per frame -- so it happens
// here, on the main thread, and only where a committed edit says the document
// changed (see decode).  Which leaves a DRAG silent until it is released.
//
// A frame is that over the frame count, and a drag can only change the frame it
// is on, so this is what a preview carries and the audio side splices it into
// the pyramid it is already playing (see audio/Wavetable.onEdit).  Sent in the
// SAME edit as the description on purpose: two edits would swap the table
// between them, and a swap crossfades for 10ms off the fast read path.
export function frameLevelOp(frame, index, count) {
  const cycle = renderFrame(frameOf(frame), posOf(index, count),
    new Float32Array(RAW_SIZE), index)

  return ['set', ['data', '_frame'],
    {index, levels: WaveTable.frameLevels(cycle, RAW_SIZE)}]
}


// What the uri says it is decides how it is decoded, so nothing here has to
// know which component asked -- a Wavetable takes a band-limited pyramid, a
// Sampler takes plain channel data at the engine's rate.
async function decode(data, engine, cid) {
  // The descriptions rendered to samples and band limited, which is the whole of
  // what an oscillator needs to play a document it holds.  On the main thread,
  // like every other table: the pyramid is an FFT per level per frame, and that
  // on the audio thread is a dropout.
  if (data.frames?.length) {
    const table = new WaveTable(docSamples(data), RAW_SIZE)
    return {_levels: table.levels, _size: table.size}
  }

  if (!data.src) {
    const table = WaveTable.fromBase64(data.table, data.frameSize || 2048)
    return {_levels: table.levels, _size: table.size}
  }

  if (parse(data.src).kind == 'wavetable') {
    // Both formats live under that kind, and only this tells them apart.  A
    // frame document's shapes are DESCRIPTIONS, so they are rendered here where
    // a .wav is decoded -- which is the whole of what an oscillator needs to
    // accept one (see engine/frameDoc.js).
    const table = isWaveDoc(parse(data.src).path)
      ? new WaveTable(docSamples(await registry.json(data.src)), RAW_SIZE)
      : WaveTable.fromWav(await registry.bytes(data.src))

    return {_levels: table.levels, _size: table.size}
  }

  const rate = engine?.ctx?.sampleRate ?? 44100

  // A sample too long to hold is not decoded at all: what goes over is a window
  // over its page cache, which a worker keeps filled (see samplePages).  Its
  // own edits do not come with it -- reading a piece list per sample is not what
  // a grain cloud should be doing -- so the region ports are the trim there.
  if (HOLD_SECONDS < await clipSeconds(data.src)) {
    if (data.edits?.length || !isDefault(data.params))
      console.log(`Sample ${data.src} is too long to edit; playing it as it is`)

    return {_window: await openPaged(data.src, cid,
      {onProgress: p => engine?.onCaching?.(cid, p), serve: !engine?.offline})}
  }

  const {channels} = await samples(data.src, rate)
  if (!data.edits?.length && isDefault(data.params)) return {_samples: channels}

  // A component's own edits, replayed onto what it loaded.  Copied first --
  // these are the decode cache's own arrays, and every other component loading
  // the same sample is handed them too (see mediaAudio.load).
  //
  // This is where a Sampler's buffer comes from: a base it never writes to,
  // plus a list of what was done to it.  The library item is left alone, the
  // edits ride in the project, and undoing one is an ordinary command.
  return {_samples: derive(channels, rate, data.edits, data.params)}
}


// ...shared where it can be (see `decoded`).  The arrays cross to the worker by
// postMessage, which COPIES them, so handing the same pyramid to two components
// is a reference here and two tables there -- exactly what the sample cache a
// layer down already does (see mediaAudio).
const decodeOnce = (data, engine, cid, want) => {
  if (!cacheable(data)) return decode(data, engine, cid)

  const hit = decoded.get(want)
  if (hit) return hit

  // Dropped on failure, so a file that was missing when it was first asked for
  // is tried again rather than remembered as broken
  const job = decode(data, engine, cid)
    .catch(e => {decoded.delete(want); throw e})

  decoded.set(want, job)
  return job
}


// Hand a component its media, or clear it back to the default.  `held` is set
// either way, so an unavailable file falls back instead of refetching on every
// command; nothing here is persisted, so a reload retries.
async function load(data, key, want, engine, cid, port, held) {
  const values = {...CLEAR}

  // Whatever this holder was blamed for, it is being resolved again -- and it
  // may be asking for a different file this time (see projectErrors)
  clearHolder(key)

  if (want)
    try {
      Object.assign(values, await decodeOnce(data, engine, cid, want))

    } catch (e) {
      // The fall back below is the whole of what the user saw until now: the
      // component goes quiet, this line goes to a console nobody has open.
      // `data.src` and not `want`, which carries the edits as a cache key.
      if (typeof data.src == 'string' && data.src)
        mediaFailed(data.src, {key, cid, port, data})

      console.log(`Media ${want} unavailable: ${e.message}`)
    }

  if (values._samples) sent.set(key, values._samples)
  else sent.delete(key)

  held.set(key, want)
  engine?.previewEdit(cid,
    Object.entries(values).map(([k, v]) => ['set', ['data', k], v]), port)
}


// Hear a library item in the component without committing to it.  Decoded the
// same way a committed one is, so a table and a sample both work.  The next
// resolveMedia sees that the worker holds something the config doesn't ask for
// and puts it back, so cancelling an audition needs no bookkeeping of its own.
export async function audition(cid, port, src, engine) {
  try {
    const values = {...CLEAR, ...await decode({src}, engine, cid)}

    // Forget both keys this holder could be tracked under rather than claiming
    // one of them holds `src`.  A class component takes the edit on its own
    // data whatever port it was addressed by, so a key naming the port would
    // describe the worker wrongly -- and the next resolve, finding nothing
    // wanted there, would clear the audition straight back out again.
    loaded.delete(cid)
    if (port != undefined) loaded.delete(`${cid}.${port}`)

    engine?.previewEdit(cid,
      Object.entries(values).map(([k, v]) => ['set', ['data', k], v]), port)
    return true

  } catch (e) {
    console.log(`Media ${src} unavailable: ${e.message}`)
    return false
  }
}
