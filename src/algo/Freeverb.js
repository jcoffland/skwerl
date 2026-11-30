// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import CombLP           from './CombLP.js'
import SchroederAllpass from './SchroederAllpass.js'
import {mappedSinLUT}   from './util.js'

// Freeverb's tunings, in samples at 44.1kHz.  Mutually prime lengths are what
// stop the eight combs sharing modes and ringing on one pitch.
const COMBS    = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
const APS      = [556, 441, 341, 225]
const REF_RATE = 44100

// Every length in the right channel is offset by the spread, so the stereo
// image is the two tanks detuned against each other.  Freeverb fixes this at
// 23 samples; here it is a control, hence a maximum to allocate for.
export const MAX_SPREAD = 64
export const REF_SPREAD = 23

// Sub-audio rates for the per-comb detune, in Hz.  No two share a small-integer
// ratio, so the eight never line up and the ring never reassembles.
const MOD_RATES = [0.31, 0.38, 0.45, 0.53, 0.61, 0.70, 0.80, 0.91]
const MOD_DEPTH = 8   // Samples of detune at mod = 1


// One channel of a Freeverb tank: eight filtered-feedback combs in parallel
// into four allpasses in series.  Everything but the damping is per-sample, so
// the geometry can be swept while it runs.
export default class Freeverb {
  constructor(rate, side, maxSize) {
    const scale = rate / REF_RATE
    const alloc = len => (len + MAX_SPREAD * scale) * maxSize + MOD_DEPTH

    this.side    = side                       // Spread multiplier, 0 or 1
    this.scale   = scale
    this.invRate = 1 / rate
    this.combLen = COMBS.map(n => n * scale)
    this.apLen   = APS.map(n => n * scale)

    this.combs = this.combLen.map(len => new CombLP(alloc(len)))
    this.aps   = this.apLen.map(len => new SchroederAllpass(alloc(len)))
    this.phase = new Float32Array(COMBS.length)
  }


  reset() {
    for (const comb of this.combs) comb.reset()
    for (const ap   of this.aps)   ap.reset()
    this.phase.fill(0)
  }


  // `spread` is in samples at the reference rate, `damp` a low-pass
  // coefficient, `mod` and `size` normalized, `slew` the delay-time one-pole
  process(x, size, fb, damp, g, mod, spread, slew) {
    const off   = spread * this.side * this.scale
    const depth = mod * MOD_DEPTH
    let sum     = 0

    for (let i = 0; i < this.combs.length; i++) {
      let phase = this.phase[i] + MOD_RATES[i] * this.invRate
      if (1 < phase) phase -= 1
      this.phase[i] = phase

      const delay = (this.combLen[i] + off) * size +
        mappedSinLUT.get(phase) * depth

      sum += this.combs[i].process(x, delay, fb, damp, slew)
    }

    for (let i = 0; i < this.aps.length; i++)
      sum = this.aps[i].freeverb(sum, (this.apLen[i] + off) * size, g, slew)

    return sum
  }
}
