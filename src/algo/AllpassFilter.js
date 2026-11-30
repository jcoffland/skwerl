// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {LUT} from './util.js'


export default class AllpassFilter {
  constructor(stages = 1, octaveMode = true, sampleRate = 48000) {
    this.stages = stages
    this.last   = new Float32Array(stages).fill(0)

    // Configure LUT based on mode
    // Octave: 4  to 15 (~16Hz to 32kHz)
    // Freq:   20 to 20000 Hz
    const min = octaveMode ? 4 : 20
    const max = octaveMode ? 15 : 20000

    // Held below Nyquist: past it the tangent wraps sign, the coefficient
    // leaves the unit disc and the pole with it -- the filter then diverges to
    // Infinity, and Inf - Inf is the NaN that halts the bus.  Clamped here
    // rather than in `max` so the table's grid, and every coefficient below
    // Nyquist, is unchanged; above it the response saturates.
    const nyquist = sampleRate * 0.49

    this.aLUT = new LUT((val) => {
      const f    = octaveMode ? Math.pow(2, val) : val
      const freq = f < nyquist ? f : nyquist
      const tan  = Math.tan((Math.PI * freq) / sampleRate)

      return (tan - 1) / (tan + 1)
    }, min, max)
  }


  // @param val is either octave or frequency, single value or an array
  next(x, val) {
    const isArray = Array.isArray(val)
    if (isArray & val.length != this.stages)
      throw TypeError(`Allpass freq array must match stages=${this.stages}`)

    let a = isArray ? 0 : this.aLUT.get(val)

    for (let stage = 0; stage < this.stages; stage++) {
      if (isArray) a = this.aLUT.get(val[stage])
      const out = (a * x) + this.last[stage]
      this.last[stage] = x - (a * out)
      x = out
    }

    return x
  }
}
