// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FracDelay from './FracDelay.js'

// Four is enough to bend the top of the band without the phase delay eating a
// short loop: at the strongest setting the cascade holds the wave up by about
// eight samples, a third of a 2kHz string's whole round trip.
export const STAGES = 4

// The allpass interpolator is not passive while the read head is moving (see
// FDNReverb), and a string's round-trip gain sits far closer to 1 than a
// reverb's, so a swept delay feeds the loop.  Nothing reaches this at rest; it
// is here so a bend or a vibrato cannot run away.
const CLAMP = 8

// Envelope one-pole, ~20ms at 48k.  Read for the tension modulation and for
// saying whether the string is still sounding.
const ENV = 1e-3


// One polarization of a string: a delay line closed through a loss one-pole and
// a cascade of first-order allpasses.  The allpasses are the string's
// stiffness -- they hold the bottom of the band up more than the top, so the
// partials come out stretched the way a steel string's are -- and they cost
// loop phase delay, which `loopDelay` is here to give back.
export default class StringLoop extends FracDelay {
  constructor(maxDelay) {
    super(maxDelay)
    this.aps = new Float32Array(STAGES)
  }


  reset() {
    super.reset()             // Runs from FracDelay's constructor, before `aps`
    this.lp  = 0
    this.env = 0
    this.out = 0
    if (this.aps) this.aps.fill(0)
  }


  // Reads the loop and takes its losses, returning what wants to go back in.
  // The caller writes -- two coupled polarizations have to MIX their returns
  // before either is written, and mixing them through a rotation is the only
  // way the pair provably cannot make energy.  What the bridge hears is left in
  // `out`: the wave arriving, not the one written back.
  //
  // `gain` is the round-trip loss the decay time asks for, `damp` the loss
  // one-pole's coefficient (1 being no damping at all) and `disp` the
  // dispersion coefficient, negative to stretch the partials.
  step(delay, gain, damp, disp, slew) {
    const y = this.out = this.readAP(delay, slew)

    this.lp += (y - this.lp) * damp
    let v = this.lp * gain

    const aps = this.aps
    for (let i = 0; i < STAGES; i++) {
      const o = disp * v + aps[i]
      aps[i]  = v - disp * o
      v       = o
    }

    this.env += (Math.abs(y) - this.env) * ENV

    if (v < -CLAMP) return -CLAMP
    return CLAMP < v ? CLAMP : v
  }
}


// The loop's own phase delay at `w` radians per sample, in samples.  The delay
// line has to be shortened by exactly this or the string plays flat: at
// dispersion 0 the cascade is still four whole samples of delay.  Phase delay
// rather than group delay, because what tunes a string is the round trip at its
// fundamental.
export function loopDelay(w, damp, disp) {
  const c = Math.cos(w)
  const s = Math.sin(w)
  const p = 1 - damp

  const lp = Math.atan2(p * s, 1 - p * c) / w
  const ap = (Math.atan2(-s, disp + c) -
    Math.atan2(-disp * s, 1 + disp * c)) / -w

  return lp + STAGES * ap
}
