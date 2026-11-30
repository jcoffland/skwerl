// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Band-limited steps, blip_buf's method.  A level that changes at a fractional
// sample time is written as a windowed-sinc IMPULSE of the change into a delta
// buffer, and the output is the running sum of the deltas -- so any staircase
// comes out band-limited with nothing known about the waveform it belongs to.
//
// Latency is HALF - 1 samples.

const HALF   = 16       // taps either side of a step
const TAPS   = 2 * HALF
const PHASES = 64       // kernel offsets per sample, interpolated between
const CUT    = 0.42     // cutoff, of the sample rate: the stopband starts at 0.5
const BETA   = 9        // Kaiser window, ~90dB


function bessel0(x) {
  let sum = 1, term = 1

  for (let k = 1; k < 32; k++) {
    term *= (x / (2 * k)) ** 2
    sum  += term
  }

  return sum
}


// One row per phase, PHASES + 1 rows so the last can be interpolated toward.
// Each row sums to 1, so a step lands at exactly its height and the running
// sum does not drift.
const KERNEL = (() => {
  const k    = new Float64Array((PHASES + 1) * TAPS)
  const norm = bessel0(BETA)

  for (let p = 0; p <= PHASES; p++) {
    const row = k.subarray(p * TAPS, (p + 1) * TAPS)
    let sum = 0

    for (let i = 0; i < TAPS; i++) {
      const x = i - HALF + 1 - p / PHASES   // from the step, in samples
      const r = x / HALF
      const w = bessel0(BETA * Math.sqrt(Math.max(0, 1 - r * r))) / norm
      const a = 2 * Math.PI * CUT * x
      row[i] = (x ? Math.sin(a) / a : 1) * w
      sum += row[i]
    }

    for (let i = 0; i < TAPS; i++) row[i] /= sum
  }

  return k
})()


export default class Blip {
  constructor(n) {
    this.buf = Array.from({length: n}, () => new Float64Array(_BLOCK_ + TAPS))
    this.sum = new Float64Array(n)
  }


  // A change of `delta` at `t` samples into the block, 0 <= t < _BLOCK_
  add(vo, t, delta) {
    const i   = Math.floor(t)
    const ph  = (t - i) * PHASES
    const p   = Math.floor(ph)
    const f   = ph - p
    const a   = p * TAPS
    const b   = a + TAPS
    const buf = this.buf[vo]

    for (let k = 0; k < TAPS; k++)
      buf[i + k] += delta * (KERNEL[a + k] + f * (KERNEL[b + k] - KERNEL[a + k]))
  }


  // The block's output into `out`, then the buffer moved on a block
  read(vo, out) {
    const buf = this.buf[vo]
    let sum = this.sum[vo]

    for (let s = 0; s < _BLOCK_; s++) out[s] = sum += buf[s]

    this.sum[vo] = sum
    buf.copyWithin(0, _BLOCK_)
    buf.fill(0, TAPS)
  }
}
