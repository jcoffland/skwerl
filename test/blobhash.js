// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a blob is named by (docs/Storage.md, Hashing), as the app computes it:
// the browser's `piecesOf` and the media server's `hashFile`, each against
// the vectors the server's test checks too (api/hash-vectors.json) -- the
// one statement of the rule both sides share, rather than shared code.
//
//   node test/blobhash.js
import fs   from 'fs'
import os   from 'os'
import path from 'path'
import {piecesOf, PIECE} from '../src/engine/blobHash.js'
import {hashFile} from '../src/server/blobIndex.js'
import {check, same, done} from './lib/check.js'

const spec  = JSON.parse(fs.readFileSync(
  new URL('../api/hash-vectors.json', import.meta.url), 'utf8'))
const bytes = n => Uint8Array.from({length: n},
  (_, i) => (i * 31 + (i >>> 8) * 7 + (i >>> 16) * 13) & 255)
const dir   = fs.mkdtempSync(path.join(os.tmpdir(), 'skwerl-hash-'))

check('the piece is the one the vectors are for', PIECE == spec.piece)

try {
  for (const v of spec.vectors) {
    const data = bytes(v.size)
    same(`${v.size} bytes, in the browser`, await piecesOf(new Blob([data])),
      {hash: v.hash, pieces: v.pieces})

    const file = path.join(dir, `${v.size}`)
    fs.writeFileSync(file, data)
    same('...and by the media server', hashFile(file), v.hash)
  }
} finally {fs.rmSync(dir, {recursive: true, force: true})}

done('blobhash')
