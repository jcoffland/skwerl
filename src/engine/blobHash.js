// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a blob is named by: SHA-256, in fixed 8MiB pieces.  Each piece is
// hashed on its own and the name is the hash of their hashes, in order (see
// docs/Storage.md, Hashing).
//
// Not one hash over the whole: `crypto.subtle.digest` takes one buffer and
// cannot be fed a piece at a time, so eight gigabytes would have to be in
// memory at once.  Pieces are the browser's own native SHA-256, several in
// flight, read out of the Blob as they go.  A blob under 8MiB is one piece, so
// the rule has no special case.

export const PIECE = 8 << 20

// Pieces in flight at once: each holds 8MiB while it is hashed
const AHEAD = 4

const digest = data => crypto.subtle.digest('SHA-256', data)

const hex = buf =>
  [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')


// {hash, pieces}: the name and each piece's own hash, hex.  The pieces are
// what an upload sends a part at a time, each checked by the store as it
// lands -- which is how the server knows the name without reading the bytes
// (see api/sign.js).
//
// data: a Blob, an ArrayBuffer or view, or a string (hashed as UTF-8)
export async function piecesOf(data) {
  const blob = data instanceof Blob ? data : new Blob([data])
  const n    = Math.max(1, Math.ceil(blob.size / PIECE))
  const list = new Uint8Array(32 * n)

  for (let at = 0; at < n; at += AHEAD) {
    const run = []

    for (let i = at; i < Math.min(n, at + AHEAD); i++)
      run.push(blob.slice(i * PIECE, (i + 1) * PIECE).arrayBuffer()
        .then(digest).then(d => list.set(new Uint8Array(d), 32 * i)))

    await Promise.all(run)
  }

  const pieces = Array.from({length: n},
    (_, i) => hex(list.subarray(32 * i, 32 * (i + 1))))

  return {hash: hex(await digest(list)), pieces}
}


export const hashOf = async data => (await piecesOf(data)).hash
