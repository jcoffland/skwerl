// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {parse, format, isSampleDoc, stemName, baseName, joinPath}
  from './MediaRegistry.js'
import {relinkFields} from './relink.js'
import {carry}        from './carry.js'
import {parseSamp, sampFile, isSamp} from './sampleDoc.js'
import {setOf, itemsIn} from './setFile.js'
import {bytesToBase64, base64ToBytes} from '../algo/util.js'


// THE reader and writer of a sample document, a `.skwerl-samp`: everything
// that opens one -- a Sampler, a Convolution Reverb, a lane's clip, the wave
// editor, the preview, the banks dialog -- reads it here (docs/Banks_Dialog.md,
// one reader a format).  Apart from engine/sampleDoc.js, which is the DSP's:
// the worker imports that, and has no library to read from.
//
// A file is a set of items (see setFile.js):
//
//   {samp: 4, items: [{name, src, item?}        a reference: audio, or an
//                                               item of a .skwerl-samp
//                     {name, audio}             a file's own bytes, carried
//                     {src, regions, ...}       a document over a file
//                     {audio, regions, ...}]}   ...or over audio it carries
//
// ...and, written before that, one document `{samp: 2, ...}` on its own.
//
// `audio` is `{ext, data}`: the file's bytes as they were, base64, and the
// extension that says how to read them.  Read, carried audio goes into the
// library -- once -- and the item names it there, so a holder still holds a
// pointer and not the audio (his call, 2026-11-01).

// How many references deep a read follows, so a set naming itself ends
const DEPTH = 4


// A file's items as written.  Throws on what is not a sample document.
export function sampsOf(text) {
  const file = typeof text == 'string' ? JSON.parse(text) : text

  return itemsIn(file, f => [docOf(f)]).map(it => isSamp(it) ? docOf(it)
    : {name: it?.name ?? null, ...it?.audio ? {audio: it.audio}
      : {src: it?.src, ...0 < it?.item ? {item: it.item} : {}}})
}


const docOf = d => {
  const doc = parseSamp(d)
  return {...doc, ...(d.audio ? {audio: d.audio} : {})}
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

    const doc = (await readSamps(it.src, depth - 1))[it.item | 0]
    if (!doc) throw new Error(`${stemName(it.src)} has no item ${it.item | 0}`)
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


// What OPENING `uri` means on anything that holds a sample, as the fields to
// commit.  A SAMPLE DOCUMENT is not audio: it names the audio and says which
// stretches of it to play, so opening one takes the whole of that -- the file it
// names, its regions, its loop -- and it is what Save wrote (see
// sampleDoc.js, mediaSave.SAVABLE.SampleDoc).  Anything else IS the
// audio.
//
// One answer for every way a sample arrives.  A document dropped on a lane went
// in as `src: <the .skwerl-samp>` -- audio that is not audio -- and the fetch
// reported the document itself as a missing file (Joseph, 2026-09-23).
//
// A file may hold several (see engine/sampleFile.js): `sampleItems` is every
// one, each the fields it opens as -- a document's, or a file's it names --
// and what holds one takes the first.
export async function sampleItems(uri, name) {
  const path = parse(uri)?.path
  uri = await carry(uri)

  if (!isSampleDoc(path)) return [relinkFields(parse(uri)?.kind, uri,
    name || baseName(path ?? ''))]

  const items = await readSamps(uri)
  const stem  = stemName(name || path || '')

  return Promise.all(items.map(async (it, i) => {
    const named = it.name || (items.length < 2 ? stem : `${stem} ${i + 1}`)

    const src = await carry(it.src)
    return isSamp(it) ? {src, name: named, regions: it.regions, play: it.play,
      slip: it.slip, seq: it.seq, edits: null, params: null}
      : relinkFields(parse(it.src)?.kind, src, named)
  }))
}


export const sampleFields = async (uri, name) =>
  (await sampleItems(uri, name))[0]


// --- Writing --------------------------------------------------------------
// Items as a file, for mediaSave.SampleDoc: a set however many there are
export const sampsFile = items => setOf('samp', 4, items.map(it =>
  isSamp(it) ? docFile(it) : {name: it.name ?? null, ...it.audio
    ? {audio: it.audio} : {src: it.src, ...0 < it.item ? {item: it.item} : {}}}))


// A document as an item: no tag of its own, the set's is
const docFile = d => {
  const {samp, ...doc} = sampFile(d)
  return {...doc, ...d.audio ? {audio: d.audio, src: null} : {}}
}


// An item standing alone: the audio it names carried in it, and a document it
// names read in place of the reference
export async function carrySamp(it, depth = DEPTH) {
  if (it.audio || !it.src) return it

  if (isSampleDoc(parse(it.src)?.path)) {
    if (!depth) throw new Error(`${stemName(it.src)}: references too deep`)
    const doc = sampsOf(await registry.text(it.src))[it.item | 0]
    if (!doc) throw new Error(`${stemName(it.src)} has no item ${it.item | 0}`)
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
