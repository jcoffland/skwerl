// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FastResample     from './FastResample.js'
import {LUT, makeVector} from './util.js'

const pongLUT = new LUT(Math.sqrt)


export default class MultiDelay {
  constructor(maxDelay, taps = 3, rate = 48000) {
    this.rate    = rate                    // Sample rate
    this.taps    = taps                    // Read heads
    const len    = Math.pow(2, Math.ceil(Math.log2(maxDelay * rate)))
    this.resamp  = new FastResample(len)
    this.buf     = makeVector(_CHS_, len)  // Audio
    this.sDly    = makeVector(taps, _CHS_) // Slew-limited delay times
    this.fbkSums = new Float32Array(_CHS_) // Feedback sums
    this.lpf     = new Float32Array(_CHS_) // Feedback low-pass
    this.dc      = new Float32Array(_CHS_) // Feedback DC offset removal
    this.last    = makeVector(taps, _CHS_) // Allpass state
    this.mask    = len - 1                 // Fast wrap mask
    this.wr      = 0                       // Write head pointer
    this.first   = true
    this.invSqrTaps = 1 / Math.sqrt(this.taps)
  }


  _read(ch, tap, readPos, mode) {
    const buf = this.buf[ch]

    switch (mode) {
      case 'linear':   return this.resamp.linear   (buf, readPos)
      case 'cubic':    return this.resamp.cubic    (buf, readPos)
      case 'lagrange': return this.resamp.lagrange4(buf, readPos)

      case 'allpass': { // High-end energy preservation for feedback
        const out = this.resamp.allpass(buf, readPos, this.last[tap][ch])
        this.last[tap][ch] = out
        return out
      }

      default: throw TypeError(`Invalid delay mode ${mode}`)
    }
  }


  reset() {
    if (this.first) return

    for (let ch = 0; ch < _CHS_; ch++) {
      this.buf[ch].fill(0)
      this.fbkSums[ch] = 0

      for (let tap = 0; tap < this.taps; tap++) {
        this.last[tap][ch] = 0
        this.sDly[tap][ch] = 0
      }
    }

    this.first = true
  }


  process(inputs, outputs, delays, feedbacks, pongs = [], mode = 'cubic',
      smooth = 0.5, damp = 15000, fbFX = true, sat = 'softclip') {
    const mask = this.mask
    const wr   = this.wr

    // `smooth` limits how fast a read head may move, which is what keeps a
    // delay-time change from zippering.  `'exact'` turns that off: a head being
    // SWEPT on purpose -- reading a sawtooth of time, as a reverse head does --
    // wants the time it is given taken literally, and a one-pole chasing a ramp
    // both lags it and glides across the saw's jump instead of taking it, which
    // is audible as a chirp.  Nothing asks for it since the multi-tap Reverb was
    // retired; it is kept because it is a property of a delay line and not of
    // whatever was using it.
    if (this.smooth !== smooth) {
      this.smooth = smooth
      this.sF = smooth == 'exact' ? 1 : Math.pow(10, -2 + (smooth * -3))
    }

    if (this.damp !== damp) {
      this.damp = damp
      this.dF = 1 - Math.exp(-6.283 * (damp / this.rate))
    }

    if (this.first) {
      this.first  = false
      this.smooth = undefined
      this.sF = 1.0
    }

    for (let s = 0; s < _BLOCK_; s++) {
      const curWr = (wr + s) & mask

      // Record input, feedback and denormal protection
      for (let ch = 0; ch < _CHS_; ch++) {
        let fb = this.fbkSums[ch] * this.invSqrTaps

        // Per-sample feedback conditioning
        if (fbFX) {
          // One-pole Low Pass (Damping)
          this.lpf[ch] += (fb - this.lpf[ch]) * this.dF
          fb = this.lpf[ch]

          // Saturation
          if (sat == 'softclip') {
            fb = 1 < fb ? 1 : (fb < -1 ? -1 : fb)
            fb -= (fb * fb * fb) * 0.333

          } else if (sat == 'softsign') fb = fb / (1 + Math.abs(fb))
          else if (sat == 'tanh')
            fb *= (27 + fb * fb) / (27 + 9 * fb * fb) // approx

          // DC offset removal
          fb -= this.dc[ch]
          this.dc[ch] += fb * 0.001
        }

        this.buf[ch][curWr] = inputs[ch][s] + fb + 1e-18
        this.fbkSums[ch] = 0
      }

      // Sample-accurate tap reconstruction
      for (let tap = 0; tap < this.taps; tap++)  {
        // Initialize gains per tap
        let same = 1, cross = 0
        const tapPong = pongs[tap]

        if (tapPong) {
          same  = pongLUT.get(1 - tapPong[s])
          cross = pongLUT.get(tapPong[s])
        }

        for (let ch = 0; ch < _CHS_; ch++) {
          const target = delays[tap][ch][s] * this.rate
          const diff   = target - this.sDly[tap][ch]

          // Limit read head movement speed
          this.sDly[tap][ch] += diff * this.sF

          // Output
          const p   = curWr - this.sDly[tap][ch]
          const rd  = (Math.floor(p) & mask) + (p - Math.floor(p))
          const sig = this._read(ch, tap, rd, mode)
          outputs[tap][ch][s] = sig

          // Accumulate feedback with pong crossfade
          const fbk             = feedbacks[tap][ch][s] * sig
          this.fbkSums[ch]     += fbk * same
          this.fbkSums[ch ^ 1] += fbk * cross
        }
      }
    }

    this.wr = (wr + _BLOCK_) & mask
  }
}
