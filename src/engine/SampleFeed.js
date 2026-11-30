// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {HEAD, BLOCK} from './sampleBlock.js'

// One Sampler's window, kept filled, and one Sampler's take, written down.
//
// Neither direction is a message.  What the audio thread wants is a word per
// slot in shared memory, so there is no queue to overflow and nothing to
// acknowledge -- this reads what it wants and puts it there (see
// SampleWindow.want).  A take comes back down a ring in blocks that say where
// they belong, which is the shape the wave editor's transport already uses (see
// sampleBlock.js).
//
// Nothing here knows about workers, so the same object runs in one and in a
// test (see SampleServer, test/window.js).
//
// The one rule that makes it safe: while a take is being written, the record
// head owns the window and NOTHING is filled into it.  A fill would be a
// second writer racing the audio thread for a slot, and monitoring a take
// reads what is in the window anyway -- which is exactly where the take is.

export default class SampleFeed {
  constructor({win, store, out, ring, run = 1}) {
    this.win   = win
    this.store = store        // where pages are read from
    this.out   = out          // a CacheWriter, while a take is being recorded
    this.ring  = ring
    this.run   = run
    this.busy  = false
    this.priming = !!out      // audio the take appends to is written first
    this.chans = out || ring
      ? Array.from({length: win.chans}, () => new Float32Array(BLOCK))
      : null
    this.block = ring ? new Float32Array(HEAD + BLOCK * win.chans) : null
    this.gaps  = 0            // blocks that did not land where the writer was
  }


  // The first slot whose wanted page is not the one it holds.  One read at a
  // time: the pages are wanted in order, and a second would only compete with
  // the first for the same disk.
  async fillOne() {
    const win  = this.win
    const meta = win.meta

    for (let slot = 0; slot < win.slots; slot++) {
      const want = meta[win.slots + slot]
      if (want < 0 || meta[slot] == want) continue

      const got = await this.store.page(want)

      // A hole in the cache, or the head moved on while this was read -- and
      // putting it in now would evict a page that IS wanted
      if (!got) {meta[win.slots + slot] = -1; continue}
      if (meta[win.slots + slot] != want) continue

      const at  = slot * win.slotSize
      const len = Math.min(win.pageLen, got[0].length)

      // The page number goes down first and comes back up last: the audio
      // thread reads a slot only while it says it holds the page being asked
      // for, so a fill in progress reads as a miss rather than as half of two
      // pages
      meta[slot] = -1

      for (let c = 0; c < win.chans; c++)
        win.data.set((got[c] ?? got[0]).subarray(0, len), at + c * win.stride)

      meta[slot] = want

      return true
    }

    return false
  }


  // Blocks out of the ring and into the store.  Each says which take made it
  // and where in that take it starts, so nothing here counts anything: a run
  // that is over is dropped, and a gap is reported rather than quietly closed
  // up.  Answers whether the last block has been seen.
  async drain() {
    const ch = this.win.chans
    let last = false

    while (this.block.length <= this.ring.fill()) {
      this.ring.pop(this.block, this.block.length)

      const run    = this.block[0]
      const frames = this.block[1]
      const at     = this.block[2]

      if (this.block[3]) last = true
      if (run != this.run || !frames) continue
      if (at != this.out.length) this.gaps++

      for (let c = 0; c < ch; c++)
        for (let i = 0; i < frames; i++)
          this.chans[c][i] = this.block[HEAD + i * ch + c]

      await this.out.push(this.chans, frames)
    }

    return last
  }


  // Audio the take appends to, which has to reach the store before anything
  // from the ring does -- there is one writer and it writes in order
  async prime(chans, len) {
    if (this.out) await this.out.push(chans, len)
  }


  async finish() {
    const out = this.out
    if (!out) return null

    this.out     = null
    this.ring    = null
    this.priming = false

    return out.finish()
  }


  // One pass.  Re-entrant calls fall through: a read or a write is outstanding
  // and it is the one that will carry on.  Answers the store, once a take has
  // been finished by it.
  async tick() {
    if (this.busy) return null
    this.busy = true

    try {
      if (this.ring && this.out && !this.priming)
        if (await this.drain()) return await this.finish()

      if (this.store && !this.out)
        for (let n = 0; n < this.win.slots; n++)
          if (!await this.fillOne()) break

      return null

    } finally {this.busy = false}
  }
}
