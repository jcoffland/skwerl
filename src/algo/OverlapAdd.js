// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import CircularBuffer  from './CircularBuffer.js'


export default class OverlapAdd {
  constructor(size, window) {
    const outLen  = size * 2
    this.size     = size
    this.window   = window
    this.output   = new CircularBuffer(outLen)
    this.winAccum = new Float32Array(outLen)

    this.reset()
  }


  reset() {
    this.winAccum.fill(0)
    this.output.clear()
    this.output.buf.fill(0)
    this.output.advance(_BLOCK_ * 24) // Without this we get clicks
    this.lastHop = 0
  }


  process(frame, hop) {
    const window   = this.window.win
    const output   = this.output.buf
    const mask     = this.output.mask
    const winAccum = this.winAccum
    const winLen   = this.window.winLen
    const base     = this.output.wptr
    const clear    = winLen - this.lastHop - 1

    for (let i = 0; i < winLen; i++) {
      const idx = (base + i) & mask
      const win = window[i]

      // Clear new indices
      if (clear < i) output[idx] = winAccum[idx] = 0

      // Overlap-add
      output[idx]   += frame[i] * win
      winAccum[idx] += win * win

      // Window completed indices
      if (i < hop) {
        const winA   = winAccum[idx]
        output[idx] /= (1e-8 < winA ? winA : 1)
      }
    }

    this.lastHop = hop
    this.output.advance(hop)
  }
}