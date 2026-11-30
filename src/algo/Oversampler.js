// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Polyphase halfband oversampling, 1x to 16x, as a cascade of 2x stages.
//
// A waveshaper puts harmonics well past Nyquist and everything that does not fit
// folds back as inharmonic aliasing -- the difference between a distortion that
// sounds like a circuit and one that sounds like a bug.  Running the curve at a
// multiple of the rate and filtering on the way back is the cure.
//
// A halfband filter is the cheap way to do it: its -6dB point sits exactly at
// the base Nyquist, and every second tap is zero, so half the multiplies are not
// performed at all.  Better still, the only nonzero EVEN tap is the centre, so
// one output phase of an interpolator is a pure delay -- a 2x stage costs 2m
// multiplies per input sample and nothing more.
//
// N = 4m+1 is what makes that true (it puts the centre tap on an even index) and
// it also keeps the group delay a whole number of INPUT samples at every factor,
// so a dry path can be delayed to match with no fractional interpolator.  Hence
// the tap counts below, and hence `latency`.
//
// Later stages are shorter.  A stage's transition band is a fixed fraction of
// its OWN rate, so the further up the cascade it sits the wider that band is in
// terms of the signal -- the first doubling is the only one that has to be
// sharp.  33/17/17/17 is chosen so the total delay comes out whole at 2x, 4x,
// 8x and 16x alike.
//
// The scratch buffers are shared per block size rather than held per instance.
// One of these is needed for every voice and channel a component runs, and at
// 16x the ping-pong pair alone is 4KB -- per instance that is a megabyte of
// scratch for a patch with one distortion in it.  Nothing here re-enters, so
// there is no allocation in the audio path either way.

export const FACTORS = [1, 2, 4, 8, 16]

const TAPS  = [33, 17, 17, 17]      // innermost doubling first
const BETA  = 8                     // Kaiser; ~-70dB stopband at 33 taps
const MAX   = 16


// Modified Bessel I0, for the Kaiser window.  The series converges fast for the
// betas a window uses; 32 terms is far past what single precision can hold.
function i0(x) {
  const q = x * x / 4
  let s = 1
  let t = 1

  for (let k = 1; k < 32; k++) {
    t *= q / (k * k)
    s += t
  }

  return s
}


// A halfband lowpass: a windowed sinc at half the rate, so every tap an even
// distance from the centre lands on a zero of the sinc.
//
// The two halfband constraints are ENFORCED rather than hoped for -- a window
// perturbs both.  The centre tap is exactly 1/2 and the odd taps sum to 1/2, so
// DC comes through at unity and the even output phase is exactly a delay.
function halfband(N) {
  const c = (N - 1) / 2
  const h = new Float32Array(N)
  const d = i0(BETA)

  for (let n = 0; n < N; n++) {
    const u = (n - c) / 2
    const s = u ? Math.sin(Math.PI * u) / (Math.PI * u) : 1
    const r = 2 * n / (N - 1) - 1
    h[n] = s * i0(BETA * Math.sqrt(Math.max(0, 1 - r * r))) / d
  }

  let odd = 0
  for (let n = 1; n < N; n += 2) odd += h[n]
  for (let n = 1; n < N; n += 2) h[n] *= 0.5 / odd
  h[c] = 0.5

  return h
}


// The taps and the geometry of one doubling, shared by every stage of that
// length: the coefficients are constant, so building them once is the whole
// point of caching them here.
const KERNELS = new Map()

function kernelFor(N) {
  let k = KERNELS.get(N)
  if (k) return k

  const h = halfband(N)
  const m = (N - 1) / 4            // group delay, in the slower rate's samples
  const odd = new Float32Array(2 * m)
  for (let j = 0; j < 2 * m; j++) odd[j] = h[2 * j + 1]

  k = {m, odd, taps: 2 * m}
  KERNELS.set(N, k)

  return k
}


// The ping-pong pair and the per-stage prefix buffers, per block size.  Scratch
// for one call and never read across one, so every instance uses the same set.
const SCRATCH = new Map()

function scratchFor(block) {
  let s = SCRATCH.get(block)
  if (s) return s

  s = {a: new Float32Array(block * MAX), b: new Float32Array(block * MAX),
    up: [], dn: []}

  for (let i = 0; i < TAPS.length; i++) {
    const {m} = kernelFor(TAPS[i])
    s.up.push(new Float32Array(2 * m + block * (1 << i)))
    s.dn.push(new Float32Array(4 * m + block * (2 << i)))
  }

  SCRATCH.set(block, s)

  return s
}


// One doubling.  Holds only its history: the taps are shared and the working
// buffers are scratch.
class Stage {
  constructor(N, index, scratch) {
    const k     = kernelFor(N)
    this.k      = k
    this.wUp    = scratch.up[index]
    this.wDn    = scratch.dn[index]
    this.hist   = new Float32Array(2 * k.m)   // the slower rate's tail
    this.histD  = new Float32Array(4 * k.m)   // ...and the faster rate's
  }


  clear() {
    this.hist.fill(0)
    this.histD.fill(0)
  }


  // n input samples in `inp` -> 2n in `out`.  The even phase is the delay; the
  // odd phase is the dot product, doubled for the zeros that were inserted.
  up(inp, n, out) {
    const {m, odd, taps} = this.k
    const P = 2 * m
    const w = this.wUp
    const h = this.hist

    for (let j = 0; j < P; j++) w[j] = h[j]
    for (let i = 0; i < n; i++) w[P + i] = inp[i]

    for (let i = 0; i < n; i++) {
      const at = P + i
      let s = 0

      for (let j = 0; j < taps; j++) s += odd[j] * w[at - j]

      out[2 * i]     = w[at - m]
      out[2 * i + 1] = 2 * s
    }

    for (let j = 0; j < P; j++) h[j] = w[n + j]
  }


  // 2n samples in `inp` -> n in `out`.  The transpose of the above: the even
  // subsequence is the delay branch at half a tap's weight, the odd one is the
  // dot product.
  down(inp, n, out) {
    const {m, odd, taps} = this.k
    const Q = 4 * m
    const w = this.wDn
    const h = this.histD
    const n2 = 2 * n

    for (let j = 0; j < Q; j++) w[j] = h[j]
    for (let i = 0; i < n2; i++) w[Q + i] = inp[i]

    for (let i = 0; i < n; i++) {
      const at = Q + 2 * i
      let s = 0.5 * w[at - 2 * m]

      for (let j = 0; j < taps; j++) s += odd[j] * w[at - 2 * j - 1]

      out[i] = s
    }

    for (let j = 0; j < Q; j++) h[j] = w[n2 + j]
  }
}


export default class Oversampler {
  constructor(block, max = MAX) {
    this.block   = block
    this.scratch = scratchFor(block)
    this.stages  = []

    for (let i = 0; i < TAPS.length && (1 << (i + 1)) <= max; i++)
      this.stages.push(new Stage(TAPS[i], i, this.scratch))

    this.set(1)
  }


  // How many doublings a factor asks for, and what that costs in delay.  Read
  // once per block by the caller; nothing is allocated by a change.
  set(factor) {
    const n = Math.max(0, Math.min(this.stages.length,
      Math.round(Math.log2(Math.max(1, factor)))))

    if (n == this.depth) return

    // A stage always runs between the same two rates whatever the factor, so
    // the ones below the change are still continuous and are left alone.  From
    // there up, a stage either just came into play holding a tail as old as
    // however long it was out, or is about to -- so those are dropped.
    for (let i = Math.min(n, this.depth ?? 0); i < this.stages.length; i++)
      this.stages[i].clear()

    this.depth  = n
    this.factor = 1 << n

    let lat = 0
    for (let i = 0; i < n; i++) lat += this.stages[i].k.m / (1 << i)
    this.latency = 2 * lat        // up and back, in input samples
  }


  // The oversampled block, for the caller to shape in place.  `buf` and `len`
  // are what to work over; `down` puts it back.
  up(inp, n) {
    const {a, b} = this.scratch
    let src = inp
    let len = n

    for (let i = 0; i < this.depth; i++) {
      const dst = i & 1 ? b : a
      this.stages[i].up(src, len, dst)
      src = dst
      len *= 2
    }

    // Factor 1: nothing ran, so the caller would be shaping the input buffer
    // itself.  One copy keeps the two cases identical for it.
    if (!this.depth) {
      for (let i = 0; i < n; i++) a[i] = inp[i]
      src = a
    }

    this.buf = src
    this.len = len

    return len
  }


  // ...and back down into `out`, n samples of it
  down(out, n) {
    let src = this.buf
    let len = this.len

    for (let i = this.depth - 1; 0 <= i; i--) {
      len >>= 1
      // The last stage writes where the caller asked; the rest ping-pong.  The
      // buffer a stage READ from is free to be written, so alternating on the
      // stage index is safe whichever one src happens to be.
      const dst = i ? (i & 1 ? this.scratch.a : this.scratch.b) : out
      this.stages[i].down(src, len, dst)
      src = dst
    }

    if (!this.depth) for (let i = 0; i < n; i++) out[i] = src[i]
  }
}
