// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import pffftUrl from './pffft.wasm?url'
import {instantiate} from './pffft.js'
import {fastSqrt} from '../algo/util.js'


// FFT processor with Hanning window, overlapping buffers and dB output
// Requires pffft WASM — call FFT.attach() before constructing instances


const notes = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


export default class FFT {
  static module = null


  static async load() {
    if (!FFT.module) {
      const resp = await fetch(pffftUrl)
      FFT.module = await WebAssembly.compile(await resp.arrayBuffer())
    }

    return FFT.module
  }


  static attach(module) {FFT.module = module}


  _createWASM(size, real) {
    const wasm = instantiate(FFT.module)

    this._exports  = wasm.exports
    this._memory   = wasm.memory      // Module's own memory

    // pffft_new_setup(size, PFFFT_REAL=0)
    this._setup    = this._exports.k(size, real ? 0 : 1)
    this._inPtr    = this._exports.f(size * 4)
    this._outPtr   = this._exports.f(size * 4)
    this._workPtr  = this._exports.f(size * 4)

    this._heap     = new Float32Array(this._memory.buffer)
    const inOff    = this._inPtr  >> 2
    const outOff   = this._outPtr >> 2
    this._in       = this._heap.subarray(inOff,  inOff  + this.size)
    this._out      = this._heap.subarray(outOff, outOff + this.size)
  }


  _transform_ordered(forward) {
    // pffft_transform_ordered(setup, in, out, work, PFFFT_FORWARD=0)
    this._exports.p(this._setup, this._inPtr, this._outPtr, this._workPtr,
      forward ? 0 : 1)
  }


  constructor(
      size, hop = size / 2, smooth = 0.8, min = -100, max = 0, real = true) {
    this.size   = size
    this.hop    = hop
    this.smooth = smooth
    this.min    = min
    this.max    = max

    // What `run` subtracts instead of dividing each bin by `size`
    this.dbRef = 20 * Math.log10(size)

    this.i    = 0
    this.buf  = new Float32Array(size)
    this.real = new Float32Array(size)
    this.imag = new Float32Array(size)
    this.mag  = new Float32Array(size / 2)
    this.win  = new Float32Array(size)

    this.mag.fill(min)

    for (let i = 0; i < size; i++)
      this.win[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (size - 1)))

    this._createWASM(size, real)
  }


  destroy() {
    if (this._inPtr)   this._exports.h(this._inPtr)
    if (this._outPtr)  this._exports.h(this._outPtr)
    if (this._workPtr) this._exports.h(this._workPtr)
    if (this._setup)   this._exports.l(this._setup)
  }


  // A block at a time rather than a sample at a time: `set` is a memcpy, and the
  // window boundary is tested once instead of 128 times to find it once in 16.
  //
  // Worth 0.05% of a core on an EQ, which runs two of these -- small, and the
  // filling was never where the time went (that is `run`, below).  Kept because
  // it is bit-identical at every window, hop and block size and it is the audio
  // thread.
  add(data) {
    const size = this.size
    const len  = data.length
    let at = 0

    while (at < len) {
      const n = Math.min(size - this.i, len - at)

      // The whole input where it fits, which is what a block usually does --
      // 128 samples into a 4096 window
      if (!at && n == len) this.buf.set(data, this.i)
      else this.buf.set(data.subarray(at, at + n), this.i)

      this.i += n
      at     += n

      if (this.i < size) continue

      this.run()
      this.buf.copyWithin(0, this.hop)
      this.i = size - this.hop
    }
  }


  // From the SQUARED magnitude, which is what the bins already are: dB of a
  // square is half the dB, so `10*log10(p)` says what `20*log10(sqrt(p))` did
  // with no square root in it, and the size divisor comes out of the loop as a
  // constant term.  30% off the loop, and 0.006dB CLOSER to exact -- what it
  // drops is `fastSqrt`, whose own error was the only difference.
  //
  // This loop is two thirds of what an analysis costs (the transform is the
  // other third), so it is worth the rearranging.
  run() {
    this.fft(this.buf)

    const bins = this.size >> 1
    const smooth = this.smooth
    const keep   = 1 - smooth
    const min = this.min, max = this.max

    for (let i = 0; i < bins; i++) {
      const real = this.real[i]
      const imag = this.imag[i]
      const db   = 10 * Math.log10(real * real + imag * imag + 1e-30) - this.dbRef

      const clamp = db < min ? min : (max < db ? max : db)
      this.mag[i] = this.mag[i] * smooth + clamp * keep
    }
  }


  fft(frame, window = true) {
    const size   = this.size
    const half   = size >> 1
    const inBuf  = this._in
    const outBuf = this._out

    for (let i = 0; i < size; i++)
      inBuf[i] = (i < frame.length ? frame[i] : 0) * (window ? this.win[i] : 1)

    this._transform_ordered(true)

    // Unpack: [r0, r_N/2, r1, i1, r2, i2, ...]
    this.real[0]    = outBuf[0]
    this.imag[0]    = 0
    this.real[half] = outBuf[1]
    this.imag[half] = 0

    for (let i = 1; i < half; i++) {
      this.real[i] = outBuf[2 * i]
      this.imag[i] = outBuf[2 * i + 1]
    }

    for (let i = 1; i < half; i++) {
      this.real[size - i] =  this.real[i]
      this.imag[size - i] = -this.imag[i]
    }
  }


  ifft() {
    const size   = this.size
    const half   = size >> 1
    const inBuf  = this._in
    const outBuf = this._out

    // Pack: [r0, r_N/2, r1, i1, r2, i2, ...]
    inBuf[0] = this.real[0]
    inBuf[1] = this.real[half]

    for (let i = 1; i < half; i++) {
      inBuf[2 * i]     = this.real[i]
      inBuf[2 * i + 1] = this.imag[i]
    }

    this._transform_ordered(false)

    const scale = 1 / size

    for (let i = 0; i < size; i++)
      this.real[i] = outBuf[i] * scale

    this.imag.fill(0)
  }


  getAutocorrelation(frame) {
    this.fft(frame, false)

    const half = this.size >> 1

    for (let i = 0; i <= half; i++) {
      const real   = this.real[i]
      const imag   = this.imag[i]
      this.real[i] = real * real + imag * imag
      this.imag[i] = 0
    }

    for (let i = 1; i < half; i++) {
      this.real[this.size - i] = this.real[i]
      this.imag[this.size - i] = 0
    }

    this.ifft()

    return this.real
  }


  getRMSEnergy() {
    let s = 0
    for (let v of this.buf) s += v * v
    return fastSqrt(s / this.size)
  }


  getFreq(i, rate) {return i * rate / this.size}


  getPeak(rate, low = 0, high = rate / 2, thresh = -60) {
    let max = -1
    const l = Math.max(0, Math.floor(low * this.size / rate))
    const h = Math.min(this.size / 2 - 1, Math.floor(high * this.size / rate))

    for (let i = l; i <= h; i++)
      if (max < 0 || this.mag[max] < this.mag[i]) max = i

    if (max < 0 || this.mag[max] < thresh) return null

    if (l < max && max < h) {
      const magA = this.mag[max - 1]
      const magB = this.mag[max]
      const magC = this.mag[max + 1]
      const off  = 0.5 * (magA - magC) / (magA - 2 * magB + magC)

      return (max + off) * rate / this.size
    }

    return max * rate / this.size
  }


  getNote(hz) {
    if (!hz) return null

    let semi = 12 * (Math.log2(hz / 440)) + 69
    let midi = Math.round(semi)

    return {
      name: notes[midi % 12] + (Math.floor(midi / 12) - 1),
      midi,
      cents: Math.round((semi - midi) * 100)
    }
  }


  get bins() {return this.mag}
}
