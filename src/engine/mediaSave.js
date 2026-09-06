import registry, {KINDS, WT_EXT, format, parse, baseName}
  from './MediaRegistry.js'
import MIDIFile from '../algo/MIDIFile.js'
import {encodeStream} from './encode.js'
import {mediaSink}    from './sink.js'
import {bankOf, laneCount} from './seqData.js'
import {eqSnapshot} from './eqFile.js'
import {docFile, docOf, docPoints} from './frameDoc.js'
import {wavFromDoc} from './wtWave.js'

// The other direction from mediaDrop.js: a component's data put into the user's
// library, so a shape or a pattern worked out in one project can be reached
// from any of them.

// Component type -> what it saves as
export const SAVABLE = {
  // `bars` is how long the shape is, and only the kind of curve that has a
  // length of its own writes one -- an Automation lane (see audio/Automation.js).
  // A Curve component's shape is one cycle of whatever its time base says, so
  // the length is the patch's business and not the file's.
  // The DOCUMENT where the shape is one, so a curve authored as an expression
  // reaches the library as that expression and not as a fit of it -- plus the
  // derived polyline, for a reader that only understands curves.  The same pair
  // for the same reason a wavetable file carries it (see frameDoc.docFile), and
  // derived on the way out so the two cannot disagree in the file either.
  //
  // An Automation LANE has no document: its polyline is the user's own input
  // rather than a render of anything, so that is what it writes.
  Curve: {
    kind: 'curve',
    ext:  '.skwerl-curve',
    data: comp => {
      const d     = comp.data ?? {}
      const shape = d.frames?.length
        ? {frames: docOf(d).frames, points: docPoints(d)}
        : {points: d.points ?? []}

      return JSON.stringify(
        {...shape, ...(0 < d.bars ? {bars: d.bars} : {})}, null, 2) + '\n'
    },
  },

  // A frame document, which is not a component type at all: the view that holds
  // one reports this as its kind, because the same document is a distortion's
  // curves and a Skwerl wavetable and belongs to neither (see
  // engine/frameDoc.js and ui/XferView.vue).
  //
  // The DESCRIPTIONS go out, not samples -- that is the whole difference from a
  // .wav wavetable, which can only hold samples and so could never carry the 3 in
  // tanh(3*x) back.
  WaveDoc: {
    kind: 'wavetable',
    ext:  WT_EXT,
    // Bytes, not a string: everything under the `wavetable` kind is bytes, and
    // `registry.text` decodes a Blob on the way back (see MediaRegistry.KINDS)
    data: comp =>
      new Blob([JSON.stringify(docFile(comp.data), null, 2) + '\n']),
  },

  // ...and the export, which is the same document with everything that made it
  // editable thrown away.  A separate entry rather than an option, because a
  // SAVABLE is what an extension and a kind are chosen by.
  WaveDocWav: {
    kind: 'wavetable',
    ext:  '.wav',
    data: comp => new Blob([wavFromDoc(comp.data)]),
  },

  PianoRoll: {
    kind: 'midi',
    ext:  '.mid',
    // Every bank, as the component's own Save does; channel 0 is "no channel"
    data: comp => new Blob([MIDIFile.write(comp.data?.patterns ?? [],
      comp.data?.channel ? comp.data.channel - 1 : 0)]),
  },

  // Steps keep their own format rather than going out as MIDI: the step grid is
  // half of what a beat is, and a file of notes cannot carry it.
  //
  // A file is a list of SEQUENCES, which is what a lane holds one of: the bank
  // on show goes out a lane at a time, and a lane saved on its own goes out as
  // a beat with one lane in it (see ui/BeatSeq.vue, mediaComp).  The other
  // banks stay behind -- what is saved is what is on show.
  BeatSeq: {
    kind: 'seq',
    ext:  '.skwerl-seq',
    data: comp => JSON.stringify({seq: 1, div: comp.data?.div,
      patterns: bankOf(comp.data).seqs.slice(0, laneCount(comp.data))},
    null, 2) + '\n',
  },

  // The one kind whose settings are PORT VALUES rather than `config.data`, so
  // what is handed over is the component itself and not one element's bag (see
  // eqFile.js).  Which is also why the EQ uses none of the media mixins: a load
  // is `set-value` per port, not a patch into a data subtree.
  EQ: {
    kind: 'eq',
    ext:  '.skwerl-eq',
    data: comp => JSON.stringify(eqSnapshot(comp), null, 2) + '\n',
  },

  // A four-band EQ writes and reads the same file: a setting is a LIST of bands,
  // and how many of them a component has is the component's own business (see
  // eqFile.js).  So one saved off an EQ4 lands on an EQ, and one saved off an EQ
  // lands its first four here.
  get EQ4() {return SAVABLE.EQ},


  // One bank, one lane, a voice where a step would be -- which is what makes a
  // spread and a beat interchangeable.  The mode rides along so another spread
  // gets the formula back rather than a frozen copy of its bars.
  //
  // A fixed mode stores no values, so what is written is the formula alone
  // unless the face fills them in first (see ui/VoiceSpread.js, mediaComp) --
  // which is exact for another spread, and an empty pattern for anything else.
  VoiceSpread: {
    kind: 'seq',
    ext:  '.skwerl-seq',
    data: comp => JSON.stringify({seq: 1, mode: comp.data?.mode,
      bipolar: comp.data?.bipolar,
      patterns: [{steps: (comp.data?.values ?? []).length,
        vels: comp.data?.values ?? []}]}, null, 2) + '\n',
  },
}


// The other direction from mediaImport: a library item written out to disk,
// verbatim -- whatever bytes the library holds are the bytes that land.
export async function exportMedia(uri) {
  const data = await registry.raw(uri)
  const url  = URL.createObjectURL(
    data instanceof Blob ? data : new Blob([data]))
  const a    = document.createElement('a')

  a.href     = url
  a.download = baseName(parse(uri).path)
  a.click()
  URL.revokeObjectURL(url)
}


// Save `comp` under `name`, returning its uri -- or null if an overwrite was
// declined (see MediaRegistry.put)
export async function saveMedia(comp, name) {
  const spec = SAVABLE[comp?.type]
  if (!spec) throw new Error(`Nothing to save from ${comp?.type}`)

  const path = name.endsWith(spec.ext) ? name : name + spec.ext
  if (!await registry.put(spec.kind, path, spec.data(comp))) return null

  return format('user', spec.kind, path)
}


// A wav written into the library as it is read, for audio too long to hold as
// a Blob: a twelve hour take is sixteen gigabytes, and the whole point of the
// paged path is that no part of it is ever assembled (see engine/sink.js).
//
// `blocks` is an async iterator of {chans, from, len}, the same shape an export
// takes (see encodeStream, waveStream.streamStore).
export async function saveStream(kind, path, blocks, {rate, channels, frames}) {
  const meta = {mime: 'audio/wav', rate, channels, sec: frames / rate}

  await encodeStream('wav', blocks, rate, channels,
    mediaSink(kind, path, meta), {frames})

  return format('user', kind, path)
}


// A project is not a component, but it saves the same way
export async function saveProject(name, json) {
  const path = name.endsWith(KINDS.project.exts[0])
    ? name : name + KINDS.project.exts[0]
  if (!await registry.put('project', path, json)) return null

  return format('user', 'project', path)
}
