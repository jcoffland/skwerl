// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FFT from './FFT.js'

// Streaming YIN pitch tracker: a fractional period, a frequency and a
// confidence, updated every `hop` samples from a sliding `frame`.
//
// The difference function is computed exactly -- linear autocorrelation by
// FFT (the frame zero-padded so nothing wraps) plus prefix-sum energies --
// rather than from r(0) alone, which assumes the energy is stationary and
// bends the minima on any fade.  The CMNDF normalization and the
// absolute-threshold pick are YIN's: the SMALLEST lag under the threshold,
// not the deepest, which is what keeps a strong second harmonic from reading
// as the octave below.  Parabolic interpolation refines the lag well under a
// cent; a median of three estimates eats single-frame glitches.
//
// The estimate is centred frame/2 behind the last pushed sample.  PSOLA's
// output lags its input by 2*maxPeriod, so a tracker feeding it (AutoTune)
// runs slightly ahead of the audio it corrects.
export default class PitchTracker {
  constructor(rate, minFreq = 60, maxFreq = 1200, frame = 2048, hop = 256) {
    this.rate  = rate
    this.frame = frame
    this.hop   = hop
    this.setRange(minFreq, maxFreq)

    // Room for the largest lag the caller will ever ask for: the CONSTRUCTOR's
    // floor, not the range ports' -- it sizes the FFT, and a floor of 60
    // instead of 20 halves it.  setRange below the floor clamps.
    this.topP  = Math.min(frame - 1, Math.ceil(rate / minFreq))
    const size = 1 << Math.ceil(Math.log2(frame + this.topP))
    this.fft   = new FFT(size)

    this.buf  = new Float32Array(frame)
    this.cum  = new Float64Array(frame + 1)   // prefix energies
    this.d    = new Float32Array(this.topP + 1)
    this.hist = new Float32Array(3)           // last raw periods, for median

    this.threshold = 0.15   // YIN pick
    // Voicing is a Schmitt trigger: strict to enter, lenient to stay.  A
    // single threshold flaps on busy material -- the estimate hovers right
    // at it -- and every flap swaps the shifted and unshifted streams
    // downstream.  Praat's Viterbi transition costs hold voicing through
    // the same passages; this is the streaming equivalent.
    this.voiced    = 0.35   // CMNDF ceiling to BECOME voiced
    this.stay      = 0.6    // CMNDF ceiling to REMAIN voiced
    this.floor     = 1e-4   // RMS below this is silence

    this.reset()
  }


  setRange(minFreq, maxFreq) {
    this.minP = Math.max(2, Math.floor(this.rate / maxFreq))
    this.maxP = Math.ceil(this.rate / minFreq)
  }


  reset() {
    this.fill   = 0
    this.period = 0
    this.freq   = 0
    this.conf   = 0
    this.hist.fill(0)
    this.histAt = 0
    this.buf.fill(0)
  }


  // Feed samples; the estimate updates each time `hop` more have arrived
  push(input) {
    for (let s = 0; s < input.length; s++) {
      this.buf[this.fill++] = input[s]

      if (this.frame <= this.fill) {
        this._analyze()
        this.buf.copyWithin(0, this.hop)
        this.fill = this.frame - this.hop
      }
    }
  }


  _analyze() {
    const buf  = this.buf
    const n    = this.frame
    const minP = this.minP
    const maxP = Math.min(this.maxP, this.topP)
    const d    = this.d
    const cum  = this.cum

    for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + buf[i] * buf[i]

    // Silence: no pitch, and no FFT spent finding that out
    if (cum[n] < n * this.floor * this.floor) return this._emit(0, 0)

    const r = this.fft.getAutocorrelation(buf)

    // d(tau) = |x[0..n-1-tau]|^2 + |x[tau..n-1]|^2 - 2 r(tau), then CMNDF
    d[0] = 1
    let run = 0
    for (let tau = 1; tau <= maxP; tau++) {
      const dt = Math.max(0, cum[n - tau] + cum[n] - cum[tau] - 2 * r[tau])
      run += dt
      d[tau] = run ? dt * tau / run : 1
    }

    // Smallest local minimum under the threshold, else the deepest lag
    let pick = 0
    for (let tau = minP; tau < maxP; tau++)
      if (d[tau] < this.threshold && d[tau] <= d[tau - 1] && d[tau] <= d[tau + 1]) {
        pick = tau
        break
      }

    if (!pick) {
      let best = Infinity
      for (let tau = minP; tau < maxP; tau++)
        if (d[tau] < best) {best = d[tau]; pick = tau}
    }

    if ((this.period ? this.stay : this.voiced) < d[pick])
      return this._emit(0, 0)

    // Parabolic refine, well under a cent on a steady tone
    const s0  = d[pick - 1], s1 = d[pick], s2 = d[pick + 1]
    const den = s0 - 2 * s1 + s2
    const per = pick + (den ? 0.5 * (s0 - s2) / den : 0)

    this._emit(per, Math.max(0, Math.min(1, 1 - s1)))
  }


  // Median of the last three raw periods: one bad frame changes nothing
  _emit(per, conf) {
    if (!per) {
      this.period = 0
      this.freq   = 0
      this.conf   = 0
      return
    }

    this.hist[this.histAt] = per
    this.histAt = (this.histAt + 1) % 3

    const [a, b, c] = this.hist
    const med = a < b ? (b < c ? b : (a < c ? c : a))
                      : (a < c ? a : (b < c ? c : b))

    // Until the history fills, the newest estimate is the estimate
    this.period = med || per
    this.freq   = this.rate / this.period
    this.conf   = conf
  }
}
