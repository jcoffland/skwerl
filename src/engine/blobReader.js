// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Bytes out of a Blob, without pulling the Blob into memory.
//
// A twelve hour recording is hundreds of megabytes compressed and gigabytes
// decoded, and the whole point of paging it is not to hold either.  The
// demuxers walk their containers through this instead: mostly forwards, in
// small reads, so one sliding window serves nearly all of them and a seek back
// into a file costs one more.

const WINDOW = 4 << 20


export default class BlobReader {
  constructor(blob, window = WINDOW) {
    this.blob   = blob
    this.size   = blob.size
    this.window = window
    this.at     = 0
    this.data   = new Uint8Array(0)
  }


  // Exactly what is there: short at the end of the file, empty past it
  async bytes(off, len) {
    len = Math.max(0, Math.min(len, this.size - off))
    if (!len) return new Uint8Array(0)

    if (off < this.at || this.at + this.data.length < off + len) {
      const want = Math.max(len, this.window)

      this.at   = off
      this.data = new Uint8Array(
        await this.blob.slice(off, Math.min(this.size, off + want))
          .arrayBuffer())
    }

    const from = off - this.at

    return this.data.subarray(from, from + len)
  }


  // A DataView over the same, for the containers that are mostly fields
  async view(off, len) {
    const b = await this.bytes(off, len)

    return new DataView(b.buffer, b.byteOffset, b.byteLength)
  }
}
