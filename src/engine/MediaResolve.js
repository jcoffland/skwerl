import registry, {parse, isWaveDoc} from './MediaRegistry.js'
import {samples}  from './mediaAudio.js'
import WaveTable  from '../algo/WaveTable.js'
import {docSamples} from './wtWave.js'
import {RAW_SIZE, docKey, frameOf, renderFrame, posOf} from './frameDoc.js'
import {clipSeconds} from './WaveCache.js'
import {openPaged, closeSample, HOLD_SECONDS} from './samplePages.js'
import {derive, isDefault} from '../algo/waveParams.js'
import {mediaFailed, clearHolder} from './projectErrors.js'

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

  const request = (cid, port, data) => {
    if (data && bags.has(data)) return
    if (data) bags.add(data)

    const key = port == undefined ? cid : `${cid}.${port}`
    live.add(key)

    const want = wanted(data)
    if (want == (held.get(key) ?? null) || inflight.has(key)) return

    inflight.add(key)
    jobs.push(load(data, key, want, engine, cid, port, held)
      .finally(() => inflight.delete(key)))
  }

  const walk = (graph, path) => {
    for (const [id, comp] of Object.entries(graph?.components || {})) {
      const cid = path ? `${path}/${id}` : id

      // Face elements first: where one shares its leaf's bag, the face name is
      // the holder and the leaf's own request below is the duplicate.
      for (const [port, el] of Object.entries(comp.state || {}))
        request(cid, port, el?.data)

      request(cid, undefined, comp.data)
      walk(comp.data?.graph, cid)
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
      Object.assign(values, await decode(data, engine, cid))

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
