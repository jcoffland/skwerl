// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {shallowReactive} from 'vue'
import registry, {parse, format, isWaveDoc, isSampleDoc} from './MediaRegistry.js'
import {unpackProject, unpackLibrary} from './projectFile.js'
import {context} from './mediaAudio.js'
import readAudio from '../algo/audioFile.js'
import {demux}   from './demux.js'
import WaveTable from '../algo/WaveTable.js'
import MIDIFile  from '../algo/MIDIFile.js'
import {eqCurve} from './eqCurve.js'
import {docPreview, docKinds, frameCount} from './frameDoc.js'
import {SeqKind}   from './kinds/SeqKind.js'
import {readPresets} from './pm6File.js'
import {nesBanks}    from './nesFile.js'
import {readWavetable} from './wavetableFile.js'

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
const VERSION = 9

// uri -> {got: Promise<preview>, now: the preview once it is here, failed}.
// Reactive, for a painter asking synchronously (see previewNow): an entry is
// REPLACED as it lands, which is what brings back every view holding that uri.
// Shallow on purpose -- the peaks are a typed array and a deep proxy over one
// would be read a pixel at a time.
const memo = shallowReactive(new Map())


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


const wave = (channels, rate, sec, enc = '') =>
  ({type: 'wave', peaks: peaks(channels), channels: channels.length, rate, sec,
    enc})


// What a codec string names, as the preview says it
const CODECS = {opus: 'Opus', vorbis: 'Vorbis', mp3: 'MP3', flac: 'FLAC',
  'mp4a.40.2': 'AAC-LC', 'mp4a.40.5': 'HE-AAC', 'mp4a.40.29': 'HE-AAC v2'}


// How the bytes are encoded: off the header of a wav or a flac `readAudio` has
// already read, else the codec the container names.  '' where none says.
async function encodingOf(bytes, file) {
  if (file?.format)
    return `${file.bits}-bit ${file.format == 3 ? 'float' : 'PCM'}`
  if (file) return `${file.bits}-bit FLAC`

  try {
    const codec = (await demux(new Blob([bytes]))).config?.codec ?? ''
    return CODECS[codec] ?? codec

  } catch (e) {return ''}
}


// A wav or a flac decodes without the audio stack; anything else is a
// compressed clip and is the browser's.  By what the bytes ARE and not by the
// kind: a sample is any container the app can read, so deciding on the kind
// drew nothing at all for an imported mp3 (see algo/audioFile.js).
async function audioPreview(uri) {
  const {chans, rate, enc} = await decoded(uri)

  return wave(chans, rate, chans[0].length / rate, enc)
}


async function decoded(uri) {
  const bytes = await registry.bytes(uri)
  const file  = readAudio(bytes)
  // Before the decode, which detaches `bytes`
  const enc   = await encodingOf(bytes, file)

  if (file) return {chans: file.channels, rate: file.rate, enc}

  const buf   = await context().decodeAudioData(bytes)
  const chans = []
  for (let ch = 0; ch < buf.numberOfChannels; ch++)
    chans.push(buf.getChannelData(ch))

  return {chans, rate: buf.sampleRate, enc}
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
  const [{readSamps}, {extentOf, isSamp}, {default: SampleSource},
    {default: SampleWindow}] = await Promise.all([import('./sampleFile.js'),
    import('./sampleDoc.js'), import('./SampleSource.js'),
    import('../algo/SampleWindow.js')])

  // A set's first item, and how many it holds: a document, or the audio it
  // names as it is
  const all   = await readSamps(uri)
  const doc   = all[0]
  const items = 1 < all.length ? {items: all.length} : {}
  if (!isSamp(doc)) return {...await audioPreview(doc.src), ...items}

  const {chans, rate} = await decoded(doc.src)
  const e   = extentOf(doc)
  const len = Math.max(1, Math.round((e.to - e.from) * rate))
  const src = new SampleSource({...doc, play: {from: e.from, bars: 1}},
    new SampleWindow(SampleWindow.of(chans)), rate)
  const out = Array.from({length: _CHS_}, () => new Float32Array(len))

  src.read(out, len)

  return {...wave(out.slice(0, chans.length), rate, len / rate), ...items}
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

  return itemPreview((await readWavetable(uri))[0])
}


// One item of a `.skwerl-wt` -- the first, unless a bank names another -- and
// how many there are, where it is a set
async function wtPreview(uri, item = 0) {
  const all = await readWavetable(uri)
  return {...itemPreview(all[item] ?? all[0]),
    ...(1 < all.length ? {items: all.length} : {})}
}


// A table is its samples, waterfalled; a frame document its shapes, the same
// picture because it is the same kind of thing (see frameDoc.docPreview).
// Rendered here rather than in the view so the gallery draws a file nobody has
// loaded, and caches having rendered it once.
//
// What a document says in words is what a table cannot: how the frames were
// AUTHORED, which is the whole reason that format exists beside the .wav one.
export function itemPreview(it) {
  if (!it.frames)
    return {type: 'table', ...WaveTable.preview(it.data, it.size, ROWS, TCOL)}

  return {type: 'wt', ...docPreview(it.frames, ROWS, TCOL),
    frames: frameCount(it), kinds: docKinds(it).join(', ')}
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


// No title: a project is named after its file, and the preview's own footer
// already says that.  The autosaved session puts the whole project under
// `project` rather than the name a saved one keeps there.
//
// Read through the container: one carrying a recording is a zip, and reading
// that as text is a parse error where a fact sheet should be.
async function projectPreview(uri) {
  const raw = (await unpackProject(await registry.raw(uri))).project
  const d   = typeof raw.project == 'object' ? raw.project : raw

  return info(null, [
    ['Author', d.author || '—'],
    ['Tempo', `${d.bpm ?? 120} BPM`],
  ])
}


// A sequence file's patterns: how many, how many hits in all, and the loop the
// first one plays.  The picture is the first pattern as a clip, drawn by the
// kind's painter (see components/MediaPreview.drawAsClip).
async function seqPreview(uri) {
  const all = SeqKind.patternsOf(await registry.json(uri))

  return {type: 'seq', count: all.length, bars: all[0]?.play.bars ?? 0,
    hits: all.reduce((n, p) => n + p.notes.length, 0)}
}


// A Voice Spread's: its mode, and how many voices it has values for
async function spreadPreview(uri) {
  const d = await registry.json(uri)
  return info('Spread', [['Mode', d?.mode ?? 'free'],
    ['Voices', (d?.values ?? []).length]])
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


// A PM-6 preset is its algorithm, drawn; a bank of several, its first preset's
// -- or the one a bank names
async function pm6Preview(uri, item = 0) {
  const presets = await readPresets(uri)
  return {type: 'pm6', algorithm: presets[item]?.algorithm ?? 1,
    presets: presets.length}
}


async function libraryPreview(uri) {
  const {lib} = await unpackLibrary(await registry.raw(uri))
  const comps = Object.values(lib.components || {})
  const cats  = [...new Set(comps.map(c => c.cat ?? 'other'))].sort()

  return info(lib.library ?? 'Library', [
    ['Version', lib.version ?? '—'],
    ['Components', comps.length],
    ['Categories', cats.join(', ') || '—'],
  ])
}


async function make(uri, kind, path, item = 0) {
  switch (kind) {
  case 'wavetable':
    return isWaveDoc(path) ? wtPreview(uri, item) : tablePreview(uri)
  case 'sample':    return isSampleDoc(path) ? sampPreview(uri) : audioPreview(uri)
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
  case 'spread':    return spreadPreview(uri)
  case 'eq':        return eqPreview(uri)
  case 'midi':      return midiPreview(uri)
  case 'project':   return projectPreview(uri)
  case 'library':   return libraryPreview(uri)
  case 'pm6':       return pm6Preview(uri, item)
  // Every preset it holds: the preview draws one and plays a note of it
  case 'nes':       return {type: 'nes', presets: await nesBanks(uri)}
  }

  return null
}


// Cached twice over: in memory for this session, and, for a user item, in the
// store so it survives a reload.  A failure is not cached -- the media server
// coming back should be enough to fix it.
//
// `item` is which of a set's a bank names (see engine/wavetableFile.js); the
// store keeps the file's own preview only.
export default function preview(uri, item = 0) {
  const key = item ? `${uri}@${item}` : uri
  const hit = memo.get(key)
  if (hit && !hit.failed) return hit.got

  const got = build(uri, item)
  const was = () => memo.get(key)?.got == got
  memo.set(key, {got, now: null})
  got.then(now => was() && memo.set(key, {got, now: now ?? null}),
    () => was() && memo.set(key, {got, now: null, failed: true}))

  return got
}


// ...as it stands, for a painter: null until it is here, the fetch started
// on the first ask.  A failure stays null until something asks for it again
// through `preview`, so a missing file is not fetched on every repaint.
export function previewNow(uri) {
  if (!uri) return null
  const hit = memo.get(uri)
  if (hit) return hit.now

  preview(uri).catch(e => console.log(`Cannot show ${uri}: ${e.message}`))
  return null
}


async function build(uri, item) {
  const {kind, path} = parse(uri)
  if (item) return make(uri, kind, path, item)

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


export function forget(uri) {
  for (const key of memo.keys())
    if (key == uri || key.startsWith(`${uri}@`)) memo.delete(key)
}


// A written item is no longer what its preview says it is.  The store drops its
// own copy on write (see LibraryStore.put), but this session's memo would go on
// serving the old one for the life of the page -- which is what left an
// overwritten curve showing its previous shape in the browser.
registry.onChange((source, kind, path) =>
  kind ? forget(format(source, kind, path)) : memo.clear())
