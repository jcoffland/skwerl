// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {lagrange4} from './FastResample.js'

// The audio a Sampler plays, and the one place it is read from.
//
// Two shapes, one reader.  A sample that fits the budget is HELD: one slot,
// exactly as long as the sample.  `pageBits` is 31 there, so every position
// falls in page 0 and the arithmetic below folds away -- a held sample can
// never miss, and costs its own length rather than a fixed maximum.  One too
// long to hold is a WINDOW over the pages of its cache instead: `slots` of
// them, filled by a worker straight into this memory (see SampleServer).
//
// A slot is chosen by arithmetic and not by a map -- `page & slotMask` -- which
// is what makes the guarantee worth having: a contiguous run of at most `slots`
// pages is resident all at once, with nothing evicting anything.  The Sampler
// pins the region it plays and clamps every read into what is resident, so a
// miss cannot happen where it matters (see Sampler.pin); `misses` is a backstop
// and the oracle the tests read.
//
// The memory is shared and the worker writes into it while the audio thread
// reads.  What makes that safe is the order: a slot's page number is published
// AFTER its samples and cleared BEFORE they are overwritten, so a read either
// sees the page it asked for or sees that the slot no longer holds it.  Nothing
// tears and nothing waits.

// A held sample's page split: every position in page 0, and `i & PAGE_MASK` is
// `i` for any length a browser could hold
const HELD_BITS = 31

const bitsFor = n => {
  let bits = 0
  while (1 << bits < n) bits++

  return bits
}


// The audio in a HELD window, as a view per channel.  Nothing is copied -- these
// are the very samples the DSP reads -- so this is what the UI side keeps its
// account of what went over in (see engine/MediaResolve.sent).
//
// Null for a paged window, which is not all here by definition.
export function chansOf(desc) {
  if (!desc || desc.pageBits != HELD_BITS || !desc.length) return null

  const {data, chans, stride, length} = desc

  return Array.from({length: chans},
    (_, c) => data.subarray(c * stride, c * stride + length))
}


export default class SampleWindow {
  // `desc` is what allocate() hands back, from either side of the port
  constructor(desc) {
    const {chans, slots, pageBits, stride, length = 0, data, meta} = desc

    this.chans    = chans
    this.slots    = slots
    this.slotMask = slots - 1
    this.pageBits = pageBits
    // Arithmetic and not `1 << pageBits`: a held sample's split is 31 bits, and
    // a shift by that is negative
    this.pageMask = 2 ** pageBits - 1
    this.stride   = stride              // samples per channel in a slot
    this.slotSize = chans * stride
    this.pageLen  = Math.min(stride, 2 ** pageBits)
    this.capacity = slots * this.pageLen
    this.length   = length             // samples that are actually audio
    this.data     = data
    this.meta     = meta
    this.missAt   = 2 * slots

    this.desc = desc
  }


  // Memory for a window, and the description both threads build one from.  A
  // held sample is plain memory -- nothing else reads it -- and a paged one is
  // shared, since a worker fills it (see SampleServer).
  static allocate(chans, {length, pageSamples = 0, slots = 1, shared = false}) {
    const stride   = pageSamples || length
    const pageBits = pageSamples ? bitsFor(pageSamples) : HELD_BITS
    const floats   = slots * chans * stride
    const ints     = 2 * slots + 1

    const desc = {
      chans, slots, pageBits, stride, length: 0,
      data: shared
        ? new Float32Array(new SharedArrayBuffer(4 * floats))
        : new Float32Array(floats),
      meta: shared
        ? new Int32Array(new SharedArrayBuffer(4 * ints))
        : new Int32Array(ints),
    }

    desc.meta.fill(-1, 0, 2 * slots)
    desc.meta[2 * slots] = 0

    return desc
  }


  // A sample small enough to hold: one slot, its own length, no pages and no
  // worker.  This is what almost every sample is.
  static hold(chans, length) {
    return new SampleWindow(SampleWindow.allocate(chans, {length}))
  }


  // ...and one FILLED from decoded channels, as the descriptor both sides build
  // from.  This is what a sample short enough to keep in memory arrives as: a
  // window that is all here, which is the same thing a paged one is once its
  // pages land (see engine/MediaResolve.decode, docs/Sample_Clips.md).
  //
  // `_CHS_` channels and not the file's, mono written to both: it is what the
  // Sampler's own loader did, and a reader that has to ask how many channels a
  // window has is a reader with a branch in it.  The audio IS this memory, so
  // wrapping it in a SampleWindow copies nothing and every holder of the same
  // file can share one.  `shared` puts it where a worker can read it as it is
  // (see engine/DocFeed.js).
  static of(chans, shared = false) {
    const len = chans?.[0]?.length ?? 0
    if (!len) return null

    const desc = SampleWindow.allocate(_CHS_, {length: len, shared})

    new SampleWindow(desc).write(chans, len)
    desc.length = len

    return desc
  }


  get held()   {return this.pageBits == HELD_BITS}
  get misses() {return this.meta[this.missAt]}

  pageOf(i) {return i >>> this.pageBits}
  pageAt(p) {return p * this.pageLen}
  slotOf(p) {return p & this.slotMask}


  // Where sample `i` of channel 0 sits, or -1 where the page holding it is not
  // here.  One resolution serves both channels, which is what the record loop
  // and the interpolator below both want.
  baseOf(i) {
    const page = i >>> this.pageBits
    const slot = page & this.slotMask
    if (this.meta[slot] != page) return -1

    return slot * this.slotSize + (i & this.pageMask)
  }


  // One sample, and zero for anything that is not audio: past the end, before
  // the start, or in a page that is not here.  A hole and the end of the clip
  // read the same on purpose -- the interpolator's taps run past both, and
  // there is nothing else honest to return.
  at(ch, i) {
    if (i < 0 || this.length <= i) return 0

    const base = this.baseOf(i)
    if (base < 0) {
      this.meta[this.missAt]++

      return 0
    }

    return this.data[base + ch * this.stride]
  }


  // Interpolated, cubic Lagrange, exactly as FastResample reads a flat buffer.
  // The four taps are in one page for all but three positions in it, so the
  // page is resolved once and the boundary falls back to a tap at a time.
  sample(ch, pos) {
    const i    = Math.floor(pos)
    const frac = pos - i
    const bits = this.pageBits

    if (0 < i && i + 2 < this.length && (i - 1) >>> bits == (i + 2) >>> bits) {
      const base = this.baseOf(i)

      if (0 <= base) {
        const d  = this.data
        const at = base + ch * this.stride - 1

        return lagrange4(d[at], d[at + 1], d[at + 2], d[at + 3], frac)
      }

      this.meta[this.missAt]++

      return 0
    }

    return lagrange4(this.at(ch, i - 1), this.at(ch, i), this.at(ch, i + 1),
      this.at(ch, i + 2), frac)
  }


  // Every channel at one position, which is what a grain reads: the page and
  // the four Lagrange weights are resolved once and applied to each, where
  // calling sample() per channel redoes both.  Sixteen of those an output
  // sample is most of what the grain modes cost.
  //
  // The weights are spelled out rather than taken from lagrange4, the same way
  // BufferEngine inlines its port curve: INLINING IS the optimization, and a
  // call that fills an array would put back what it saves.  Same expressions in
  // the same order, so the two agree to the bit -- test/sampler.js holds them
  // to each other, which is what stops them drifting.
  sampleAll(pos, out) {
    const i    = Math.floor(pos)
    const frac = pos - i
    const bits = this.pageBits
    const chs  = this.chans

    if (0 < i && i + 2 < this.length && (i - 1) >>> bits == (i + 2) >>> bits) {
      const base = this.baseOf(i)

      if (0 <= base) {
        const d  = this.data
        const f1 = frac - 1
        const f2 = frac - 2
        const f3 = frac + 1

        const l0 = frac * f1   * f2 / -6
        const l1 = f3   * f1   * f2 /  2
        const l2 = f3   * frac * f2 / -2
        const l3 = f3   * frac * f1 /  6

        for (let ch = 0; ch < chs; ch++) {
          const at = base + ch * this.stride - 1

          out[ch] = d[at] * l0 + d[at + 1] * l1 + d[at + 2] * l2 + d[at + 3] * l3
        }

        return
      }

      this.meta[this.missAt]++
      out.fill(0, 0, chs)

      return
    }

    for (let ch = 0; ch < chs; ch++) out[ch] = this.sample(ch, pos)
  }


  // --- Writing ---------------------------------------------------------------
  set(ch, i, v) {
    const base = this.baseOf(i)
    if (0 <= base) this.data[base + ch * this.stride] = v
  }


  // The page holding `i`, made resident and silent.  What a record head does
  // when it crosses into fresh ground: there is nothing on disk to read for a
  // page that has not been recorded yet, and whatever the slot held before is
  // audio from somewhere else in the take.
  claim(i) {
    const page = i >>> this.pageBits
    const slot = page & this.slotMask
    if (this.meta[slot] == page) return

    const at = slot * this.slotSize

    this.meta[slot] = -1
    this.data.fill(0, at, at + this.slotSize)
    this.meta[slot] = page
  }


  // Channel data in, at `at`, claiming pages as it goes.  Used to load a held
  // sample and to prime a take with what the component was already holding.
  write(chans, len, at = 0, from = 0) {
    for (let done = 0; done < len;) {
      const i = at + done
      this.claim(i)

      const base = this.baseOf(i)
      const room = this.pageLen - (i & this.pageMask)
      const take = Math.min(room, len - done)
      if (base < 0 || take <= 0) break

      for (let c = 0; c < this.chans; c++)
        this.data.set((chans[c] ?? chans[0]).subarray(from + done,
          from + done + take), base + c * this.stride)

      done += take
    }

    if (this.length < at + len) this.length = at + len
  }


  // ...and out again, for a flush or a save.  Answers what it could read, so a
  // caller walking a long take stops where the window does.
  read(chans, len, at = 0, into = 0) {
    let done = 0

    while (done < len) {
      const i    = at + done
      const base = this.baseOf(i)
      if (base < 0) break

      const take = Math.min(this.pageLen - (i & this.pageMask), len - done)
      if (take <= 0) break

      for (let c = 0; c < chans.length; c++)
        chans[c].set(this.data.subarray(base + c * this.stride,
          base + c * this.stride + take), into + done)

      done += take
    }

    return done
  }


  // Back to holding nothing.  A held sample's memory is cleared as well as
  // forgotten: `dub` adds to what is already there, and what is there after a
  // reset has to be silence rather than the take before it.
  clear() {
    if (this.held) this.data.fill(0, 0, this.chans * this.stride)
    else this.meta.fill(-1, 0, this.slots)

    this.length = 0
    this.meta[this.missAt] = 0
  }


  // --- Residency -------------------------------------------------------------
  resident(i) {
    const page = i >>> this.pageBits

    return this.meta[page & this.slotMask] == page
  }


  // The contiguous run of resident audio around `i`, in samples.  What the
  // Sampler clamps a jittered grain or a scrubbed position into, so a read
  // outside the window is turned into the nearest one inside it rather than a
  // hole (see Sampler.pin).
  span(i) {
    const here = i >>> this.pageBits
    if (this.meta[here & this.slotMask] != here) return {from: 0, to: 0}

    let a = here
    let b = here

    while (0 < a && this.meta[(a - 1) & this.slotMask] == a - 1) a--
    while (this.meta[(b + 1) & this.slotMask] == b + 1) b++

    return {from: this.pageAt(a),
      to: Math.min(this.length, this.pageAt(b + 1))}
  }


  // Ask for the pages covering [from, to).  Idempotent and per slot, so there
  // is no queue to overflow and a page still wanted stays wanted -- the worker
  // reads this and nothing is sent (see SampleServer).
  //
  // `keep` is audio that is not on disk yet: a take being recorded lives in
  // this window until the flusher has been past it, so a slot holding one of
  // those pages is not somewhere to read anything into (see Sampler.record).
  want(from, to, keep = Infinity) {
    const last = this.pageOf(Math.max(0, Math.min(to, this.length) - 1))
    const safe = keep == Infinity ? Infinity : this.pageOf(Math.max(0, keep))

    for (let p = this.pageOf(Math.max(0, from)); p <= last; p++) {
      const slot = p & this.slotMask
      const held = this.meta[slot]

      if (held != p && held < safe) this.meta[this.slots + slot] = p
    }
  }


  // Whether [from, to) fits without one page evicting another, which is the
  // whole of the pinning guarantee: a run this long maps onto that many
  // distinct slots
  fits(from, to) {
    return this.pageOf(Math.max(0, to - 1)) - this.pageOf(Math.max(0, from)) <
      this.slots
  }


  // --- Drawing ---------------------------------------------------------------
  // The signed extreme over a run, for the envelope the UI draws (see
  // Sampler.update).  Reads what is resident and skips what is not.
  peak(ch, from, n) {
    let extreme = 0

    for (let i = 0; i < n; i++) {
      const base = this.baseOf(from + i)
      if (base < 0) continue

      const v = this.data[base + ch * this.stride]
      if (Math.abs(extreme) < Math.abs(v)) extreme = v
    }

    return extreme
  }
}
