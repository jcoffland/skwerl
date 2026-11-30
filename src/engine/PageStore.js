// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {decodePage, encodePage} from '../algo/samplePage.js'
import {packLevel, unpackLevel, BUCKET} from '../algo/peaks.js'

// A clip on disk, in pages.
//
// Twelve hours of audio is not something a tab holds, so it is decoded once
// into fixed-size pages and read back a page at a time as the view and the
// transport need them.  What is kept beside the pages is a peak envelope --
// drawing the whole of a long clip must not mean reading the whole of it --
// and an index back into the source, so a region can be decoded again at full
// resolution without decoding everything before it (see SampleCache).
//
// The backend is injected: IndexedDB in the browser (see idbPages.js), a Map
// in a test.  Nothing here knows which, and OPFS would be a third.
//
// Chunk numbers carry what a chunk IS, because the store underneath is one
// flat sequence per item:
//
//   0 .. pages-1     a page of samples
//   SPAN + i         a chunk of level-zero peaks
//   2 * SPAN         the coarse peak level, kept in memory once read

const SPAN = 1e9

// Samples per page, per channel.  1.4s at 48k: long enough that a twelve hour
// clip is thirty thousand rows rather than a million, short enough that a seek
// reads one of them and not a second of audio it will not use.
export const PAGE = 65536

// Buckets per level-zero peak chunk.  A megabyte in stereo, covering some five
// minutes of audio -- so panning around at any zoom the peaks can answer
// reads one chunk and then nothing for a long time.
export const PEAK_CHUNK = 65536

// What the coarse level in memory is allowed to come to.  Sized from the clip
// rather than fixed: a short one keeps every bucket it has, a twelve hour one
// keeps one in sixteen and reads the rest.
export const COARSE_MAX = 512 * 1024


// How much level zero has to be thinned by to fit
export const coarseBy = (buckets, max = COARSE_MAX) => {
  let by = 1
  while (max < buckets / by) by *= 2

  return by
}


export default class PageStore {
  // `meta` as written by SampleCache: rate, channels, length, bucket, coarseSpp,
  // source and the seek index
  constructor(backend, meta) {
    this.backend = backend
    this.meta    = meta
    this.coarse  = null
  }


  static async open(backend) {
    const meta = await backend.meta()

    return meta?.done ? new PageStore(backend, meta) : null
  }


  get rate()     {return this.meta.rate}
  get channels() {return this.meta.channels}
  get length()   {return this.meta.length}

  // 16 for a cache built from a file, 32 for a recording -- which has no file
  // to be a cache of (see samplePage.js)
  get bits()     {return this.meta.bits ?? 16}
  get bucket()   {return this.meta.bucket ?? BUCKET}
  get buckets()  {return Math.ceil(this.length / this.bucket)}

  // How it is cut up is the store's own business and not this module's: a
  // cache written before the constants moved still reads back, and a test can
  // build a small one that still exercises every boundary.
  get pageSize()  {return this.meta.page ?? PAGE}
  get chunkSize() {return this.meta.chunk ?? PEAK_CHUNK}
  get pages()     {return Math.ceil(this.length / this.pageSize)}

  // Which page a sample is in, and where the page starts
  pageOf(at)   {return Math.floor(at / this.pageSize)}
  pageAt(i)    {return i * this.pageSize}
  pageLen(i)   {return Math.min(this.pageSize, this.length - this.pageAt(i))}

  // ...and the same for a chunk of level-zero peaks.  Addressed in samples, so
  // nothing outside has to count in buckets; `chunkAt` is in buckets because
  // that is what a level offsets by (see peaks.columns).
  chunkOf(at)     {return Math.floor(at / this.chunkSpan)}
  chunkAt(i)      {return i * this.chunkSize}
  get chunkSpan() {return this.bucket * this.chunkSize}


  // --- Reading --------------------------------------------------------------
  async page(i, into = null) {
    const buf = await this.backend.get(i)

    return buf ? decodePage(buf, this.channels, into, this.bits) : null
  }


  async peakChunk(i) {
    const buf = await this.backend.get(SPAN + i)

    return buf ? unpackLevel(buf, this.channels, this.bucket) : null
  }


  // The one level held in memory, and read once
  async coarseLevel() {
    if (this.coarse) return this.coarse

    const buf = await this.backend.get(2 * SPAN)
    if (!buf) return null

    return this.coarse = unpackLevel(buf, this.channels, this.meta.coarseSpp)
  }


  // --- Writing --------------------------------------------------------------
  putPage(i, chans, len, from = 0) {
    return this.backend.put(i, encodePage(chans, len, from, this.bits))
  }


  // What a page of `len` costs on disk, for the meta's byte count
  pageBytes(len) {
    return 4 * this.channels + (this.bits >> 3) * this.channels * len
  }


  putPeaks(i, level, from, n) {
    return this.backend.put(SPAN + i, packLevel(level, from, n))
  }


  putCoarse(level) {return this.backend.put(2 * SPAN, packLevel(level))}


  // Written last: a store is only usable once every page of it is there, so
  // this is what an interrupted import leaves out (see SampleCache.build)
  finish(meta) {
    this.meta = {...this.meta, ...meta, done: true}

    return this.backend.setMeta(this.meta)
  }
}
