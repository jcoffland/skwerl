// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export const isPowerOfTwo = n => 0 < n && (n & (n - 1)) === 0
export const nextPowerOf2 = n => (2 ** Math.ceil(Math.log2(n))) | 0


// Base64 codecs.  Hand rolled because atob/btoa are not defined in an
// AudioWorklet scope, where binary component data has to be decoded.
const B64  = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' +
  '0123456789+/'
const UNB64 = (() => {
  const t = new Uint8Array(128)
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i
  return t
})()


export const bytesToBase64 = bytes => {
  let s = ''
  let i = 0

  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]
  }

  const rem = bytes.length - i
  if (rem == 1) {
    const n = bytes[i] << 16
    s += B64[n >> 18] + B64[(n >> 12) & 63] + '=='

  } else if (rem == 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '='
  }

  return s
}


export const base64ToBytes = b64 => {
  let len = b64.length
  while (len && b64[len - 1] == '=') len--

  const out = new Uint8Array((len * 3) >> 2)
  let o     = 0

  for (let i = 0; i < len;) {
    const a = UNB64[b64.charCodeAt(i++)]
    const b = UNB64[b64.charCodeAt(i++)]
    const c = i < len ? UNB64[b64.charCodeAt(i++)] : 0
    const d = i < len ? UNB64[b64.charCodeAt(i++)] : 0
    const n = (a << 18) | (b << 12) | (c << 6) | d

    out[o++] = n >> 16
    if (o < out.length) out[o++] = (n >> 8) & 255
    if (o < out.length) out[o++] = n & 255
  }

  return out
}

// A function sampled into a table and read back with linear interpolation.
//
// It lives here rather than in a file of its own because the two halves need
// each other -- a LUT wants `isPowerOfTwo`, and the conversions below are built
// on LUTs -- so as separate modules they imported in a circle.  That worked
// only while the bundler happened to reach util.js first: entering through
// LUT.js instead left `LUT` in its temporal dead zone when `dbLUT` was built,
// which is a ReferenceError at load.
export class LUT {
  constructor(fn, min = 0, max = 1, size = 1024) {
    if (!isPowerOfTwo(size))
      throw TypeError(`LUT size ${size} is not a power of 2`)
    this.size = size
    this.min  = min
    this.max  = max

    this.lut  = new Float32Array(size + 1)
    this.r    = size / (max - min)
    this.mask = size - 1

    for (let i = 0; i <= this.size; i++)
      this.lut[i] = fn(i / this.r + min)
  }


  get(x) {
    const clamped = x < this.min ? this.min : (this.max < x ? this.max : x)
    const p       = this.r * (clamped - this.min)
    const i       = p | 0 // Fast floor
    const frac    = p - i
    const s0      = this.lut[i]
    const s1      = this.lut[i + 1] || s0

    return s0 + frac * (s1 - s0)
  }
}


// The same idea in f64, for a table the caller reads itself.  `LUT` holds f32
// and rounds on the way in, which is not enough for a function steep over its
// range -- tan at the top of the audio band, where an f32 entry costs more than
// the interpolation does (see algo/SVF.js).  One entry past the end, so the top
// of the range interpolates in bounds.
export function f64Table(fn, top, n) {
  const t = new Float64Array(n + 2)
  for (let i = 0; i < t.length; i++) t[i] = fn(i * top / n)
  return t
}


const dbLUT = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 60)
export const dbToLevel = db => dbLUT.get(db)


const levelLUT = new LUT(x => x <= 0.001 ? -60 : 20 * Math.log10(x), 0, 1)
export const levelToDB = level => levelLUT.get(level)


const rate = globalThis.sampleRate ?? 48000
const rConst = Math.exp(-1 / (0.01 * rate)) // 10ms smoothing time
export const smooth = (value, target, r = rConst, min = 0.01) => {
  if (Math.abs(target - value) < min) return target
  return value * r + target * (1 - r)
}


// A `bank` input: [0, 1] across `n` banks, each an equal 1/n of it.  Read once
// a block, at its last sample, so a note starting mid-block plays its own bank.
// Unwired, the bank on show plays.
export const bankOf = (v, n) => 0 < v ? Math.min(n - 1, Math.floor(v * n)) : 0

export const bankAt = (input, vo, n, shown) =>
  input?.connected ? bankOf(input[vo][_BLOCK_ - 1], n) : shown


// One-pole low-pass coefficient for a cutoff in Hz.  1 is no filtering at all,
// which the exponential never quite reaches, so a port's maximum has to be
// mapped to it by the caller if that maximum is meant to be transparent.
export const onePoleCoef = (fc, rate) => 1 - Math.exp(-2 * Math.PI * fc / rate)


export const sinLUT = new LUT(Math.sin, 0, 2 * Math.PI)
export const cosLUT = new LUT(Math.cos, 0, 2 * Math.PI)


const invTwoPi = 1 / (2 * Math.PI)
export const mappedSinLUT = new LUT(x => Math.sin(x * 2 * Math.PI), 0, 1)
export const mappedCosLUT = new LUT(x => Math.cos(x * 2 * Math.PI), 0, 1)


export const fastSin = x => {
  x *= invTwoPi
  x -= Math.floor(x)
  return mappedSinLUT.get(x)
}

export const fastCos = x => {
  x *= invTwoPi
  x -= Math.floor(x)
  return mappedCosLUT.get(x)
}


export const makeVector = (...args) => {
  if (args.length == 1) return new Float32Array(args[0])
  return Array.from({length: args[0]}, () => makeVector(...args.slice(1)))
}


const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)

// Halving the exponent in place lands within 3.5%, which is fine for a spectrum
// display but not for anything that scales a signal.  One Newton step brings it
// to 0.064% and it is still ~1.5x Math.sqrt once inlined.
export const fastSqrt = x => {
  f32[0] = x
  u32[0] = (u32[0] >> 1) + 0x1fbb4000  // approximate
  const y = f32[0]
  return 0.5 * (y + x / y)             // one Newton iteration to refine
}
