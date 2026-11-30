// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The min/max envelope a wave view draws from, and the pyramid of it.
//
// Two callers, one arithmetic.  A clip held in memory builds this in one pass
// over arrays it already has; a clip held in pages builds it as the pages go
// past on their way to disk and never has all of it at once (see SampleCache).
// Both end up with the same levels, so the view has one drawing path.
//
// A level is one min and one max per `spp` samples, per channel.  Level zero
// is the finest that is kept; each one above it halves the resolution, which
// costs a single pass over what is already a fraction of the samples.

// Samples per level-zero peak.  Small enough that the drawn envelope is the
// real one down to where the samples themselves take over.
export const BUCKET = 256


// One min/max pair per bucket, filled as blocks arrive.  The caller does not
// have to land on a bucket boundary: what is left over is carried, so feeding
// it a decoder's ragged blocks gives the same answer as one long array.
export class PeakBuilder {
  constructor(channels, buckets, bucket = BUCKET) {
    this.channels = channels
    this.bucket   = bucket
    this.at       = 0                   // samples taken so far
    this.mins = Array.from({length: channels}, () => new Float32Array(buckets))
    this.maxs = Array.from({length: channels}, () => new Float32Array(buckets))
    this.count = buckets
  }


  // Samples arrive in order, so where a block lands is `at` and nothing else
  // has to be remembered.  Walked a bucket at a time rather than a sample at a
  // time: a division per sample is a division two billion times.
  push(chans, len = chans[0]?.length ?? 0, from = 0) {
    const b = this.bucket
    let i = 0

    while (i < len) {
      const k = Math.floor((this.at + i) / b)
      if (this.count <= k) break

      const into = (this.at + i) % b
      const next = Math.min(len, i + b - into)

      for (let ch = 0; ch < this.channels; ch++) {
        const data = chans[ch] ?? chans[0]
        // The first sample of a bucket seeds both ends of it.  Starting from
        // zero instead would draw audio sitting at -0.5 as a block reaching
        // all the way up to silence.
        let min = into ? this.mins[ch][k] : data[from + i]
        let max = into ? this.maxs[ch][k] : data[from + i]

        for (let j = i; j < next; j++) {
          const v = data[from + j]
          if (v < min) min = v
          if (max < v) max = v
        }

        this.mins[ch][k] = min
        this.maxs[ch][k] = max
      }

      i = next
    }

    this.at += len
  }


  finish() {return {spp: this.bucket, mins: this.mins, maxs: this.maxs}}
}


// Halve a level until there is nothing left to halve, or `stop` buckets is
// reached -- which is what bounds what a paged clip keeps in memory
export function pyramidUp(level, stop = 2) {
  const levels = [level]

  while (stop < levels[levels.length - 1].mins[0].length) {
    const prev = levels[levels.length - 1]
    const m    = Math.ceil(prev.mins[0].length / 2)
    const los  = []
    const his  = []

    for (let ch = 0; ch < prev.mins.length; ch++) {
      const lo = new Float32Array(m)
      const hi = new Float32Array(m)

      for (let b = 0; b < m; b++) {
        const i = b * 2
        const j = Math.min(i + 1, prev.mins[ch].length - 1)
        lo[b] = Math.min(prev.mins[ch][i], prev.mins[ch][j])
        hi[b] = Math.max(prev.maxs[ch][i], prev.maxs[ch][j])
      }

      los.push(lo)
      his.push(hi)
    }

    levels.push({spp: prev.spp * 2, mins: los, maxs: his})
  }

  return levels
}


// Level zero over arrays already in hand
export function levelZero(chans, length, bucket = BUCKET) {
  const b = new PeakBuilder(chans.length, Math.ceil(length / bucket), bucket)

  b.push(chans, length)

  return b.finish()
}


// The whole pyramid, for a clip small enough to hold
export const pyramid = (chans, length) =>
  pyramidUp(levelZero(chans, length))


// The whole envelope of a clip, built as the clip goes past.
//
// An import decodes twelve hours once and must not hold any of it, the peaks
// included: level zero over that is a hundred and thirty megabytes, which is
// not something to assemble in memory and write at the end.  So chunks are
// handed off as they fill, and what stays here is the coarse level the view
// draws a whole clip from -- kept under a bound by halving itself whenever it
// grows past one, which is also what makes this work without knowing up front
// how long the clip is.
export class PeakSink {
  constructor(channels, {bucket = BUCKET, chunk = 65536, max = 1 << 19,
      onChunk = () => {}} = {}) {
    this.channels = channels
    this.bucket   = bucket
    this.chunk    = chunk
    this.max      = max
    this.onChunk  = onChunk

    this.at    = 0                     // samples taken
    this.index = 0                     // ...and which chunk that is in
    this.by    = 1                     // how thinned the coarse level is
    this.n     = 0                     // coarse buckets held
    this.build = new PeakBuilder(channels, chunk, bucket)
    this.mins  = Array.from({length: channels}, () => new Float32Array(1024))
    this.maxs  = Array.from({length: channels}, () => new Float32Array(1024))
  }


  get spp() {return this.bucket * this.by}


  push(chans, len = chans[0]?.length ?? 0, from = 0) {
    const span = this.bucket * this.chunk

    // Split on chunk boundaries, so the builder only ever holds one
    while (0 < len) {
      const take = Math.min(len, span - this.at % span)

      this.build.push(chans, take, from)
      this.at += take
      from    += take
      len     -= take

      if (!(this.at % span)) this.cut(this.chunk)
    }
  }


  // One chunk finished: hand it over, fold it into the coarse level and start
  // the next
  cut(buckets) {
    if (!buckets) return

    const level = {spp: this.bucket, mins: this.build.mins,
      maxs: this.build.maxs}

    this.onChunk(this.index++, level, buckets)
    this.fold(level, buckets)
    this.build = new PeakBuilder(this.channels, this.chunk, this.bucket)
  }


  // Every `by` buckets of a chunk, appended.  A leftover part-bucket at the
  // end of a chunk is not carried into the next: chunks are hundreds of
  // thousands of buckets and `by` is at most a few dozen, so the seam is one
  // bucket that reads slightly narrow, and only at the coarsest zoom.
  fold(level, buckets) {
    const thin = decimate({spp: level.spp, mins: level.mins.map(m =>
      m.subarray(0, buckets)), maxs: level.maxs.map(m =>
      m.subarray(0, buckets))}, this.by)

    this.room(this.n + thin.mins[0].length)

    for (let c = 0; c < this.channels; c++) {
      this.mins[c].set(thin.mins[c], this.n)
      this.maxs[c].set(thin.maxs[c], this.n)
    }

    this.n += thin.mins[0].length
    while (this.max < this.n) this.halve()
  }


  room(want) {
    if (want <= this.mins[0].length) return

    let size = this.mins[0].length
    while (size < want) size *= 2

    for (let c = 0; c < this.channels; c++) {
      const lo = new Float32Array(size)
      const hi = new Float32Array(size)

      lo.set(this.mins[c].subarray(0, this.n))
      hi.set(this.maxs[c].subarray(0, this.n))
      this.mins[c] = lo
      this.maxs[c] = hi
    }
  }


  // Too many to keep, so keep half as many: this is what lets the coarse level
  // be built without knowing how long the clip will turn out to be
  halve() {
    const thin = decimate({spp: this.spp,
      mins: this.mins.map(m => m.subarray(0, this.n)),
      maxs: this.maxs.map(m => m.subarray(0, this.n))}, 2)

    for (let c = 0; c < this.channels; c++) {
      this.mins[c].set(thin.mins[c])
      this.maxs[c].set(thin.maxs[c])
    }

    this.n  = thin.mins[0].length
    this.by *= 2
  }


  // What is left of the last chunk, and the coarse level over the whole thing
  finish() {
    this.cut(Math.ceil((this.at % (this.bucket * this.chunk)) / this.bucket))

    return {spp: this.spp,
      mins: this.mins.map(m => m.slice(0, this.n)),
      maxs: this.maxs.map(m => m.slice(0, this.n))}
  }
}


// A level, or a stretch of one, as bytes.  Channel by channel, mins then maxs,
// which is what the reader unpacks straight back into (see PageStore).
export function packLevel(level, from = 0, n = level.mins[0].length - from) {
  const ch  = level.mins.length
  const buf = new ArrayBuffer(8 * ch * n)
  const out = new Float32Array(buf)

  for (let c = 0; c < ch; c++) {
    out.set(level.mins[c].subarray(from, from + n), 2 * c * n)
    out.set(level.maxs[c].subarray(from, from + n), (2 * c + 1) * n)
  }

  return buf
}


export function unpackLevel(buf, channels, spp) {
  const n    = buf.byteLength / (8 * channels)
  const all  = new Float32Array(buf)
  const mins = []
  const maxs = []

  for (let c = 0; c < channels; c++) {
    mins.push(all.subarray(2 * c * n, (2 * c + 1) * n))
    maxs.push(all.subarray((2 * c + 1) * n, (2 * c + 2) * n))
  }

  return {spp, mins, maxs}
}


// Every second bucket of a level, for the coarse copy a paged clip keeps in
// memory.  `by` is a power of two.
export function decimate(level, by) {
  if (by < 2) return level

  const n    = Math.ceil(level.mins[0].length / by)
  const mins = []
  const maxs = []

  for (let c = 0; c < level.mins.length; c++) {
    const lo = new Float32Array(n)
    const hi = new Float32Array(n)

    for (let b = 0; b < n; b++) {
      const from = b * by
      const to   = Math.min(from + by, level.mins[c].length)
      let min = level.mins[c][from]
      let max = level.maxs[c][from]

      for (let i = from + 1; i < to; i++) {
        if (level.mins[c][i] < min) min = level.mins[c][i]
        if (max < level.maxs[c][i]) max = level.maxs[c][i]
      }

      lo[b] = min
      hi[b] = max
    }

    mins.push(lo)
    maxs.push(hi)
  }

  return {spp: level.spp * by, mins, maxs}
}


// Coarsest level still finer than the pixels asking for it, or null when the
// samples themselves are finer than any of them
export function levelFor(levels, spp) {
  if (!levels.length || spp < levels[0].spp) return null

  let hit = levels[0]
  for (const level of levels) if (level.spp <= spp) hit = level

  return hit
}


// One level's min/max over a column range, into interleaved pairs.  `off` is
// where the level starts in bucket numbers, for a level that covers only part
// of the clip (a peak chunk read off disk).
//
// `merge` widens what is already there rather than replacing it, which is how
// a column that straddles two chunks gets the peaks of both.  A peak that fell
// on the far side of a boundary is a peak the view would never draw.
export function columns(level, ch, from, to, cols, out, off = 0,
    merge = false) {
  const spp  = (to - from) / cols
  const mins = level.mins[ch] ?? level.mins[0]
  const maxs = level.maxs[ch] ?? level.maxs[0]
  const n    = mins.length

  for (let x = 0; x < cols; x++) {
    const at = from + x * spp
    const b0 = Math.floor(at / level.spp) - off
    const b1 = Math.max(b0 + 1, Math.ceil((at + spp) / level.spp) - off)
    let min  = merge ? out[x * 2] : 1
    let max  = merge ? out[x * 2 + 1] : -1

    for (let b = Math.max(0, b0); b < Math.min(n, b1); b++) {
      if (mins[b] < min) min = mins[b]
      if (max < maxs[b]) max = maxs[b]
    }

    if (max < min) min = max = 0

    out[x * 2]     = min
    out[x * 2 + 1] = max
  }
}


// The same over the samples themselves, which is what a view zoomed in past
// level zero is drawing.  `off` is the sample the data starts at.
export function sampleColumns(data, from, to, cols, out, off = 0,
    len = data?.length ?? 0, merge = false) {
  const spp = (to - from) / cols

  for (let x = 0; x < cols; x++) {
    const at  = from + x * spp
    const a   = Math.max(0, Math.floor(at) - off)
    const b   = Math.min(len, Math.max(a + 1, Math.ceil(at + spp) - off))
    let min   = merge ? out[x * 2] : 1
    let max   = merge ? out[x * 2 + 1] : -1

    for (let i = a; i < b; i++) {
      if (data[i] < min) min = data[i]
      if (max < data[i]) max = data[i]
    }

    if (max < min) min = max = 0

    out[x * 2]     = min
    out[x * 2 + 1] = max
  }
}
