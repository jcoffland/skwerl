// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FracDelay from './FracDelay.js'
import {mappedSinLUT, onePoleCoef} from './util.js'

// Mutually coprime line lengths, in samples at 44.1kHz -- 23.8ms to 71.7ms,
// spread geometrically.  Coincident lengths would share modes and leave audible
// gaps in the modal density, which is the whole thing a network like this buys.
const LINES    = [1049, 1277, 1523, 1789, 2111, 2447, 2777, 3163]
const REF_RATE = 44100
const N        = LINES.length

// Sub-audio detune rates, one per line.  No two share a small-integer ratio.
const MOD_RATES = [0.29, 0.35, 0.42, 0.51, 0.58, 0.67, 0.77, 0.89]
const MOD_DEPTH = 24    // Samples of detune at mod = 1

// -60dB is 10^-3, so this is ln(1000): the exponent that turns a line length
// and a target T60 into the per-pass gain that reaches it
const LN1000 = 6.907755

// The loop gain ceiling.  The mixing matrix is orthonormal, so the network is
// contractive -- provably stable -- for any per-line gain below 1.
const GMAX = 0.9999

// Shelf corners.  The decay time is defined in the band between them, and the
// two shelves bend it away from there at each end.
const HF_HZ   = 3000
const BASS_HZ = 250

// Input and output sign patterns, orthogonal in each pair, so the two channels
// stay legible in the tail instead of collapsing to one decorrelated wash
const IN_L  = [1,  1,  1,  1, -1, -1, -1,  1]
const IN_R  = [1, -1,  1, -1,  1, -1,  1, -1]
const OUT_L = [1,  1, -1, -1,  1, -1, -1,  1]
const OUT_R = [1, -1, -1,  1, -1, -1,  1,  1]

const DC_COEF = 2 * Math.PI * 15 / 48000   // Input DC blocker, ~15Hz


// A feedback delay network: N delay lines whose outputs are mixed through an
// orthonormal matrix and fed back, so every line reaches every other one on
// every pass.  That is the difference from a bank of combs, which never
// interact and therefore ring on the union of their own harmonic series.
//
// One network serves both channels: it takes stereo in through one sign pattern
// pair and taps stereo out through another, which costs half of what two
// independent tanks would and decorrelates better.
export default class FDN {
  constructor(rate, maxSize) {
    const scale = rate / REF_RATE

    this.rate    = rate
    this.invRate = 1 / rate
    this.norm    = 1 / Math.sqrt(N)
    this.cHF     = onePoleCoef(HF_HZ, rate)
    this.cLow    = onePoleCoef(BASS_HZ, rate)
    this.len     = LINES.map(n => n * scale)
    this.lines   = this.len.map(l => new FracDelay(l * maxSize + MOD_DEPTH))

    this.phase = new Float32Array(N)
    this.lpH   = new Float32Array(N)   // High shelf state
    this.lsL   = new Float32Array(N)   // Low shelf state
    this.g     = new Float32Array(N)   // Per-line gain for the mid band
    this.rHF   = new Float32Array(N)   // Its high-band multiplier
    this.rLF   = new Float32Array(N)   // Its low-band multiplier
    this.v     = new Float32Array(N)   // Mixing scratch

    this.reset()
  }


  reset() {
    for (const line of this.lines) line.reset()
    this.phase.fill(0)
    this.lpH.fill(0)
    this.lsL.fill(0)
    this.dcL = this.dcR = 0
  }


  // Per-line gains from each line's own LENGTH and a target T60, so every line
  // decays at the same rate in seconds however long it is.  One shared feedback
  // cannot do that -- its short lines die while its long ones ring on.
  //
  // `damp` and `bass` are the high and low bands' SHARE of that time, so each
  // band's gain comes from its own target and the shelf depths are just the
  // ratios between them.  Deriving all three the same way is what keeps the
  // bands independent: nothing here normalizes anything, so moving the damping
  // cannot quietly lengthen the bottom end.
  //
  // Every gain is clamped under 1, which is what stops a long decay or a
  // boosted bass from running away.  At the extremes the clamp binds and the
  // decay stops lengthening rather than going unstable.
  setDecay(t60, damp, bass, size) {
    const k = LN1000 / (t60 * this.rate)

    for (let i = 0; i < N; i++) {
      const m  = this.len[i] * size
      const cl = g => GMAX < g ? GMAX : g

      const mid = cl(Math.exp(-k * m))
      const hi  = cl(Math.exp(-k * m / damp))
      const low = cl(Math.exp(-k * m / bass))

      this.g[i]   = mid
      this.rHF[i] = hi / mid
      this.rLF[i] = low / mid
    }
  }


  // `out` is a 2-element scratch for the stereo taps
  process(xL, xR, size, mod, slew, out) {
    const v     = this.v
    const cHF   = this.cHF
    const cLow  = this.cLow
    const depth = mod * MOD_DEPTH
    let oL = 0, oR = 0

    // No DC blocker in the loop, so keep DC out of it: at a gain of 0.9999 a
    // steady offset would otherwise reach ten thousand times its own size
    this.dcL += (xL - this.dcL) * DC_COEF
    this.dcR += (xR - this.dcR) * DC_COEF
    xL -= this.dcL
    xR -= this.dcR

    for (let i = 0; i < N; i++) {
      let phase = this.phase[i] + MOD_RATES[i] * this.invRate
      if (1 < phase) phase -= 1
      this.phase[i] = phase

      const delay = this.len[i] * size + mappedSinLUT.get(phase) * depth

      // Allpass-interpolated, so the only loss in the loop is the one the gains
      // below put there deliberately -- see FracDelay.readAP.  It is unity gain
      // in the steady state but recursive, so a CONTINUOUSLY MOVING head is not
      // passive and feeds the loop a little energy.  Measured at ~0.3dB/s at
      // full modulation, which every decay the controls can ask for outruns
      // comfortably -- but not a frozen one, so freeze stops the modulation.
      const y = this.lines[i].readAP(delay, slew)

      oL += y * OUT_L[i]
      oR += y * OUT_R[i]

      // Two shelves in series, each exact at its own asymptote: unity through
      // the middle, rHF above HF_HZ, rLF below BASS_HZ.  Then the loop gain.
      this.lpH[i] += (y - this.lpH[i]) * cHF
      const lpH = this.lpH[i]
      const hs  = lpH + (y - lpH) * this.rHF[i]

      this.lsL[i] += (hs - this.lsL[i]) * cLow
      const lsL = this.lsL[i]

      v[i] = (hs + (this.rLF[i] - 1) * lsL) * this.g[i]
    }

    // Orthonormal Hadamard, in place.  N log N butterflies rather than the
    // N-squared of a general matrix, and it mixes every line into every other.
    for (let span = 1; span < N; span <<= 1)
      for (let i = 0; i < N; i += span << 1)
        for (let j = i; j < i + span; j++) {
          const a = v[j], b = v[j + span]
          v[j]        = a + b
          v[j + span] = a - b
        }

    for (let i = 0; i < N; i++)
      this.lines[i].write(v[i] * this.norm + xL * IN_L[i] + xR * IN_R[i])

    out[0] = oL * this.norm
    out[1] = oR * this.norm
  }
}
