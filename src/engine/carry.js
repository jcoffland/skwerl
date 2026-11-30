// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {parse, baseName, stemName} from './MediaRegistry.js'
import {isDocPath} from './mediaPath.js'
import disk from './MediaLibrary.js'
import {blobs, learn} from './Carried.js'
import {objects, blobRef, hashOf, carryOut} from './blobTable.js'
import {hashOf as hashBytes} from './blobHash.js'
import {itemsIn, named} from './setFile.js'
import Syx from '../algo/SyxFile.js'
import {base64ToBytes} from '../algo/util.js'

// An item of the library, or one that ships, as a document holds it (see
// docs/Storage.md, The model): audio by its hash, `blob:<hash>`, and a
// document COPIED into what refers to it, with `from` saying which library
// item it came from (Joseph, 2026-11-07) -- a Wavetable's bank holds the
// frames, a PM-6's the preset, a Sampler's the sample document.  So editing
// one is editing the project, and the project's history has it.
//
// What every place a reference enters a component goes through: a drop, a
// pick in a bank, a file opened on a Sampler, a take kept.

// How many references deep a copy follows, so a set naming itself ends
const DEPTH = 4


// Audio, as its hash: what `uri` is in a holder that refers to it.  A
// document -- or what cannot be read -- is left as it is: a document is
// copied in, not referred to (see copyOf).
export async function carry(uri, memo = new Map) {
  if (typeof uri != 'string' || hashOf(uri)) return uri
  if (memo.has(uri)) return memo.get(uri)

  const at = parse(uri)
  if (!at || at.missing) return uri    // left to say what is missing

  const rec = at.source == 'user' ? await registry.item(uri) : null
  if (rec?.head || isDocPath(at.path)) return uri

  // Audio -- or a file in a format only imported, which is kept as it is
  let hash = rec?.hash || at.source == 'disk' &&
    await disk.hashOf(at.kind, at.path)
  try {hash ||= await hashBytes(await registry.raw(uri))}
  catch (e) {return uri}
  const meta = rec?.meta && Object.keys(rec.meta).length ? {meta: rec.meta}
    : {}

  blobs.learn(hash, {kind: at.kind, name: baseName(at.path), ...meta})
  memo.set(uri, blobRef(hash))
  return blobRef(hash)
}


// What a holder of item `item` of `uri` holds: a document's content -- a
// wavetable's `frames`, a PM-6 preset, a sample document's regions over its
// audio -- with its `name` and, from your library, `from: {id, version}`;
// audio as `{src: blob:<hash>}`.  Null for what cannot be read.
export async function copyOf(uri, item = 0, depth = DEPTH) {
  const got = await read(uri)
  return got?.audio ? got.audio
    : got && copied(got.kind, got.file, item, got.stem, got.from, depth)
}


// ...and of every item it holds, the file read once
export async function copiesOf(uri) {
  const got = await read(uri)
  if (got?.audio) return [got.audio]
  if (!got) return []

  const n = got.kind == 'pm6' ? itemsIn(got.file, f => f?.presets ?? []).length
    : itemsIn(got.file, f => [f]).length
  return (await Promise.all(Array.from({length: n}, (_, k) =>
    copied(got.kind, got.file, k, got.stem, got.from)))).filter(Boolean)
}


// A library item as what is copied out of it: a document's JSON -- a DX7
// dump's presets -- and where it came from, or audio carried
async function read(uri) {
  const at = parse(uri)
  if (!at || at.missing) return null

  const rec  = at.source == 'user' ? await registry.item(uri) : null
  const from = rec?.head ? {id: rec.id, version: rec.head} : null
  const stem = stemName(at.path)
  const kind = at.kind

  if (kind == 'pm6' && !isDocPath(at.path))
    return {kind, stem, from, file: Syx.parse(await registry.bytes(uri))}

  if (!rec?.head && !isDocPath(at.path)) {
    const src = await carry(uri)
    return src == uri ? null : {audio: {src, name: stem}}
  }

  try {return {kind, stem, from, file: JSON.parse(await registry.text(uri))}}
  catch (e) {return null}
}


// ...of a document read: a set's item, or the one thing an older file is.  A
// reference in it is followed, its audio carried.
async function copied(kind, file, item, stem, from, depth = DEPTH) {
  const at = from ? {from} : {}

  if (kind == 'pm6') {
    const p = itemsIn(file, f => f?.presets ?? [])[item | 0]
    return p && {...p, name: p.name?.trim() || stem, ...at}
  }

  const it = named(itemsIn(file, f => [f]), stem)[item | 0]
  if (!it) return null

  if (it.src && !it.regions) {
    if (!depth) throw new Error(`${stem}: references too deep`)
    const got = await copyOf(it.src, it.item, depth - 1)
    return got && {...got, name: it.name}
  }

  const audio = it.audio?.data ?? (typeof it.wav == 'string' ? it.wav : null)
  if (audio != null && !it.regions) return {name: it.name,
    src: await keep(audio, it.audio?.ext ?? '.wav', kind, it.name)}

  if (kind == 'wavetable') return {name: it.name, frames: it.frames, ...at}

  if (kind == 'sample') {
    const {samp, audio: carried, ...doc} = it
    const src = carried ? await keep(carried.data, carried.ext, 'sample',
      it.name) : await carry(doc.src)
    return {...doc, src, ...at}
  }

  return null
}


// A copy in place of the reference, under the holder's own name where it has
// one
function put(o, copy) {
  const name = o.name
  delete o.src
  delete o.item
  Object.assign(o, copy, name ? {name} : {})
}


// Base64 audio a file carries, kept by its hash
async function keep(b64, ext, kind, name) {
  const hash = await registry.store('user').putBlob(new Blob([
    base64ToBytes(b64)]))
  blobs.learn(hash, {kind, name: `${name ?? 'audio'}${ext}`})
  return blobRef(hash)
}


// Every `src` a document holds, at any depth, carried: audio as its hash, a
// document copied into what names it -- what is no reference (an equation's
// text) stays as it is -- and the audio it holds inline (base64, in a set)
// made blobs of the library's
export async function carryIn(doc, memo = new Map) {
  for (const o of [...objects(doc)]) {
    if (typeof o.src != 'string' || hashOf(o.src)) continue

    const src = await carry(o.src, memo)
    if (src != o.src) {o.src = src; continue}

    const copy = await copyOf(o.src, o.item ?? 0).catch(() => null)
    if (copy) put(o, copy)
  }

  const user = registry.store('user')
  await carryOut(doc, async (b64, ext, name, it) => ({
    hash: await user.putBlob(new Blob([base64ToBytes(b64)])),
    kind: doc.wt != null || it.wav != null ? 'wavetable' : 'sample',
    name: `${name ?? 'audio'}${ext}`}))

  learn(doc)
  return doc
}
