// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One block of memory behind a graph's port buffers.
//
// A port buffer used to be its own Float32Array -- voices x channels of them per
// port, a few hundred for a real patch, every one of them allocated on the audio
// thread while a component was being added.  Here each is a view into a shared
// block instead, so the component API is unchanged (`inputs.audio[vo][ch][s]`
// still indexes a Float32Array) while adding a component costs 6.6x less.
//
// It is not a DSP optimization and does not pretend to be one: a subarray view
// indexes exactly as a standalone array does, and the audio loop cannot tell
// the difference.  What it buys is far less allocation on the audio thread,
// where allocating is what invites the collector in.
//
// Chunked rather than grown.  Growing would mean a new, larger buffer, and every
// view already handed out would still point into the old one -- so instead, a
// full chunk is simply left alone and the next allocation starts a new one.
// Views never move and never become invalid, whatever else is added later.
//
// The chunk size is deliberately fixed rather than doubling.  A 1 MB chunk costs
// ~0.13 ms to allocate, 5% of a 128-frame block at 48 kHz, once per ~44
// components; doubling would trade that for rarer but far worse spikes (a 16 MB
// chunk is 0.27 ms).  For a real-time thread, predictable and small wins.

const CHUNK = 1 << 18   // floats -- 1 MB, ~44 components' worth of ports


export default class Arena {
  constructor(chunk = CHUNK) {
    this.chunk = chunk
    this.reset()
  }


  reset() {
    this.blocks = []
    this.used   = 0
    this.total  = 0
    this._grow(this.chunk)
  }


  _grow(n) {
    this.buf  = new Float32Array(Math.max(this.chunk, n))
    this.used = 0
    this.blocks.push(this.buf)
  }


  // A zeroed view of `n` floats.  Never spans two chunks, so a buffer is always
  // one contiguous run.
  alloc(n) {
    if (this.buf.length < this.used + n) this._grow(n)

    const view  = this.buf.subarray(this.used, this.used + n)
    this.used  += n
    this.total += n

    return view
  }


  get bytes() {return this.total * 4}
}
