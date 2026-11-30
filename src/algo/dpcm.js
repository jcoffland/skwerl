// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// DPCM, the NES DMC's sample format: one bit a step, LSB first, each moving a
// 7-bit level up or down by 2 and held at the ends.  A sample is 16 L + 1
// bytes, 4081 at most.  See docs/NES_Instrument.md.

import {CPU, DMC_RATES} from './apu.js'
import {bytesToBase64} from './util.js'

export const MAX_BYTES = 4081
export const START     = 64      // the level an encoding assumes it starts at

// The rate a DMC rate index plays its bits at, Hz
export const dmcHz = r => CPU / DMC_RATES[r]


// One bit onto a level, as the chip does it: no step past either end
export const stepLevel = (level, bit) =>
  bit ? (level <= 125 ? level + 2 : level) : (2 <= level ? level - 2 : level)


// `x` at rate `from` resampled to `to`, band-limited to the lower of the two:
// a windowed sinc, wider as it narrows.  `n` samples at most.
function resample(x, from, to, n) {
  const ratio = to / from
  const fc    = 0.45 * Math.min(1, ratio)     // cutoff, of the input's rate
  const half  = Math.ceil(16 / Math.min(1, ratio))
  const len   = Math.min(n, Math.floor(x.length * ratio))
  const out   = new Float32Array(len)

  for (let i = 0; i < len; i++) {
    const t = i / ratio
    const c = Math.floor(t)
    let sum = 0

    for (let k = c - half + 1; k <= c + half; k++) {
      if (k < 0 || x.length <= k) continue
      const d = t - k
      const a = 2 * Math.PI * fc * d
      const w = 0.5 + 0.5 * Math.cos(Math.PI * d / half)
      sum += x[k] * w * (d ? Math.sin(a) / (Math.PI * d) : 2 * fc)
    }

    out[i] = sum
  }

  return out
}


// Mono audio at `from` Hz as a DMC sample for rate index `rate`: resampled to
// it, its peak at the most the level can swing either side of START, and
// tracked a bit at a time.  Padded to 16 L + 1 bytes with alternating bits,
// which hold the level where it is; cut at MAX_BYTES, about a second at rate
// 15.
export function encode(x, from, rate) {
  const y = resample(x, from, dmcHz(rate), MAX_BYTES * 8)
  let peak = 0
  for (const v of y) peak = Math.max(peak, Math.abs(v))

  const scale = peak ? (START - 2) / peak : 0
  const used  = Math.ceil(y.length / 8)
  const size  = Math.min(MAX_BYTES, 16 * Math.ceil((used - 1) / 16) + 1)
  const bytes = new Uint8Array(Math.max(1, size)).fill(0x55)
  let level = START

  for (let i = 0; i < y.length && i < bytes.length * 8; i++) {
    const bit = level < START + y[i] * scale ? 1 : 0
    const b   = 1 << (i & 7)
    level = stepLevel(level, bit)
    bytes[i >> 3] = bit ? bytes[i >> 3] | b : bytes[i >> 3] & ~b
  }

  return bytes
}


// An NES Instrument preset of one DMC layer, its one sample on any note at
// the top rate, from the middle: what a `.dmc` dropped on the grid builds
export const dmcPreset = (name, bytes) => ({name, layers: [{target: 'dmc',
  bytes: bytesToBase64(new Uint8Array(bytes)), rate: 15, loop: false,
  delta: START, fx: []}]})


// The level after every bit of a sample, from `start`: what it plays, for a
// view to draw
export function levels(bytes, start = START) {
  const out = new Uint8Array(bytes.length * 8)
  let level = start

  for (let i = 0; i < out.length; i++)
    out[i] = level = stepLevel(level, (bytes[i >> 3] >> (i & 7)) & 1)

  return out
}
