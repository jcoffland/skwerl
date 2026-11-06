import WaveFile  from '../algo/WaveFile.js'
import WaveTable from '../algo/WaveTable.js'
import registry, {parse, isWaveDoc, stemName, idRef} from './MediaRegistry.js'
import {docOf, docFile, RAW_SIZE} from './frameDoc.js'
import {docFromSamples, docSamples} from './wtWave.js'
import {bytesToBase64, base64ToBytes} from '../algo/util.js'


// THE reader and writer of a wavetable file: every user of one -- the
// oscillator, the editors, Distortion, the previews, Export, the banks dialog
// -- reads it here, and nowhere else (docs/Banks_Dialog.md, one reader a
// format).
//
// Both formats live under `wavetable`, and the PATH says which.  A `.wav` is
// one table.  A `.skwerl-wt` is one frame document, or a SET of items:
//
//   {wt: 2, items: [{name, frames}            a document, in place
//                   {name, wav}               a .wav table's own bytes, base64
//                   {name, src, item}]}       a reference: a file, or one item
//                                             of a set
//
// Read, an item comes back as what it IS: a document's `{name, frames}`, its
// shapes as DESCRIPTIONS, or a table's `{name, data, size}`, its samples and
// the frame size it says it has -- references followed.  What a user wants of
// one is taken by `tableDoc` or `tableSamples`, which is where the two meet.

// How many references deep a read follows, so a set naming itself ends
const DEPTH = 4


// A file's items as it writes them, references unfollowed -- one by path to
// the user's own read as its id (see MediaRegistry.idRef) -- and a .wav's bytes
// as they are.  `path` says which format.
export function itemsOf(path, bytes) {
  const name = stemName(path)
  if (!isWaveDoc(path)) return [{name, wav: bytes}]

  const file = JSON.parse(new TextDecoder().decode(bytes))
  if (!Array.isArray(file?.items)) return [{name, frames: file?.frames}]

  return file.items.map((it, i) => {
    const out = {...it, name: it?.name || `${name} ${i + 1}`}
    if (it?.src) out.src = idRef(it.src)
    return out
  })
}


// An item's carried .wav as the table it is.  The channel count is dropped --
// a wavetable is one waveform, and a stereo file is either the same thing
// twice or two tables nobody asked to interleave.
export function tableOf(item) {
  if (item.wav == undefined) return item

  const wav  = WaveFile.parse(typeof item.wav == 'string'
    ? base64ToBytes(item.wav) : item.wav)
  const data = wav.channels[0] ?? new Float32Array(RAW_SIZE)

  return {name: item.name, data, size: WaveTable.frameSize(data.length, wav.chunks)}
}


// A file's bytes as its items, references left as they are
export const wavetableOf = (path, bytes) => itemsOf(path, bytes).map(tableOf)


// `at` is where it is read, where that is not the file: one of its versions
// (see MediaRegistry.versionURI)
export const readItems = async (uri, at = uri) =>
  itemsOf(parse(uri).path, await registry.bytes(at))


// Every item of a file, references followed
export async function readWavetable(uri, at = uri, depth = DEPTH) {
  return Promise.all((await readItems(uri, at)).map(async it => {
    if (!it.src) return tableOf(it)
    if (!depth) throw new Error(`${stemName(uri)}: references too deep`)

    const got = (await readWavetable(it.src, it.src, depth - 1))[it.item | 0]
    if (!got) throw new Error(`${stemName(it.src)} has no item ${it.item | 0}`)
    return {...got, name: it.name || got.name}
  }))
}


// An item as a document, through the document's own gate (see frameDoc.docOf):
// a table's frames as `raw` ones, samples and not a projection, since a
// wavetable's harmonics run well past what a bar row holds
export const tableDoc = item =>
  docOf(item.frames ? item : docFromSamples(item.data, item.size))


// What reads ONE takes one item, the first unless it says: a document of it
export async function readTableDoc(uri, at, item = 0) {
  const got = (await readWavetable(uri, at))[item | 0]
  if (!got) throw new Error(`${stemName(uri)} has no item ${item | 0}`)
  return tableDoc(got)
}


// ...and as one buffer of equal frames, what an oscillator plays: a document
// rendered at the raw size, a table as it is -- or resampled to a power of two
// (see WaveTable.framesOf)
export const tableSamples = item => item.frames
  ? {data: docSamples(item), size: RAW_SIZE}
  : WaveTable.framesOf(item.data, item.size)


// --- Writing --------------------------------------------------------------
// Items as a file: ONE document as the plain document it is, so every file
// written before sets stays what it was, and anything else as a set
export function wavetableFile(items) {
  const one  = items.length == 1 && !items[0].src && !items[0].wav
  const file = one ? docFile(items[0])
    : {wt: 2, items: items.map(itemFile)}

  return JSON.stringify(file, null, 2) + '\n'
}


const itemFile = it =>
  it.src ? {name: it.name, src: it.src, ...(0 < it.item ? {item: it.item} : {})}
  : it.wav ? {name: it.name, wav: typeof it.wav == 'string' ? it.wav
    : bytesToBase64(new Uint8Array(it.wav))}
  : {name: it.name, frames: docOf(it).frames}


// An item standing alone: a reference replaced by what it names -- a
// document, or a .wav's own bytes -- so a set of them needs no other file
export async function carryTable(it, depth = DEPTH) {
  if (!it.src) return it
  if (!depth) throw new Error(`${stemName(it.src)}: references too deep`)

  const got = (await readItems(it.src))[it.item | 0]
  if (!got) throw new Error(`${stemName(it.src)} has no item ${it.item | 0}`)
  return carryTable({...got, name: it.name || got.name}, depth - 1)
}


// One item of a set put back, the rest as they were: what a session on that
// item saves (see components/WaveDocEditor.vue)
export async function writeItem(uri, k, doc) {
  const items = await readItems(uri)
  items[k] = {name: items[k]?.name, frames: docOf(doc).frames}

  const {source, kind, path} = parse(uri)
  await registry.write(kind, path, new Blob([wavetableFile(items)]), undefined,
    source)
}
