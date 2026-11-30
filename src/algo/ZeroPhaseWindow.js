// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Zero-phase Hann window: shorter than FFT size, fftshifted into the FFT
// buffer so the windowed data wraps around the buffer edges with zero
// padding in the middle. Required for algorithms (e.g. PVDR) that assume
// the timeinv phase convention.
//
// Layout after apply():
//   buf[0, winLen/2)             = second half of windowed input
//   buf[winLen/2, size - winLen/2) = zeros
//   buf[size - winLen/2, size)   = first half of windowed input
//
// unapply() reverses the shift, leaving the windowed signal in
// buf[0, winLen) with center at winLen/2 (the natural Hann shape).
// The win[] array is the natural-shape Hann at [0, winLen), exposed for
// the OLA stage to use for synthesis windowing and winAccum.

export default class ZeroPhaseWindow {
  constructor(size, winLen) {
    this.size    = size
    this.winLen  = winLen
    this.win     = new Float32Array(size)
    this.scratch = new Float32Array(winLen)

    for (let i = 0; i < winLen; i++)
      this.win[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (winLen - 1)))
  }


  apply(inBuf, outBuf) {
    const win    = this.win
    const size   = this.size
    const winLen = this.winLen
    const half   = winLen >> 1

    // Window first half [0, half) -> outBuf tail [size-half, size)
    for (let i = 0; i < half; i++)
      outBuf[size - half + i] = inBuf[i] * win[i]

    // Window second half [half, winLen) -> outBuf head [0, half)
    for (let i = 0; i < half; i++)
      outBuf[i] = inBuf[half + i] * win[half + i]

    // Zero out the middle
    for (let i = half; i < size - half; i++) outBuf[i] = 0
  }


  unapply(buf) {
    const size    = this.size
    const winLen  = this.winLen
    const half    = winLen >> 1
    const scratch = this.scratch

    for (let i = 0; i < half; i++)   scratch[i + half] = buf[i]
    for (let i = 0; i < half; i++)   scratch[i]        = buf[size - half + i]
    for (let i = 0; i < winLen; i++) buf[i] = scratch[i]
  }
}
