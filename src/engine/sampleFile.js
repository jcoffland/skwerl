import registry, {parse, format, isSampleDoc, stemName, joinPath, idRef}
  from './MediaRegistry.js'
import {parseSamp, sampFile, isSamp} from './sampleDoc.js'
import {bytesToBase64, base64ToBytes} from '../algo/util.js'


// THE reader and writer of a sample document, a `.skwerl-samp`: everything
// that opens one -- a Sampler, a Convolution Reverb, a lane's clip, the wave
// editor, the preview, the banks dialog -- reads it here (docs/Banks_Dialog.md,
// one reader a format).  Apart from engine/sampleDoc.js, which is the DSP's:
// the worker imports that, and has no library to read from.
//
// A file is one document -- over a file, or over audio it carries -- or a SET
// of items:
//
//   {samp: 3, items: [{name, src}               a reference: audio, or a
//                                               .skwerl-samp
//                     {name, audio}             a file's own bytes, carried
//                     {samp: 2, src, ...}       a document over a file
//                     {samp: 2, audio, ...}]}   ...or over audio it carries
//
// `audio` is `{ext, data}`: the file's bytes as they were, base64, and the
// extension that says how to read them.  Read, carried audio goes into the
// library -- once -- and the item names it there, so a holder still holds a
// pointer and not the audio (his call, 2026-11-01).

// How many references deep a read follows, so a set naming itself ends
const DEPTH = 4


// A file's items as written, a reference by path to the user's own read as
// its id (see MediaRegistry.idRef).  Throws on what is not a sample document.
export function sampsOf(text) {
  const file = typeof text == 'string' ? JSON.parse(text) : text
  if (!Array.isArray(file?.items)) return [docOf(file)]

  return file.items.map(it => isSamp(it) ? docOf(it)
    : {name: it?.name ?? null,
      ...(it?.audio ? {audio: it.audio} : {src: idRef(it?.src)})})
}


const docOf = d => {
  const doc = parseSamp(d)
  return {...doc, src: idRef(doc.src), ...(d.audio ? {audio: d.audio} : {})}
}


// Every item of a file, each a document over a file or a reference to audio:
// another document's followed, carried audio landed
export async function readSamps(uri, depth = DEPTH) {
  const stem = stemName(parse(uri).path)

  return Promise.all(sampsOf(await registry.text(uri)).map(async (it, i) => {
    if (it.audio) {
      const {audio, ...rest} = it
      return {...rest, src: await land(audio, stem, it.name || `${stem} ${i + 1}`)}
    }

    if (isSamp(it) || !isSampleDoc(parse(it.src ?? '')?.path)) return it
    if (!depth) throw new Error(`${stem}: references too deep`)

    const [doc] = await readSamps(it.src, depth - 1)
    return {...doc, name: it.name || doc.name}
  }))
}


// Carried audio, landed in your library: `<the file's name>/<item><ext>`,
// beside nothing of yours.  The same bytes already there are used again; other
// bytes under the name get a number.
async function land({ext, data}, stem, name) {
  const bytes = base64ToBytes(data)

  for (let n = 1; ; n++) {
    const path = joinPath(stem, `${name}${n < 2 ? '' : ` ${n}`}${ext}`)
    const uri  = format(registry.defaultSource, 'sample', path)

    if (!await registry.exists('sample', path)) {
      await registry.write('sample', path, new Blob([bytes]))
      return uri
    }

    if (same(new Uint8Array(await registry.bytes(uri)), bytes)) return uri
  }
}


const same = (a, b) => a.length == b.length && a.every((v, i) => v == b[i])


// --- Writing --------------------------------------------------------------
// Items as a file's contents, for mediaSave.SampleDoc: ONE document over a
// file as the plain document it is, so every file written before sets stays
// what it was, and anything else as a set
export function sampsFile(items) {
  if (items.length == 1 && isSamp(items[0])) return docFile(items[0])

  return {samp: 3, items: items.map(it => isSamp(it) ? docFile(it)
    : {name: it.name ?? null, ...(it.audio ? {audio: it.audio} : {src: it.src})})}
}


const docFile = d =>
  ({...sampFile(d), ...(d.audio ? {audio: d.audio, src: null} : {})})


// An item standing alone: the audio it names carried in it, and a document it
// names read in place of the reference
export async function carrySamp(it, depth = DEPTH) {
  if (it.audio || !it.src) return it

  if (isSampleDoc(parse(it.src).path)) {
    if (!depth) throw new Error(`${stemName(it.src)}: references too deep`)
    const [doc] = sampsOf(await registry.text(it.src))
    return carrySamp({...doc, name: it.name || doc.name}, depth - 1)
  }

  const {src, ...rest} = it
  return {...rest, audio: {ext: await extOf(src),
    data: bytesToBase64(new Uint8Array(await registry.bytes(src)))}}
}


// The extension a file is read by: its path's, or a recording's, which keeps
// it beside the path (see RecordingStore)
async function extOf(uri) {
  const path = parse(uri).path
  const dot  = path.lastIndexOf('.')
  if (path.lastIndexOf('/') < dot) return path.slice(dot)

  const ext = (await registry.item(uri))?.meta?.ext
  return ext ? `.${ext}` : '.wav'
}
