import registry, {KINDS, WT_EXT, AUTO_EXT, SAMP_EXT, format, parse, baseName,
  stemName} from './MediaRegistry.js'
import MIDIFile from '../algo/MIDIFile.js'
import {encodeStream}  from './encode.js'
import {transcode}     from './mediaTranscode.js'
import {mediaSink, blobSink, fileSink} from './sink.js'
import {bankOf, laneCount} from './seqData.js'
import {eqSnapshot} from './eqFile.js'
import {docFile, docOf, docPoints} from './frameDoc.js'
import {wavFromDoc} from './wtWave.js'
import {withExt}    from './mediaFormats.js'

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

  // A sample DOCUMENT: the file it names and the regions it plays of it, as the
  // page of JSON it is.  No audio in it -- rendering one is a Bounce (see
  // LanesEditor.bounceClip).  One entry, so the sample editor's Save and a clip
  // saved off the Lanes menu write the same file: the menu was sending every
  // clip out as a curve.
  //
  // Handed the FILE already, trimmed by `sampDoc.sampFile`, rather than making
  // it here: that module is the DSP's, and this one is imported where nothing
  // else of it is -- a project pack, a Node test (see ui/clipPaint.saveData).
  SampleDoc: {
    kind: 'sample',
    ext:  SAMP_EXT,
    data: comp => JSON.stringify(comp.data, null, 2) + '\n',
  },

  // The whole stack: every lane, its clips and its name.  A clip on its own is
  // a `.skwerl-curve` and always was -- this is the ARRANGEMENT of them, which
  // no single curve can carry (Joseph, 2026-09-19).
  //
  // Lane for lane as it stands, holes included: a file that closed up its empty
  // lanes would load back with its wiring one lane out.
  Automation: {
    kind: 'curve',
    ext:  AUTO_EXT,
    data: comp => JSON.stringify({auto: 1,
      labels: comp.data?.labels ?? [],
      lanes:  (comp.data?.clips ?? []).map(l => l ?? [])}, null, 2) + '\n',
    // No `points` anywhere in it: a reader that finds none knows this is not a
    // curve, and the preview asks the same question (see MediaPreview)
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


// A file onto the disk, held rather than streamed.  The one way out that works
// in every browser, and what the workspace export falls back to where
// showSaveFilePicker does not exist (see components/WorkspaceDialog.vue).
export function download(name, data) {
  const url = URL.createObjectURL(
    data instanceof Blob ? data : new Blob([data]))
  const a   = document.createElement('a')

  a.href     = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}


// Where an encoded export goes.  Straight into the file the user picked where
// the browser can do that, which is what keeps an export unbounded -- nothing
// is ever assembled (see encode.encodeStream).  Elsewhere the compressed bytes
// are held and downloaded at the end, which is the only option Firefox and
// Safari give and is why the sink says which it is.
// `pick` is false for all but the first of a batch: the picker needs transient
// activation and there is only one click, so eight files exported would put up
// one dialog and then throw seven times.
async function diskSink(name, fmt, pick) {
  const type = fmt.mime || 'application/octet-stream'

  if (!pick || !window.showSaveFilePicker) return blobSink(type)

  // Before the encode, not after: the picker needs the click's user gesture,
  // and an encode long enough to matter would have spent it.
  const handle = await window.showSaveFilePicker({suggestedName: name,
    types: [{description: fmt.label, accept: {[type]: [fmt.ext]}}]})

  return fileSink(handle)
}


// The other direction from mediaImport: a library item written out to disk.
//
// Without a format the bytes the library holds are the bytes that land.  With
// one, the audio is decoded and encoded on the way out -- which is where a WAV
// becomes an AAC, and since the wave editor's own file picker went, the only
// place it does (see mediaTranscode.js, docs/File_Access.md).
export async function exportMedia(uri, fmt = null, opts = {}) {
  const path = parse(uri).path

  if (!fmt) return download(baseName(path), await registry.raw(uri))

  const name = stemName(path) + fmt.ext
  const sink = await diskSink(name, fmt, opts.pick)

  await transcode(uri, fmt.id, sink, opts)

  // The streaming sink already wrote the file; the held one has it now
  if (sink.blob) download(name, sink.blob)
}


// ...and the same encode written back into the library instead of out to a
// file.  Beside the original by default, which is what a transcode means: the
// same audio in another form, not somewhere else.  Chunked, so a twelve hour
// take needs nowhere to fit (see sink.mediaSink).
export async function transcodeMedia(uri, dest, fmt, opts = {}) {
  const sink = mediaSink(dest.kind, dest.path,
    {mime: fmt.mime || 'audio/wav'}, dest.source)

  await transcode(uri, fmt.id, sink, opts)

  return format(dest.source ?? 'user', dest.kind, dest.path)
}


// Which SAVABLE writes a type in the form the Type dropdown chose.  A wavetable
// is the only kind with two, and its second is what the Export buttons on the
// Distortion and wavetable panels used to write into the library.
// An Automation writes the whole stack under either name: what it HAS is
// lanes, and a component cannot write a shape it does not hold.  The extension
// still follows the spec (see saveMediaTo), so picking Curve for one writes the
// stack under `.skwerl-auto` rather than a mislabelled file.
const FORMS = {
  WaveDoc:    {wt: 'WaveDoc', wav: 'WaveDocWav'},
  Automation: {curve: 'Automation', auto: 'Automation'},
  Curve:      {curve: 'Curve', auto: 'Curve'},
}

export const savableFor = (type, fmtID) =>
  SAVABLE[FORMS[type]?.[fmtID] ?? type]


// Save `comp` into the destination the browser chose, returning its uri.
//
// `write` and not `put`: the dialog is looking at the folder, so it has already
// asked about anything it would replace (see MediaGallery.commitSave).  The
// path comes back with its extension on it -- the dialog put it there, from the
// same Type the form is picked by.
export async function saveMediaTo(comp, dest) {
  const spec = savableFor(comp?.type, dest.format?.id)
  if (!spec) throw new Error(`Nothing to save from ${comp?.type}`)

  // The SPEC's extension wins over the one the dialog put on.  A kind can hold
  // more than one file -- a curve and a whole Automation both live under
  // `curve` -- and the dialog names them from the kind's FIRST extension, so a
  // stack was being written as `.skwerl-curve` and then failing to load as one
  // (Joseph, 2026-09-19).  Where the dialog offered the choice, `savableFor`
  // resolved the spec from it and the two already agree.
  const path = withExt(dest.path, spec, KINDS[dest.kind]?.exts.map(ext => ({ext})))

  await registry.write(dest.kind, path, spec.data(comp), undefined, dest.source)

  return format(dest.source, dest.kind, path)
}


// Rendered audio into the destination the browser chose, as a WAV: what a
// Bounce writes (see freeze.renderLoop).  Held in memory already, so it goes to
// the encoder as the one block it is.
export async function saveWavTo(dest, chans, rate) {
  const frames = chans[0]?.length ?? 0

  await encodeStream('wav', (async function* () {
    yield {chans, from: 0, len: frames}
  })(), rate, chans.length, mediaSink(dest.kind, dest.path,
    {mime: 'audio/wav', rate, channels: chans.length, sec: frames / rate},
    dest.source), {frames})

  return format(dest.source, dest.kind, dest.path)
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
export async function saveProject(uri, json) {
  const {source, kind, path} = parse(uri)

  await registry.write(kind, path, json, undefined, source)

  return uri
}
