// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PageStore, {PAGE, PEAK_CHUNK, COARSE_MAX} from './PageStore.js'
import {PeakSink, BUCKET} from '../algo/peaks.js'

// Audio into a page store, as it arrives.
//
// Two things push into this and neither holds what it is writing: an import
// decoding a file it is too long to keep (see SampleCache.writeCache), and a
// Sampler recording a take, whose audio exists only in the moment it is pushed
// (see SampleServer).  Pages of samples, an envelope to draw and an index back
// into the source all go out as it goes, so memory stays flat whether this runs
// for a second or for twelve hours.
//
// The index is the import's alone -- a take has no container to seek back into
// -- so `mark` is what puts an entry in it and a recorder never calls it.

// Seconds between index entries.  Every one costs a few dozen bytes and buys
// that much less decoding on a seek (see SampleCache).
const INDEX_EVERY = 5


export default class CacheWriter {
  // `bits` of 32 makes the pages the master rather than a cache, which is what
  // a recording needs (see samplePage.js)
  constructor(backend, {rate, channels, page = PAGE, chunk = PEAK_CHUNK,
      bits = 16}) {
    this.store = new PageStore(backend, {rate, channels, length: 0,
      bucket: BUCKET, page, chunk, bits})

    this.index  = []
    this.jobs   = []
    this.bytes  = 0
    this.held   = 0            // samples in `page`
    this.at     = 0            // ...and where the page starts in the clip
    this.n      = 0            // ...and which page that is
    this.marked = -Infinity
    this.page   = Array.from({length: channels}, () => new Float32Array(page))

    this.peaks = new PeakSink(channels, {bucket: BUCKET, chunk, max: COARSE_MAX,
      onChunk: (i, level, n) => this.jobs.push(
        this.store.putPeaks(i, level, 0, n))})
  }


  get length() {return this.at + this.held}


  async open() {
    await this.store.backend.setMeta(this.store.meta)

    return this.store
  }


  // One entry every few seconds, naming where the audio being pushed came from.
  // Taken BEFORE the block that carries a new token, which is exactly where
  // resuming from that token begins (see audioSource).
  mark(token) {
    if (this.length - this.marked < INDEX_EVERY * this.store.rate) return

    this.marked = this.length
    this.index.push({at: this.marked, token})
  }


  async push(chans, len, from = 0) {
    this.peaks.push(chans, len, from)

    for (let done = 0; done < len;) {
      const take = Math.min(this.store.pageSize - this.held, len - done)

      for (let c = 0; c < this.store.channels; c++)
        this.page[c].set((chans[c] ?? chans[0])
          .subarray(from + done, from + done + take), this.held)

      this.held += take
      done      += take

      if (this.held == this.store.pageSize) await this.flush()
    }

    await Promise.all(this.jobs.splice(0))
  }


  async flush() {
    if (!this.held) return

    await this.store.putPage(this.n++, this.page, this.held)
    this.bytes += this.store.pageBytes(this.held)
    this.at    += this.held
    this.held   = 0
  }


  // Written last: a store is only usable once every page of it is there, so
  // this is what an interrupted write leaves out (see PageStore.finish)
  async finish(source = null) {
    await this.flush()

    const coarse = this.peaks.finish()

    await Promise.all(this.jobs.splice(0))
    await this.store.putCoarse(coarse)

    this.store.meta.length = this.at
    await this.store.finish({length: this.at, coarseSpp: coarse.spp,
      pages: this.store.pages, index: this.index, source, bytes: this.bytes})

    return this.store
  }
}
