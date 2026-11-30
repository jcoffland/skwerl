// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from './MediaRegistry.js'

// Where an export goes, as it is made.
//
// An eight gigabyte wav is not a Blob and a twelve hour AAC is not an array of
// packets, so nothing downstream of the encoder assembles anything: bytes are
// handed to one of these and are gone (see encodeStream).
//
// `patch` is the one thing they do not all have.  A container that says how
// long it is before it says what it holds -- a RIFF header, an mdat box --
// cannot know the number until the end, so a file on disk is written with a
// hole and the hole is filled by seeking back four bytes.  A sink that cannot
// seek must be told the size up front instead, which for a wav is arithmetic:
// samples times channels times two.

// A file the user picked, which is seekable
export function fileSink(handle) {
  let at = 0

  return {
    seekable: true,

    async open() {this.stream = await handle.createWritable()},

    async write(bytes) {
      await this.stream.write(bytes)
      at += bytes.byteLength ?? bytes.length
    },

    async patch(pos, bytes) {
      await this.stream.write({type: 'write', position: pos, data: bytes})
    },

    async close() {
      await this.stream.write({type: 'seek', position: at})
      await this.stream.close()
    },

    async abort() {try {await this.stream?.abort()} catch (e) {}},

    get size() {return at},
  }
}


// The library, written in chunks the way a recording is: nothing is held, and a
// crash leaves an item marked unfinished rather than half a file pretending to
// be whole.  Chunked writing is why this talks to the store rather than to
// registry.put -- there is no Blob to hand over (see docs/Storage.md).
//
// It cannot seek, but it can patch a header: putting a chunk again replaces it
// (see LibraryStore.append).  So the chunks at the head of the file are kept,
// which is where every container keeps the length it only learns at the end --
// an mdat's, a RIFF's.
//
// Writes are gathered into chunks of CHUNK before they are stored.  A write is
// whatever the encoder handed over -- a decoded frame, a packet of a few
// hundred bytes -- and each one stored as a chunk of its own was a transaction
// apiece: ninety thousand of them for half an hour of Opus (Joseph,
// 2026-10-12).
const HEAD  = 4096     // bytes from the start of a file that can be patched
const CHUNK = 1 << 20

export function mediaSink(kind, path, meta = {}, source) {
  const store = registry.store(source)
  const head  = []    // {seq, at, bytes} of each chunk starting inside HEAD
  let parts   = []    // ...and what has been written since the last one
  let held    = 0
  let seq     = 0
  let at      = 0     // bytes written, stored or not
  let stored  = 0     // ...and stored

  async function flush() {
    if (!held) return

    const bytes = new Uint8Array(held)
    let off = 0
    for (const p of parts) {bytes.set(p, off); off += p.length}

    if (stored < HEAD) head.push({seq, at: stored, bytes: bytes.slice()})
    await store.append(kind, path, seq++, new Blob([bytes]))

    stored += held
    parts   = []
    held    = 0
  }

  return {
    seekable: false,

    async open() {
      await store.remove(kind, path).catch(() => {})
      await store.create(kind, path, meta)
    },

    // Copied: what is handed over may be a view the caller goes on to reuse
    async write(bytes) {
      const b = (ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer,
        bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes)).slice()

      parts.push(b)
      held += b.length
      at   += b.length

      if (CHUNK <= held) await flush()
    },

    async patch(pos, bytes) {
      await flush()

      const c = head.find(c =>
        c.at <= pos && pos + bytes.length <= c.at + c.bytes.length)
      if (!c) throw new Error(`Cannot patch ${path} at ${pos}`)

      c.bytes.set(bytes, pos - c.at)
      await store.append(kind, path, c.seq, new Blob([c.bytes]))
    },

    async close() {
      await flush()
      await store.update(kind, path, {size: at, meta: {...meta, size: at},
        done: true})
    },

    async abort() {await store.remove(kind, path).catch(() => {})},

    get size() {return at},
  }
}


// Everything in memory, for something small enough to want as a Blob -- and
// for a test
export function blobSink(type = 'application/octet-stream') {
  const parts = []
  let at = 0

  return {
    seekable: true,
    parts,

    async open() {},

    async write(bytes) {
      parts.push(bytes.slice ? bytes.slice() : bytes)
      at += bytes.byteLength ?? bytes.length
    },

    // Held as pieces, so a patch has to find the one the position lands in
    async patch(pos, bytes) {
      let seen = 0

      for (const part of parts) {
        const n = part.byteLength ?? part.length

        if (pos < seen + n) {
          new Uint8Array(part.buffer ?? part, part.byteOffset ?? 0, n)
            .set(bytes, pos - seen)

          return
        }

        seen += n
      }
    },

    async close() {this.blob = new Blob(parts, {type})},
    async abort() {parts.length = 0},

    get size() {return at},
  }
}
