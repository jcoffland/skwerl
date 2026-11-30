// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {HEAD, BLOCK, blockLen} from './sampleBlock.js'

// The wave editor's transport, off the audio thread: reading ahead of the
// playhead into a ring the worklet pops from (see SamplePreview).  What it reads
// is a subclass's -- pages off disk (PagedFeed), a document's regions over the
// file (DocFeed) -- and everything else is here: the run a block belongs to,
// the region and the loop, and the block that says the clip ran out.
//
// It only ever keeps the ring full.  There is no play or stop here: the
// worklet holds the transport, because it is the side that can fade sample
// accurately (see SamplePreview), so a run that starts where the last one
// stopped begins with its audio already read.
//
// Nothing here knows about workers either -- it is given a ring, so the same
// object runs in one and in a test (see test/feed.js).
//
// A subclass has `length`, what there is to read, and `read(pos, take, run)`,
// which fills `take` frames of the block from `pos` and answers false where
// it could not -- a hole, or a seek that overtook it.

export default class RingFeed {
  constructor(ring, chans, length) {
    this.ring  = ring
    this.chans = chans
    this.block = new Float32Array(blockLen(chans))

    this.run   = 0
    this.pos   = 0
    this.start = 0
    this.end   = length
    this.loop  = false
    this.ended = false
    this.busy  = false
    this.most  = Infinity          // words a subclass will hold queued
  }


  // Somewhere new to read from.  The run number comes from the editor, which
  // hands the same one to the worklet -- so the worklet knows what to drop
  // before the first block of the new run arrives, rather than after.
  seek(at, run = this.run) {
    this.run   = run
    this.pos   = Math.max(this.start, Math.min(at, this.end))
    this.ended = false
  }


  // Clamped, and the run left alone.  What is already in the ring is audio
  // from inside the region as it was, which is what the in-memory transport
  // does too: moving a loop's end takes effect on the next block asked for and
  // does not interrupt what is sounding.
  region(start, end) {
    this.start = Math.max(0, start)
    this.end   = Math.max(this.start, Math.min(end, this.length))
    this.pos   = Math.max(this.start, Math.min(this.pos, this.end))
  }


  // One block into the ring, or false when there is nothing left to make.  A
  // run that ends while a read is outstanding is abandoned rather than pushed:
  // its samples are from where the transport used to be.
  async produce() {
    const run   = this.run
    const block = this.block
    if (this.ended) return false

    if (this.end <= this.pos) {
      if (!this.loop) return this.finish(run)

      this.pos = this.start
    }

    const take = Math.min(BLOCK, Math.max(0, this.end - this.pos))

    if (!await this.read(this.pos, take, run))
      return this.run != run            // seeked: start over, do not push

    block.fill(0, HEAD + take * this.chans)
    block[0] = run
    block[1] = take
    block[2] = this.pos
    block[3] = 0

    this.ring.push(block, block.length)
    this.pos += take

    return true
  }


  // The one that says the clip ran out, so the worklet stops rather than
  // waiting on a read that is never coming
  finish(run) {
    this.block.fill(0)
    this.block[0] = run
    this.block[3] = 1
    this.ring.push(this.block, this.block.length)
    this.ended = true

    return false
  }


  // Top the ring up.  Re-entrant calls fall through: a read is outstanding and
  // it is the one that will carry on.
  async fill() {
    if (this.busy) return
    this.busy = true

    try {
      while (this.block.length <= this.ring.space() &&
        this.ring.fill() < this.most)
        if (!await this.produce()) break

    } finally {this.busy = false}
  }
}
