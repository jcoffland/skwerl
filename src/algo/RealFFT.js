// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Iterative radix-2 complex FFT.  Exists alongside FFT.js (a pffft/WASM
// wrapper built for realtime analysis) because offline wavetable band
// limiting has to run in plain JS everywhere: in the AudioWorklet, in the UI
// and in Node (the media server), with no WASM to fetch or attach.

const cache = new Map()


export default class RealFFT {
  constructor(n) {
    this.n   = n
    this.rev = new Uint32Array(n)

    // Bit-reversal permutation
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1
      for (; j & bit; bit >>= 1) j ^= bit
      j   ^= bit
      this.rev[i] = j
    }

    this.cos = new Float64Array(n >> 1)
    this.sin = new Float64Array(n >> 1)

    for (let i = 0; i < n >> 1; i++) {
      this.cos[i] = Math.cos(-2 * Math.PI * i / n)
      this.sin[i] = Math.sin(-2 * Math.PI * i / n)
    }
  }


  static of(n) {
    let f = cache.get(n)
    if (!f) cache.set(n, f = new RealFFT(n))
    return f
  }


  // In-place transform of (re, im).  The inverse is unnormalized -- divide by
  // n yourself, or fold the scale into the spectrum (see WaveTable.build).
  transform(re, im, inverse = false) {
    const n = this.n

    for (let i = 0; i < n; i++) {
      const j = this.rev[i]
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i];     im[i] = im[j]; im[j] = t
      }
    }

    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1
      const step = n / len

      for (let i = 0; i < n; i += len)
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step]
          const s = inverse ? -this.sin[k * step] : this.sin[k * step]
          const a = i + k
          const b = a + half
          const tr = re[b] * c - im[b] * s
          const ti = re[b] * s + im[b] * c

          re[b] = re[a] - tr
          im[b] = im[a] - ti
          re[a] += tr
          im[a] += ti
        }
    }
  }
}
