import {shallowReactive} from 'vue'
import {parse, baseName} from './MediaRegistry.js'
import {samples}  from './mediaAudio.js'
import WaveTable  from '../algo/WaveTable.js'
import {docSamples} from './wtWave.js'
import {readWavetable, tableSamples} from './wavetableFile.js'
import {RAW_SIZE, docKey, frameOf, renderFrame, posOf} from './frameDoc.js'
import {clipSeconds} from './SampleCache.js'
import {openPaged, closeSample, HOLD_SECONDS} from './samplePages.js'
import SampleWindow, {chansOf} from '../algo/SampleWindow.js'
import {droppedEdits, sampOf, freezing} from './sampleDoc.js'
import {freezeDoc, forgetFrozen} from './freeze.js'
import ComponentRegistry from './ComponentRegistry.js'
import {peaks} from './mediaPreview.js'
import {readPresets} from './pm6File.js'
import {mediaFailed, clearHolder, noticed} from './projectErrors.js'
import {elRef}     from './Compound.js'
import {pubState}  from './CompoundMap.js'

// A project references a media table by path rather than embedding it, and the
// samples never travel through the command system either: an undo step keeps
// what its edit replaced, and the history is held to a few MB (see History), so
// a 1.4MB table in a patch would push out every other step.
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


// The worker tore its graph down and built it again, so everything it was
// holding went with it -- `held` is now a claim about a worker that no longer
// exists.  Forgetting it makes the next resolve send the lot again.
//
// `sent` and `drawn` are kept: those are THIS side's caches of what was
// decoded, and a rebuild over there says nothing about them.
//
// Nothing did this, so after a rebuild a Lanes played silence until something
// changed a `src` or the page was reloaded -- "samples just stop playing for
// some unknown reason" (Joseph, 2026-09-21).
export function forgetHeld() {loaded.clear()}


// A file written over: whatever was decoded from it, and every holder that was
// sent it, is out of date.  Both caches are keyed by what was WANTED, which is
// the uri and whatever is rendered from it after a `#` (see wanted), so they
// are dropped by that and the next resolve sends the file again to everything
// playing it -- the edit of a shared wavetable reaching every oscillator on it
// (see docs/Wavetable_Refs.md).  Whether anything was, so a write nothing plays
// costs no resolve.
export function forgetUri(uri) {
  const of = want => partsOf(want)
    .some(w => w == uri || !!w?.startsWith(`${uri}#`))
  let hit  = false

  for (const want of decoded.keys()) if (of(want)) hit = decoded.delete(want)
  for (const [key, want] of loaded) if (of(want)) hit = loaded.delete(key)

  return hit
}


// ...and ONE component, by id: what it was sent is forgotten, so the next
// resolve sends it again -- the file it points at, over whatever an edit
// session was auditioning on it (see components/WaveDocEditor.vue)
export function forgetComp(cid) {
  for (const key of loaded.keys())
    if (key == cid || key.startsWith(`${cid}.`)) loaded.delete(key)
}


// ...or held as needing to be sent again whatever its config wants -- nothing
// included, which forgetting it would read as already sent: a take recorded
// into a Sampler and not kept, put back to what the Sampler had
const STALE = Symbol('stale')

export function staleComp(cid) {
  for (const key of loaded.keys())
    if (key.startsWith(`${cid}.`)) loaded.set(key, STALE)
  loaded.set(cid, STALE)
}


// A component that went away, or the whole graph replaced.  A new project has
// no use for the last one's renders either (see engine/freeze.js).
export function dropMedia(id) {
  if (id == undefined) {
    deep.clear()
    forgetFrozen()

  } else deep.delete(id)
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

const cacheable = data => !!data?.frames?.length || !data?.src ||
  ['wavetable', 'pm6'].includes(parse(data.src).kind)

// ...and the samples themselves, where the holder was handed some.  For the one
// side that needs the audio rather than a note of which sample it was: a
// Sampler's take appends to what it was holding, and this is where that comes
// from (see AudioEngine.onTake).  They are the decode cache's own arrays, so
// this costs a reference.
const sent = new Map()

export const sentSamples = cid => sent.get(cid) ?? null


// ...and the peak envelope of what was sent, for a view that draws a bag it has
// no other account of.  A Lanes sample clip is the case: the block on the lane
// has to show THE AUDIO THE DSP IS PLAYING -- the file with that clip's own
// edits and values on it -- and deriving that again on the UI side would be a
// second decode and a second answer to a question already answered here.
//
// So the envelope is of the very arrays that went to the worker, which is as
// close to "what you see is what you hear" as a picture gets: no envelope means
// the audio never reached the DSP, and that is worth being able to see.
//
// Only for a NESTED bag.  Every other holder is a component, and a component's
// views draw from the file themselves (see ui/kinds/sample/sampleBag.js, SampleFace).
//
// Reactive because a canvas is not: the write brings back every view holding
// that key, through whatever computed built it.  Shallow -- the envelope is a
// typed array, and a deep proxy over one would be read a pixel at a time.
const drawn = shallowReactive(new Map())

// ...at a column per DRAW_SPAN samples, so a clip zoomed in on a stretch of a
// long file still has a column or more a pixel: the library's 512 across the
// whole file drew a vocal as a row of blocks (Joseph, 2026-09-30).  Capped,
// since a pixel takes the extremes of every column it covers one by one (see
// ui/kinds/sample/SampleUI.paintWave).
const DRAW_SPAN = 64
const DRAW_MAX  = 1 << 16
const drawCols  = len =>
  Math.max(512, Math.min(DRAW_MAX, Math.ceil(len / DRAW_SPAN)))

export const sentPeaks = key => drawn.get(key) ?? null

// How a nested bag is keyed, for a view that wants to ask about one: by WHAT IT
// WANTS, which is the FILE.  Not by where it sits -- a clip's path is its index
// in a list and a list moves under it.
export const bagKey = (cid, data) => `${cid}#${wanted(data) ?? ''}`


// What a component's config asks for, as a comparable key.  The file and
// nothing else: what is done to a sample is read rather than rendered, so two
// bags on one file want the same thing however differently they play it (see
// decode, engine/SampleSource.js).
//
// A Wavetable's BANKS are one holder wanting every bank's table, so the key is
// all of theirs -- never null, since a bank switched back to the default has to
// reach the worker as well (see decodeBanks).
const wanted = data => {
  if (Array.isArray(data?.banks))
    return BANKS + JSON.stringify(data.banks.map(b => wanted(b)))

  // A document held INLINE, which is what an oscillator authoring its own frames
  // holds instead of a path -- and it wins over one, since a component asked to
  // edit its frames is no longer playing the file they came from.
  //
  // Keyed by the document's FINGERPRINT (see frameDoc.docKey).  Not by its JSON:
  // this runs on every command, and a 256-frame document is over a megabyte of
  // it.
  if (data?.frames?.length) return `doc:${docKey(data.frames)}`

  // The file, plus whatever has to be RENDERED from it: a region asking for a
  // vocoder is work the fetch does, so changing one has to ask for something
  // the worker is not holding (see engine/freeze.js).  Everything else about a
  // document is read where the sample is played and belongs to no key at all.
  //
  // ...and which of a set's items, where the file is one (see
  // engine/wavetableFile.js)
  if (typeof data?.src == 'string' && data.src)
    return data.src + (0 < data.item ? `@${data.item}` : '') +
      freezing(data).map(f => `#${f.key}`).join('')
  if (data?.table) return `embedded:${data.table.length}:${data.table.slice(0, 32)}`
  return null
}


// ...and the keys a banked one is made of, each decoded and cached on its own
const BANKS   = 'banks:'
const partsOf = want => want?.startsWith(BANKS)
  ? JSON.parse(want.slice(BANKS.length)) : [want]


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

  // Nested bags, gathered by KEY before any of them is fetched: one fetch per
  // distinct thing wanted, written to every bag that wants it.
  const nest = new Map()     // key -> {cid, want, data, ats}

  // `at` is where the decoded values are WRITTEN, as a path into the component's
  // config.  `['data']` for a component's own bag, which is every holder there
  // was until a Lanes clip -- one of those is a bag nested inside `data`, and
  // the only thing that differs about it is how deep it sits (see mediaBags).
  const request = (cid, port, data, at, comp) => {
    if (data && bags.has(data)) return
    if (data) bags.add(data)

    // A nested bag is keyed by WHAT IT WANTS and not by where it sits.  Its
    // path is its position in a list, and a list moves: adding a clip to a lane
    // renumbered every clip after it, so every one of their keys went stale --
    // the old ones swept, the new ones fetched afresh.  Which is a flicker
    // through the WRONG clip's waveform on every add, and a re-fetch of audio
    // nothing had lost (Joseph, 2026-09-21).
    //
    // Two clips on one file are then one holder, which is what they should
    // always have been: one decode, one envelope, both written.
    if (at) return nestBag(cid, data, comp)

    const key = port == undefined ? cid : `${cid}.${port}`
    live.add(key)

    const want = wanted(data)
    for (const w of partsOf(want)) if (w) wants.add(w)
    if (want == (held.get(key) ?? null) || inflight.has(key)) return

    inflight.add(key)
    jobs.push(load(data, key, want, engine, cid, port, held, [at])
      .finally(() => inflight.delete(key)))
  }


  const nestBag = (cid, data, comp) => {
    const want = wanted(data)
    const key  = bagKey(cid, data)

    // Two clips on one file are one holder, and the lookup below finds both
    if (nest.has(key)) return

    // ...and where it IS is asked again when the audio is ready, of the
    // component's data as it is then.  The path here is a lane's slot and a
    // clip's place in its list, and a decode takes long enough for lanes to be
    // deleted and put back under it: written where it was, it landed on a
    // lane that was gone, or a clip that was now another (Joseph, 2026-10-01).
    // `comp` answers the component as it is then, by its id in its graph
    const ats = () => ComponentRegistry[comp()?.type]?.mediaBags?.(comp())
      .filter(b => bagKey(cid, b.data) == key).map(b => b.at) ?? []

    nest.set(key, {cid, want, data, ats})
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

      // ...and any media bag the CLASS says it holds inside its data.  A Lanes
      // keeps one per sample clip, several lanes deep, which no walk over
      // components and face elements could find (see audio/Lanes.mediaBags).
      for (const b of ComponentRegistry[comp.type]?.mediaBags?.(comp) ?? [])
        request(cid, undefined, b.data, b.at, () => graph.components?.[id])

      walk(comp.data?.graph, cid)

      // ...and whatever is buried where this walk cannot follow, which is
      // inside a linked compound (see harvestMedia).  Addressed by the leaf's
      // own path, which is what the worker keys its components by.
      for (const h of deep.get(cid) || [])
        request(`${cid}/${h.path}`, undefined, h.data)
    }
  }

  walk(graph, path)

  // ...and now the nested ones, one fetch apiece however many bags asked
  for (const [key, {cid, want, data, ats}] of nest) {
    live.add(key)
    if (want) wants.add(want)
    if (want == (held.get(key) ?? null) || inflight.has(key)) continue

    inflight.add(key)
    jobs.push(load(data, key, want, engine, cid, undefined, held, ats)
      .finally(() => inflight.delete(key)))
  }

  // Holders that went away, and whatever was being kept filled for them
  if (!path) for (const key of held.keys())
    if (!live.has(key) && !inflight.has(key)) {
      held.delete(key)
      sent.delete(key)
      drawn.delete(key)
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
// replaces.  Bar `_banks`: a banked holder is sent its banks every time, and an
// audition is heard on the bank on show rather than in place of them all.
const CLEAR = {_levels: null, _size: null, _window: null, _frozen: null,
  _take: null, _frame: null, _presets: null}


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
// Sampler takes plain channel data at the engine's rate.  `feed` is what a
// paged sample's filler is registered as: the component, or one of its banks.
async function decode(data, engine, cid, feed = cid) {
  // The descriptions rendered to samples and band limited, which is the whole of
  // what an oscillator needs to play a document it holds.  On the main thread,
  // like every other table: the pyramid is an FFT per level per frame, and that
  // on the audio thread is a dropout.
  if (data.frames?.length) return docLevels(data)

  if (!data.src) {
    const table = WaveTable.fromBase64(data.table, data.frameSize || 2048)
    return {_levels: table.levels, _size: table.size}
  }

  if (parse(data.src).kind == 'wavetable') {
    // Either format, as samples: a frame document's shapes are DESCRIPTIONS,
    // so they are rendered where a .wav is decoded -- which is the whole of
    // what an oscillator needs to accept one (see engine/wavetableFile.js)
    const got   = (await readWavetable(data.src))[data.item | 0]
    if (!got) throw new Error(`no item ${data.item | 0}`)
    const t     = tableSamples(got)
    const table = new WaveTable(t.data, t.size)

    return {_levels: table.levels, _size: table.size}
  }

  // A PM-6 bank: its preset documents, from either format
  if (parse(data.src).kind == 'pm6')
    return {_presets: await readPresets(data.src)}

  const rate = engine?.ctx?.sampleRate ?? 44100

  // A sample too long to hold is a window over its page cache, which a worker
  // keeps filled (see samplePages).  Its document comes with it either way now:
  // what a region does is READ, so a long file is chopped and shaped exactly as
  // a short one is (see engine/SampleSource.js).
  if (HOLD_SECONDS < await clipSeconds(data.src))
    return {_window: await openPaged(data.src, feed,
      {onProgress: p => engine?.onCaching?.(cid, p), serve: !engine?.offline})}

  // One form, whatever the length: a WINDOW.  Short enough to keep, it is
  // filled here and is all here; too long, it is a window over the pages a
  // worker fills.  Every reader is then the same reader -- `SampleWindow` was
  // already both of those things, and what the five minute line really split
  // was who had to know (see docs/Sample_Clips.md).
  //
  // The FILE, as it is.  Nothing is rendered here any more: a gain, a fade, a
  // reverse, a stretch are what the document says about a region and they are
  // applied where the sample is read (see engine/SampleSource.js).  Which is
  // also why two components on one file now share one decode however
  // differently they play it -- what they want is the same file.
  const {channels} = await samples(data.src, rate)

  // ...and the regions that ask for a vocoder, rendered here where the FFT can
  // afford to run.  Keyed, so a player reads the right one per region and a
  // value that does not resynthesise anything never costs a render (see
  // engine/freeze.js).
  return {_window: SampleWindow.of(channels),
    _frozen: freezeDoc(sampOf(data, {secs: channels[0].length / rate, rate}),
      channels, rate)}
}


// A frame document as what an oscillator plays: its descriptions rendered and
// band limited.  Also what an edit session auditions a whole document with
// (see components/WaveDocEditor.audition).
export function docLevels(data) {
  const table = new WaveTable(docSamples(data), RAW_SIZE)
  return {_levels: table.levels, _size: table.size}
}


// ...shared where it can be (see `decoded`).  The arrays cross to the worker by
// postMessage, which COPIES them, so handing the same pyramid to two components
// is a reference here and two tables there -- exactly what the sample cache a
// layer down already does (see mediaAudio).
const decodeOnce = (data, engine, cid, want, feed) => {
  if (!cacheable(data)) return decode(data, engine, cid, feed)

  const hit = decoded.get(want)
  if (hit) return hit

  // Dropped on failure, so a file that was missing when it was first asked for
  // is tried again rather than remembered as broken
  const job = decode(data, engine, cid)
    .catch(e => {decoded.delete(want); throw e})

  decoded.set(want, job)
  return job
}


// A component's banks, each decoded -- and cached -- as a holder of its own
// would be, so an edit to one bank decodes that one, and each long sample is
// kept filled by a feed of its own (see samplePages.closeSample).  A bank whose file is missing
// plays the default and is blamed by itself, at its own place in the bag (see
// projectErrors, components/ErrorPanel.vue).
const decodeBanks = (data, engine, key, cid, port) =>
  Promise.all(data.banks.map(async (bank, i) => {
    const want = wanted(bank)
    if (!want) return null

    try {
      return await decodeOnce(bank, engine, cid, want, `${cid}#${i}`)

    } catch (e) {
      if (typeof bank.src == 'string' && bank.src)
        mediaFailed(bank.src, {key: `${key}[${i}]`, cid, port, data: bank,
          path: ['data', 'banks', i]})

      console.log(`Media ${want} unavailable: ${e.message}`)
      return null
    }
  }))


// Hand a component its media, or clear it back to the default.  `held` is set
// either way, so an unavailable file falls back instead of refetching on every
// command; nothing here is persisted, so a reload retries.
//
// `ats` is where it goes: [null] for the component's own bag, or for one nested
// in its data a function answering where every bag that wants this is NOW --
// asked after the decode, which an edit may have moved them under (see
// nestBag).
async function load(data, key, want, engine, cid, port, held, ats = [null]) {
  const values = {...CLEAR}

  // Whatever this holder was blamed for, it is being resolved again -- and it
  // may be asking for a different file this time (see projectErrors)
  clearHolder(key)

  // A sample carrying the destructive edit list an older Skwerl kept is loaded
  // WITHOUT it: those were ops on a buffer that is not rendered any more, and
  // nothing here could replay them onto a file it no longer writes to (see
  // engine/sampleDoc.sampOf).  The values carry over exactly; the edits are the
  // loss, so it is said out loud rather than left to be noticed (Joseph,
  // 2026-09-22).
  const lost = droppedEdits(data)

  if (lost) noticed(key, {cid, text: `${baseName(parse(data.src)?.path ?? '')}` +
    `: ${lost} sample ${lost == 1 ? 'edit' : 'edits'} could not be loaded` +
    ' -- trim, erase and reverse are regions now'})

  if (want)
    try {
      Object.assign(values, Array.isArray(data.banks)
        ? {_banks: await decodeBanks(data, engine, key, cid, port)}
        : await decodeOnce(data, engine, cid, want))

    } catch (e) {
      // The fall back below is the whole of what the user saw until now: the
      // component goes quiet, this line goes to a console nobody has open.
      // `data.src` and not `want`, which carries the edits as a cache key.
      if (typeof data.src == 'string' && data.src)
        mediaFailed(data.src, {key, cid, port, data})

      console.log(`Media ${want} unavailable: ${e.message}`)
    }

  const nested = typeof ats == 'function'
  if (nested) ats = ats()

  // What went over, for the side that needs the audio rather than a note of
  // which sample it was.  Views into the window's own memory: nothing is copied
  // and a paged window answers nothing, having none of it here (see chansOf).
  const chans = chansOf(values._window ??
    values._banks?.[data.bank | 0]?._window)

  if (chans) {
    sent.set(key, chans)
    if (nested) drawn.set(key, peaks(chans, drawCols(chans[0]?.length ?? 0)))

  } else {
    sent.delete(key)
    drawn.delete(key)
  }

  held.set(key, want)

  // ...to EVERY bag that asked for it.  One fetch and one decode however many
  // clips name the same file, and each of them written where it lives.
  for (const at of ats)
    engine?.previewEdit(cid, Object.entries(values)
      .map(([k, v]) => ['set', [...(at ?? ['data']), k], v]),
    nested ? undefined : port)
}


// What a component's own data says about a bag, once the audio for it has
// turned up: a class with something DERIVED from the file it names -- how long
// a sample clip's content is, which is how long its file is at the tempo -- says
// so here and gets the ops to put it right (see audio/Lanes.settleBags).
//
// A repair and not an edit: the fetch is not something the user did, so the
// caller applies these transiently and they leave no undo entry (see
// App.settleMedia).
//
// Only bags with a PATH: a component's own media is the component's business
// and it has `update` for it.  The frame count comes from what was sent, which
// is the only account of it this side has (see `sent`).
export function settleMedia(graph, ctx, path = '') {
  const out = []

  for (const [id, comp] of Object.entries(graph?.components ?? {})) {
    const cid   = path ? `${path}/${id}` : id
    const Klass = ComponentRegistry[comp.type]
    const bags  = Klass?.settleBags && Klass.mediaBags?.(comp)

    if (bags?.length) {
      const patch = Klass.settleBags(comp, bags.map(b =>
        ({...b, frames: sent.get(bagKey(cid, b.data))?.[0]?.length ?? 0})), ctx)

      if (patch?.length) out.push({id: cid, patch})
    }

    out.push(...settleMedia(comp.data?.graph, ctx, cid))
  }

  return out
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
