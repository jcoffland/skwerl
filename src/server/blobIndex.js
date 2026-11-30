// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import fs   from 'fs'
import path from 'path'
import {createHash} from 'crypto'
import {KINDS, resolve, list} from './media.js'
import {PIECE} from '../engine/blobHash.js'
import {isDocPath} from '../engine/mediaPath.js'

// Every audio file under the media root by its blob hash (see docs/Storage.md,
// The app's own content): a project refers to a shipped table as to any
// audio, `blob:<hash>`, and this is how the hash finds the file.  A document
// that ships is not here: one used is copied into what uses it.
//
//   {"<hash>": ["<kind>", "<path>"], ...}
//
// Each file is hashed once and kept by its path, size and time in
// `.cache/media/blobs.json`, so a restart reads it back rather than hashing
// the local packs again.

const CACHE = path.join(process.cwd(), '.cache', 'media', 'blobs.json')

// As engine/blobHash.js names a blob, read a piece at a time
export function hashFile(full) {
  const fd   = fs.openSync(full, 'r')
  const buf  = Buffer.alloc(PIECE)
  const list = []

  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, PIECE, null)
      if (!n && list.length) break
      list.push(createHash('sha256').update(buf.subarray(0, n)).digest())
      if (n < PIECE) break
    }
  } finally {fs.closeSync(fd)}

  return createHash('sha256').update(Buffer.concat(list)).digest('hex')
}


function read() {
  try {return JSON.parse(fs.readFileSync(CACHE, 'utf8'))} catch (e) {return {}}
}


// `only`, `kind/path` keys, is what a build carries; else everything here
export function blobIndex(only = null) {
  const was = read(), now = {}, out = {}

  for (const kind of Object.keys(KINDS))
    for (const f of list(kind).files) {
      if (isDocPath(f.path)) continue

      const key  = `${kind}/${f.path}`
      const c    = was[key]
      const hash = c?.size == f.size && c?.mtime == f.mtime ? c.hash
        : hashFile(resolve(kind, f.path))

      now[key] = {size: f.size, mtime: f.mtime, hash}
      if (!only || only.has(key)) out[hash] ??= [kind, f.path]
    }

  if (JSON.stringify(now) != JSON.stringify(was)) {
    fs.mkdirSync(path.dirname(CACHE), {recursive: true})
    fs.writeFileSync(CACHE, JSON.stringify(now))
  }

  return out
}
