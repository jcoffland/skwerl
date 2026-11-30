// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {HEAD}               from './sampleBlock.js'
import RingFeed             from './RingFeed.js'
import PieceList, {SILENCE} from '../algo/PieceList.js'

// Playback for a clip that is on disk rather than in memory.
//
// The audio thread cannot read a page: IndexedDB is asynchronous and a worklet
// that waits is a worklet that has already missed its deadline.  So this reads
// ahead of the playhead, off the audio thread, and leaves the result in a ring
// the worklet pops from -- the same shape the engine itself uses (see
// AudioEngine, RingBuffer).  The transport half of that is RingFeed's; what is
// here is reading the pages.

// Pages kept in hand.  Playback walks forward, so this is only about not
// re-reading the page a block boundary landed in the middle of.
const KEEP = 8


export default class PagedFeed extends RingFeed {
  constructor(store, ring, pieces = null) {
    // What is played is the clip as EDITED, which is a list of extents over
    // the pages and not the pages in order (see PieceList).  Nothing on disk
    // moves when a cut lands here -- the list is re-sent and the next block is
    // already reading somewhere else.
    const list = new PieceList(pieces ?? [{src: 'base', at: 0,
      len: store.length, gain: 1, invert: false, reverse: false}])

    super(ring, store.channels, list.length)

    this.store = store
    this.pages = new Map()
    this.list  = list
  }


  get length() {return this.list.length}


  // A new list, and where the transport should be in it.  The region is
  // re-sent with it, so all this has to do is not leave the end past what the
  // clip now runs to.
  edited(pieces, at, run) {
    this.list = new PieceList(pieces)
    this.end  = Math.min(this.end, this.list.length)
    this.seek(at, run)
  }


  async page(i) {
    const hit = this.pages.get(i)
    if (hit) return hit

    const got = await this.store.page(i)
    if (!got) return null

    this.pages.set(i, got)

    for (const key of this.pages.keys()) {
      if (this.pages.size <= KEEP) break
      if (key != i) this.pages.delete(key)
    }

    return got
  }


  // The pieces over [pos, pos + take), in order
  async read(pos, take, run) {
    for (const span of this.list.spans(pos, pos + take))
      if (!await this.run1(span, span.from - pos, run)) return false

    return true
  }

  // One stretch of the clip into the block being built.  A run of a source is
  // read page by page, and backwards where the piece says so -- which walks
  // the pages down instead of up, one page's worth at a time either way.
  async run1(span, into, run) {
    const ch = this.chans
    let done = 0

    if (span.src == SILENCE) {
      this.block.fill(0, HEAD + into * ch, HEAD + (into + span.len) * ch)

      return true
    }

    while (done < span.len) {
      const back = span.reverse
      const at   = back ? span.at + span.len - 1 - done : span.at + done
      const i    = this.store.pageOf(at)
      const got  = await this.page(i)
      if (this.run != run) return false     // seeked out from under it
      if (!got) return false                // a hole in the cache

      const off = at - this.store.pageAt(i)
      const n   = Math.min(span.len - done, back ? off + 1 : got[0].length - off)
      const g   = span.invert ? -span.gain : span.gain

      for (let c = 0; c < ch; c++) {
        const src = got[c] ?? got[0]

        for (let k = 0; k < n; k++)
          this.block[HEAD + (into + done + k) * ch + c] =
            src[back ? off - k : off + k] * g
      }

      done += n
    }

    return true
  }
}
