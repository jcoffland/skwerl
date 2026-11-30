// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FastResample from '../algo/FastResample.js'
import {LUT}        from '../algo/util.js'


export default class PitchShift {
  constructor(size, heads) {
    this.resamp  = new FastResample(size)
    this.heads   = heads
    this.spacing = size / this.heads
    this.scale   = 2 / this.heads
    this.buf     = new Float32Array(size)
    this.ptr     = 0
    this.phase   = 0

    // Hann window
    this.window = new LUT(
      x => 0.5 * (1 - Math.cos(x / size * 2 * Math.PI)), 0, size)
  }


  reset() {
    this.buf.fill(0)
    this.ptr   = 0
    this.phase = 0
  }


  process(input, output, pitch) {
    const size = this.resamp.size
    const mask = this.resamp.mask

    for (let s = 0; s < _BLOCK_; s++) {
      this.buf[this.ptr] = input[s]

      // Sum heads
      let out = 0
      for (let h = 0; h < this.heads; h++) {
        let phase = this.phase + h * this.spacing
        if (size <= phase) phase -= size

        let ptr = this.ptr - phase + size
        if (size <= ptr) ptr -= size

        const win  = this.window.get(phase)
        const samp = this.resamp.cubic(this.buf, ptr)
        out       += samp * win
      }

      output[s] = out * this.scale

      // Calculate playback rate from semitones relative to write head rate
      const rate = 1 - Math.pow(2, pitch[s] / 12)

      // Phase moves at the speed of the pitch shift difference
      this.phase += rate + size
      while (size <= this.phase) this.phase -= size
      this.ptr = (this.ptr + 1) & mask
    }
  }
}