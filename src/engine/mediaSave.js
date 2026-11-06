import registry, {KINDS, WT_EXT, SAMP_EXT, format, parse, baseName,
  stemName, dirOf, joinPath} from './MediaRegistry.js'
import MIDIFile from '../algo/MIDIFile.js'
import {encodeStream}  from './encode.js'
import {transcode}     from './mediaTranscode.js'
import {mediaSink, blobSink, fileSink} from './sink.js'
import {eqSnapshot} from './eqFile.js'
import {docFile, docOf, docPoints} from './frameDoc.js'
import {wavFromDoc}  from './wtWave.js'
import {readWavetable, tableDoc, wavetableFile} from './wavetableFile.js'
import {withExt}    from './mediaFormats.js'
import {PM6_EXT, pm6File} from './pm6File.js'
import Syx from '../algo/SyxFile.js'
import {NES_EXT, nesFile} from '../algo/nesInst.js'
import {ftOfPreset, writeFTI} from '../algo/famitracker.js'
import {base64ToBytes} from '../algo/util.js'
import {nesBanks}      from './nesFile.js'
import {carried}       from './mediaCarry.js'

// The other direction from mediaDrop.js: a component's data put into the user's
// library, so a shape or a pattern worked out in one project can be reached
// from any of them.

// Component type -> what it saves as
export const SAVABLE = {
  // `bars` is how long the shape is, and only the kind of curve that has a
  // length of its own writes one -- a curve clip (see engine/kinds/).
  // A Curve component's shape is one cycle of whatever its time base says, so
  // the length is the patch's business and not the file's.
  // The DOCUMENT where the shape is one, so a curve authored as an expression
  // reaches the library as that expression and not as a fit of it -- plus the
  // derived polyline, for a reader that only understands curves.  The same pair
  // for the same reason a wavetable file carries it (see frameDoc.docFile), and
  // derived on the way out so the two cannot disagree in the file either.
  //
  // A curve CLIP has no document: its polyline is the user's own input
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
  // Handed the FILE already, trimmed by `sampleDoc.sampFile`, rather than making
  // it here: that module is the DSP's, and this one is imported where nothing
  // else of it is -- a project pack, a Node test (see ui/kinds/ClipUI.saveData).
  SampleDoc: {
    kind: 'sample',
    ext:  SAMP_EXT,
    data: comp => JSON.stringify(comp.data, null, 2) + '\n',
  },

  // The whole stack: every lane in ROW order, each as it is kept -- its clips,
  // its name, its color.  A clip on its own is saved from its own menu; this
  // is the ARRANGEMENT of them, which no single clip can carry (Joseph,
  // 2026-09-19).  Slots are not written: a file says what the lanes are, and a
  // load lays them into slots of its own (see LanesEditor.loadWhole).
  Lanes: {
    kind: 'lanes',
    ext:  '.skwerl-lanes',
    data: comp => {
      const d = comp.data ?? {}
      const lanes = (d.order ?? []).map(s => d.lanes?.[s]).filter(Boolean)
      return JSON.stringify({lanes}, null, 2) + '\n'
    },
  },

  // A frame document, which is not a component type at all: the view that holds
  // one reports this as its kind, because the same document is a distortion's
  // curves and a Skwerl wavetable and belongs to neither (see
  // engine/frameDoc.js and ui/XferView.vue).
  //
  // The DESCRIPTIONS go out, not samples -- that is the whole difference from a
  // .wav wavetable, which can only hold samples and so could never carry the 3 in
  // tanh(3*x) back.  Or a SET of them, `{items}`: a holder's banks (see
  // engine/wavetableFile.js, the format's one writer).
  WaveDoc: {
    kind: 'wavetable',
    ext:  WT_EXT,
    // Bytes, not a string: everything under the `wavetable` kind is bytes, and
    // `registry.text` decodes a Blob on the way back (see MediaRegistry.KINDS)
    data: comp => new Blob([wavetableFile(comp.data.items ?? [comp.data])]),
  },

  // ...and the export, which is the same document with everything that made it
  // editable thrown away.  A separate entry rather than an option, because a
  // SAVABLE is what an extension and a kind are chosen by.
  WaveDocWav: {
    kind: 'wavetable',
    ext:  '.wav',
    data: comp => new Blob([wavFromDoc(comp.data)]),
  },

  // A PM-6 bank as a session holds it (see components/Pm6Editor.vue).  Not
  // the PM6 component's own entry: it holds only the file's uri.  Bytes, as
  // everything under `pm6` is.
  PM6Bank: {
    kind: 'pm6',
    ext:  PM6_EXT,
    data: comp => new Blob([pm6File(comp.data.presets)]),
  },

  // ...and a copy for a DX7, or anything that reads its bulk dumps: the first
  // 32 presets, padded with INIT VOICE
  PM6Syx: {
    kind: 'pm6',
    ext:  '.syx',
    data: comp => new Blob([Syx.write(comp.data.presets)]),
  },

  // One NES instrument preset, a bank of an NES Instrument's: the view that
  // holds the banks reports this as its kind and hands over the bank (see
  // ui/nesBank.js)
  NesInst: {
    kind: 'nes',
    ext:  NES_EXT,
    data: comp => new Blob([nesFile(comp.data)]),
  },

  // One of an NES DMC's samples, its bytes as the chip reads them
  DmcSample: {
    kind: 'dmc',
    ext:  '.dmc',
    data: comp => new Blob([base64ToBytes(comp.data.bytes ?? '')]),
  },

  PianoRoll: {
    kind: 'midi',
    ext:  '.mid',
    // Every bank, as the component's own Save does; channel 0 is "no channel"
    data: comp => new Blob([MIDIFile.write(comp.data?.patterns ?? [],
      comp.data?.prefs?.note?.channel ? comp.data.prefs.note.channel - 1 : 0)]),
  },

  // A sequence keeps its own format rather than going out as MIDI: its events
  // have no pitch, and a file of notes would have to invent one.
  //
  // A file is a list of SEQUENCES: a Beat Seq's patterns, every one of them, as
  // the Piano Roll writes every bank -- and a seq clip goes out as a list of
  // one (see ui/kinds/seq/SeqUI.saveData).
  BeatSeq: {
    kind: 'seq',
    ext:  '.skwerl-seq',
    data: comp => JSON.stringify({seq: 1, patterns: comp.data?.patterns ?? []},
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


  // A spread of its own: one value per voice, and the mode, so another spread
  // gets the formula back rather than a frozen copy of its bars.  It was a
  // `.skwerl-seq`, a bar where a step would be, and a sequence is events now
  // (see engine/kinds/SeqKind.js); one of those still opens in a spread (see
  // ui/VoiceSpread.mediaData).
  //
  // A fixed mode stores no values, so what is written is the formula alone
  // unless the face fills them in first (see ui/VoiceSpread.js, mediaComp).
  VoiceSpread: {
    kind: 'spread',
    ext:  '.skwerl-spread',
    data: comp => JSON.stringify({spread: 1, mode: comp.data?.mode,
      bipolar: comp.data?.bipolar, values: comp.data?.values ?? []},
    null, 2) + '\n',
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


// A wavetable file in the form `fmt` keeps, `[{name, blob}]`: a `.skwerl-wt`
// of every item it holds, references followed, or a Serum `.wav` table an
// item, named for it where there are several (see mediaFormats.WAVETABLE).
// What a wavetable's Export and Transcode write, where audio is encoded.
async function wavetableAs(uri, fmt) {
  const list = (await readWavetable(uri)).map(it =>
    ({name: it.name, ...tableDoc(it)}))
  const stem = stemName(parse(uri).path)

  if (fmt.id != 'wav') return [{name: stem + WT_EXT,
    blob: SAVABLE.WaveDoc.data({data: {items: list}})}]

  return list.map(d => ({name: (list.length == 1 ? stem : `${stem} ${d.name}`) +
    '.wav', blob: SAVABLE.WaveDocWav.data({data: d})}))
}


// A NES file as the form chosen, `[{name, blob}]`: a `.skwerl-nes` of every
// preset it holds -- which is how a FamiTracker file becomes ours -- or a
// FamiTracker `.fti` a preset, named for it where there are several
async function nesAs(uri, fmt) {
  const list = await nesBanks(uri)
  const stem = stemName(parse(uri).path)

  if (fmt.id != 'fti') return [{name: stem + NES_EXT,
    blob: new Blob([nesFile(list)])}]

  return list.map((p, i) => {
    const ft = ftOfPreset(p)
    return {name: (list.length == 1 ? stem : `${stem} ${p.name || i + 1}`) +
      '.fti', blob: new Blob([writeFTI(ft, ft.samples)])}
  })
}


// The kinds whose one file may go out as several: a preset or a table each
const MANY = {nes: nesAs, wavetable: wavetableAs}


// The other direction from mediaImport: a library item written out to disk.
//
// Without a format the bytes the library holds are the bytes that land.  With
// one, the audio is decoded and encoded on the way out -- which is where a WAV
// becomes an AAC, and since the wave editor's own file picker went, the only
// place it does (see mediaTranscode.js, docs/Media_Library.md).
export async function exportMedia(uri, fmt = null, opts = {}) {
  const {kind, path} = parse(uri)

  // A project or a library leaves carrying the media of the user's own it
  // refers to, as the main menu's Export does (see mediaCarry)
  if (!fmt) {
    const raw = await registry.raw(uri)
    return download(baseName(path), await carried(kind, raw) ?? raw)
  }

  const name = stemName(path) + fmt.ext
  if (MANY[kind]) {
    for (const f of await MANY[kind](uri, fmt)) download(f.name, f.blob)
    return
  }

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
  // One file where the dialog said; several beside the original, a file a
  // preset or a table, each name the gallery did not ask about asked about
  // here (see registry.put)
  const as = MANY[parse(uri).kind]
  if (as) {
    const list = await as(uri, fmt)
    if (list.length == 1) {
      await registry.write(dest.kind, dest.path, list[0].blob, undefined,
        dest.source)
      return format(dest.source ?? 'user', dest.kind, dest.path)
    }

    let last = null
    for (const f of list) {
      const path = joinPath(dirOf(dest.path), f.name)
      if (await registry.put(dest.kind, path, f.blob, undefined, dest.source))
        last = path
    }
    return last && format(dest.source ?? 'user', dest.kind, last)
  }

  const sink = mediaSink(dest.kind, dest.path,
    {mime: fmt.mime || 'audio/wav'}, dest.source)

  await transcode(uri, fmt.id, sink, opts)

  return format(dest.source ?? 'user', dest.kind, dest.path)
}


// Which SAVABLE writes a type in the form chosen.  A wavetable has two, and
// its second is what the Export buttons on the Distortion and wavetable panels
// used to write into the library; a PM-6 bank has two, its second a .syx.
const FORMS = {
  WaveDoc: {wt: 'WaveDoc', wav: 'WaveDocWav'},
  PM6Bank: {pm6: 'PM6Bank', syx: 'PM6Syx'},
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
  // more than one file -- a sample document and the audio it names both live
  // under `sample` -- and the dialog names them from the kind's FIRST
  // extension, which wrote a whole stack as a `.skwerl-curve` once (Joseph,
  // 2026-09-19).  Where the dialog offered the choice, `savableFor` resolved the
  // spec from it and the two already agree.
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
// takes (see encodeStream, sampleStream.streamStore).
export async function saveStream(kind, path, blocks, {rate, channels, frames}) {
  const meta = {mime: 'audio/wav', rate, channels, sec: frames / rate}

  await encodeStream('wav', blocks, rate, channels,
    mediaSink(kind, path, meta), {frames})

  return format('user', kind, path)
}


// A project is not a component, but it saves the same way.  What it overwrites
// is kept as a version (see MediaRegistry.write).
export async function saveProject(uri, json) {
  const {source, kind, path} = parse(uri)

  await registry.write(kind, path, json, undefined, source)

  return uri
}
