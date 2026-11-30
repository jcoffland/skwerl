// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// THE reader and writer of what a document carries (see docs/Storage.md, The
// blob table): the audio it uses, by hash, each listed once, at its top:
//
//   {blobs: {<hash>: {kind, name, meta}},
//    components: {... src: 'blob:<hash>' ...}}
//
// A document it uses it holds a COPY of, in place (see carry.js), so audio is
// the one thing referred to.  A copy has no table of its own: what it uses is
// in the one at the top (Joseph, 2026-11-06).
//
// A reference is any string that is exactly one, wherever it is -- found by
// walking every value, so a new place to keep one needs nothing here (Joseph,
// 2026-11-07, reversing "listed, not walked").  What comes in from elsewhere
// is carried from a `src`, at any depth (see carry.js).  A document's own
// table is not walked: it says what the document reaches, not the other way
// round.

const BLOB   = 'blob:'
const HASH   = /^blob:([0-9a-f]{64})$/
const TABLE  = 'blobs'

export const blobRef = hash => BLOB + hash
export const hashOf  = ref => typeof ref == 'string' && HASH.exec(ref)?.[1]
  || null

// Every object and array in a document, itself included -- not its tables,
// not engine bookkeeping (`_` keys), not sample data
export function* objects(value, top = true) {
  if (!value || typeof value != 'object' || ArrayBuffer.isView(value)) return
  yield value

  for (const [k, v] of Object.entries(value))
    if (!k.startsWith('_') && !(top && k == TABLE)) yield* objects(v, false)
}


// ...and every reference in it, as where it sits: `[object, key]`
export function* refs(value) {
  for (const o of objects(value))
    for (const [k, v] of Object.entries(o))
      if (!k.startsWith('_') && hashOf(v)) yield [o, k]
}


// The hashes a document refers to
export function reach(doc) {
  const out = new Set
  for (const [o, k] of refs(doc)) out.add(hashOf(o[k]))
  return out
}


const missing = ref => new Error(`Nothing carried for ${ref}`)


// The table written from what the document reaches, at save: a blob's entry
// as the table had it, else `blob(hash)`, and the rest dropped.  A reference
// to nothing is refused.
export function writeTables(doc, {blob = () => null} = {}) {
  const was = doc.blobs ?? {}

  doc.blobs = tableFor(doc, hash => was[hash] ?? blob(hash), true)
  if (!Object.keys(doc.blobs).length) delete doc.blobs
  return doc
}


// The table checked at load: every reference has its entry
export function readTable(doc) {
  for (const hash of reach(doc))
    if (!doc.blobs?.[hash]) throw missing(blobRef(hash))

  return doc
}


// ...and the entries what `part` -- a graph, `{components}`, a copy going
// into another container -- reaches, from `find(hash)`: the table it needs
// where it goes.  `strict`, a reference with no entry is refused.
export function tableFor(part, find, strict = false) {
  const out = {}

  for (const hash of reach(part)) {
    const entry = find(hash)
    if (entry) out[hash] = entry
    else if (strict) throw missing(blobRef(hash))
  }

  return out
}


// Audio carried inline, as base64, made blobs, wherever it is: a sample set's
// `audio: {ext, data}` and a wavetable set's `wav`.  `put(base64, ext, name, item)`
// stores the bytes and answers `{hash, kind, name, meta}`; each item then
// refers to its blob, and the table has its entry.
export async function carryOut(doc, put) {
  doc.blobs ??= {}

  for (const it of [...objects(doc)]) {
    const b64 = typeof it.audio?.data == 'string' ? it.audio.data
      : typeof it.wav == 'string' ? it.wav : null
    if (b64 == null) continue

    const {hash, ...entry} = await put(b64, it.audio?.ext ?? '.wav', it.name,
      it)
    doc.blobs[hash] ??= entry
    it.src = blobRef(hash)
    delete it.audio
    delete it.wav
  }

  return doc
}
