import registry, {parse, format, isWaveDoc, isSampDoc} from './MediaRegistry.js'
import {unpackProject} from './projectFile.js'
import {context} from './mediaAudio.js'
import WaveFile  from '../algo/WaveFile.js'
import readAudio from '../algo/audioFile.js'
import WaveTable from '../algo/WaveTable.js'
import MIDIFile  from '../algo/MIDIFile.js'
import {eqCurve} from './eqCurve.js'
import {docPreview, docKinds, frameCount} from './frameDoc.js'

// What the library shows for an item before anything is done with it.  Each
// kind reduces to something small and structured-cloneable, so a preview can be
// cached rather than decoded again: a 2MB table or a ten-minute clip is far too
// expensive to re-read every time the selection moves.
//
// Disk wavetables are the exception -- the server generates those (see
// server/MediaServer.js) and this only asks for them.

const COLS = 512   // peak-envelope resolution
const ECOL = 160   // ...and points across an EQ curve
const ROWS = 64    // wavetable preview frames
const TCOL = 128   // ...and samples per frame

// A stored preview is keyed by the item's mtime, which says nothing about the
// shape this file reduced it to -- so a preview built by older code would be
// served for the life of the item, however the format has moved on since.  Bump
// this whenever a preview's contents change and stale ones are rebuilt.
const VERSION = 5

const memo = new Map()   // uri -> Promise<preview>


// Peak envelope of mono-summed audio, as interleaved min/max pairs
export function peaks(channels, cols = COLS) {
  const nch  = channels.length
  const len  = channels[0]?.length ?? 0
  const out  = new Float32Array(cols * 2)
  const step = len / cols

  for (let i = 0; i < cols; i++) {
    const a = Math.floor(i * step)
    const b = Math.max(a + 1, Math.min(len, Math.floor((i + 1) * step)))
    let lo = 0, hi = 0

    for (let j = a; j < b; j++) {
      let v = 0
      for (let ch = 0; ch < nch; ch++) v += channels[ch][j]
      v /= nch
      if (v < lo) lo = v
      if (hi < v) hi = v
    }

    out[i * 2]     = lo
    out[i * 2 + 1] = hi
  }

  return out
}


const wave = (channels, rate, sec) =>
  ({type: 'wave', peaks: peaks(channels), channels: channels.length, rate, sec})


// A wav or a flac decodes without the audio stack; anything else is a
// compressed clip and is the browser's.  By what the bytes ARE and not by the
// kind: a sample is any container the app can read, so deciding on the kind
// drew nothing at all for an imported mp3 (see algo/audioFile.js).
async function audioPreview(uri) {
  const {chans, rate} = await decoded(uri)

  return wave(chans, rate, chans[0].length / rate)
}


async function decoded(uri) {
  const bytes = await registry.bytes(uri)
  const file  = readAudio(bytes)

  if (file) return {chans: file.channels, rate: file.rate}

  const buf   = await context().decodeAudioData(bytes)
  const chans = []
  for (let ch = 0; ch < buf.numberOfChannels; ch++)
    chans.push(buf.getChannelData(ch))

  return {chans, rate: buf.sampleRate}
}


// A sample DOCUMENT, drawn as what it plays: the file it names, read through
// its regions -- their gains, their fades, the silence between them -- over the
// whole of what it covers.  Its EXTENT and not its loop: how long the loop is
// is bars, and a library preview has no tempo to make seconds of them with.
//
// It was handed to the audio preview, which tried to decode a page of JSON and
// drew nothing (Joseph, 2026-09-23).
//
// The reader is loaded here and not at the top: it is the DSP's, and this
// module is imported where none of that is -- a Node test, a project pack.
async function sampPreview(uri) {
  const [{parseSamp, extentOf}, {default: SampleSource},
    {default: SampleWindow}] = await Promise.all([import('./sampDoc.js'),
    import('./SampleSource.js'), import('../algo/SampleWindow.js')])

  const doc = parseSamp(await registry.json(uri))
  const {chans, rate} = await decoded(doc.src)
  const e   = extentOf(doc)
  const len = Math.max(1, Math.round((e.to - e.from) * rate))
  const src = new SampleSource({...doc, play: {from: e.from, bars: 1}},
    new SampleWindow(SampleWindow.of(chans)), rate)
  const out = Array.from({length: _CHS_}, () => new Float32Array(len))

  src.read(out, len)

  return wave(out.slice(0, chans.length), rate, len / rate)
}


async function tablePreview(uri) {
  // The SOURCE's own preview, never one of ours.  A cached one carries `_v`,
  // and `build` has already looked at it and rejected it as the wrong version
  // -- wrapping it here would serve it for the life of the item anyway.
  //
  // The SHAPE says which, rather than the source name: a store that both
  // generates previews and caches them -- which the cloud will -- answers both
  // callers correctly without either one naming it.
  const hit = await registry.preview(uri)
  if (hit && !hit._v) return {type: 'table', ...hit}

  const wav  = WaveFile.parse(await registry.bytes(uri))
  const size = WaveTable.frameSize(wav.channels[0].length, wav.chunks)

  return {type: 'table',
    ...WaveTable.preview(wav.channels[0], size, ROWS, TCOL)}
}


// A frame document is its shapes, waterfalled -- the same picture as a .wav
// wavetable, because it is the same kind of thing (see frameDoc.docPreview).
// Rendered here rather than in the view so the gallery draws a file nobody has
// loaded, and caches having rendered it once.
//
// What it says in words is what a table cannot: how the frames were AUTHORED,
// which is the whole reason this format exists beside the .wav one.
async function wtPreview(uri) {
  const d = await registry.json(uri)

  return {type: 'wt', ...docPreview(d.frames, ROWS, TCOL),
    frames: frameCount(d), kinds: docKinds(d).join(', ')}
}


async function midiPreview(uri) {
  const {tracks} = MIDIFile.parse(await registry.bytes(uri))
  const notes    = tracks.flatMap(t => t.notes)
  let beats = 0, lo = 127, hi = 0

  for (const n of notes) {
    beats = Math.max(beats, n.t + n.dur)
    lo    = Math.min(lo, n.note)
    hi    = Math.max(hi, n.note)
  }

  return {type: 'midi', tracks: tracks.length, notes, beats,
    lo: Math.min(lo, hi), hi: Math.max(lo, hi)}
}


// Kinds with nothing to draw still say what they are
const info = (title, rows) => ({type: 'info', title, rows})


// A saved project names itself in `project`; the autosaved session puts the
// whole project there instead, under its own `name`.
//
// Read through the container: one carrying a recording is a zip, and reading
// that as text is a parse error where a fact sheet should be.
async function projectPreview(uri) {
  const raw  = (await unpackProject(await registry.raw(uri))).project
  const d    = typeof raw.project == 'object' ? raw.project : raw
  const name = typeof d.project == 'string' ? d.project : raw.name

  return info(name || 'Project', [
    ['Author', d.author || '—'],
    ['Tempo', `${d.bpm ?? 120} BPM`],
    ['Components', Object.keys(d.components || {}).length],
    ['Connections', (d.connections || []).length],
  ])
}


// A pattern per row, a cell per step, velocity as the cell's weight -- the
// shape a sequence has.  Trimmed to what a small pane can show: past this many
// rows the patterns stop being legible anyway, and the count says what was left
// out.
const SEQ_ROWS = 8

async function seqPreview(uri) {
  const d    = await registry.json(uri)
  const all  = d.patterns ?? []
  // Magnitude: a Voice Spread's lane runs -1..1, and a cell has no sign to show
  const rows = all.slice(0, SEQ_ROWS).map(p => {
    const steps = Math.max(1, Math.round(+p.steps || 1))
    const vels  = new Array(steps)

    for (let i = 0; i < steps; i++) vels[i] = Math.min(1, Math.abs(+p.vels?.[i] || 0))

    return vels
  })

  // The step size is each pattern's, and a file from before that has one for
  // them all.  Named where they agree, so a mixed file says nothing wrong.
  const divs = new Set(all.map(p => p.div ?? d.div))

  return {type: 'seq', rows, count: all.length,
    steps: Math.max(1, ...rows.map(r => r.length)),
    hits: all.reduce((n, p) =>
      n + (p.vels ?? []).filter(v => v).length, 0),
    div: divs.size == 1 ? [...divs][0] : undefined}
}


// An EQ setting is its curve, sampled here rather than in the view so a preview
// is drawn without doing any of the filter maths -- and cached having done it
// once.  The sampling itself is the format's (see eqFile.eqCurve).
async function eqPreview(uri) {
  const d = await registry.json(uri)

  return {type: 'eq', ...eqCurve(d, ECOL),
    trim: +d.trim || 0, mix: d.mix == undefined ? 1 : +d.mix,
    shift: +d.shift || 0}
}


async function libraryPreview(uri) {
  const lib   = await registry.json(uri)
  const comps = Object.values(lib.components || {})
  const cats  = [...new Set(comps.map(c => c.cat ?? 'other'))].sort()

  return info(lib.library ?? 'Library', [
    ['Version', lib.version ?? '—'],
    ['Components', comps.length],
    ['Categories', cats.join(', ') || '—'],
  ])
}


async function make(uri, kind, path) {
  switch (kind) {
  case 'wavetable': return isWaveDoc(path) ? wtPreview(uri) : tablePreview(uri)
  case 'sample':    return isSampDoc(path) ? sampPreview(uri) : audioPreview(uri)
  case 'recording': return audioPreview(uri)
  case 'curve':     {
    const d = await registry.json(uri)
    return {type: 'curve', points: d?.points ?? [], bars: d?.bars}
  }
  // A whole stack: where each lane's clips sit, and its color (see
  // mediaSave.SAVABLE.Lanes)
  case 'lanes':     {
    const d = await registry.json(uri)
    return {type: 'lanes', lanes: (d?.lanes ?? []).map(l => ({color: l?.color,
      clips: (l?.clips ?? []).map(c => ({at: +c.at || 0, len: +c.len || 0}))}))}
  }
  case 'seq':       return seqPreview(uri)
  case 'eq':        return eqPreview(uri)
  case 'midi':      return midiPreview(uri)
  case 'project':   return projectPreview(uri)
  case 'library':   return libraryPreview(uri)
  }

  return null
}


// Cached twice over: in memory for this session, and, for a user item, in the
// store so it survives a reload.  A failure is not cached -- the media server
// coming back should be enough to fix it.
export default function preview(uri) {
  let hit = memo.get(uri)
  if (hit) return hit

  memo.set(uri, hit = build(uri).catch(e => {memo.delete(uri); throw e}))

  return hit
}


async function build(uri) {
  const {kind, path} = parse(uri)

  // What the store has ready, if it is one of these: a cached preview carries
  // the version it was built at, and anything else the source hands back --
  // the media server's own wavetable grid -- is for `make` to ask for itself.
  const stored = await registry.preview(uri)
  if (stored?._v == VERSION) return stored

  const made = await make(uri, kind, path)

  if (made) {
    made._v = VERSION
    registry.putPreview(uri, made)?.catch(e =>
      console.log(`Could not cache ${uri} preview: ${e.message}`))
  }

  return made
}


export function forget(uri) {memo.delete(uri)}


// A written item is no longer what its preview says it is.  The store drops its
// own copy on write (see UserMedia.put), but this session's memo would go on
// serving the old one for the life of the page -- which is what left an
// overwritten curve showing its previous shape in the browser.
registry.onChange((source, kind, path) =>
  kind ? forget(format(source, kind, path)) : memo.clear())
