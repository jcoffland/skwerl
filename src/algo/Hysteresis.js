// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {readLut} from './Chebyshev.js'

// Jiles-Atherton hysteresis over an ARBITRARY transfer curve.
//
// J-A models a magnetic material: the output depends on where the input has
// been, not only on where it is, so the curve opens into a loop.  The standard
// form takes the Langevin function as its anhysteretic -- the curve the material
// would follow with no memory -- because that is what a real magnet does.  Here
// the anhysteretic is whatever curve the user authored, which is the whole
// trick: the loop, the coercivity and the memory are applied to that shape
// rather than to a tape machine's.
//
// The ODE, per Chowdhury (DAFx-19, "Real-Time Physical Modelling for Analog Tape
// Machines"), with L(H/a) replaced by F(H) and Ms = a = 1 -- `drive` already
// scales what reaches the curve, so a second gain inside the model would be the
// same knob twice:
//
//   He      = H + alpha M
//   Man     = F(He)                       the authored curve
//   dM/dt   = dH/dt * [ (1-c) dM_M (Man-M) / ((1-c) dM_H k - alpha (Man-M))
//                       + c F'(He) ] / (1 - alpha c F'(He))
//
// where dM_H is the sign of dH/dt and dM_M is 1 only when the irreversible part
// is moving the same way, which is what stops the loop turning inside out.
//
// Integrated with RK4.  It is stiff: the denominators pass through zero at a
// turning point, and at 1x the solution walks off within a second.  Nothing here
// is safe below 4x oversampling, and both denominators are floored -- an
// accumulator that latches an Infinity takes the whole patch down with it (x/0
// is Infinity, not NaN, and it never comes back).

const ALPHA = 1.6e-3      // interdomain coupling; small, as for a real material
const C     = 0.7         // reversible fraction
const EPS   = 1e-9

// `coerce` 0..1 -> k, the loop's half width in input units.  Squared so the
// bottom of the dial has the resolution: the difference between a hint of memory
// and a lot of it is the part worth dialling.
//
// The FLOOR is not cosmetic.  The irreversible term's denominator is
// (1-c)k - alpha*(Man - M), so a k small enough for alpha to dominate it flips
// its sign and the solution walks off within a cycle -- measured, k = 1e-5 left
// the output eight times outside anything the curve could produce.  0.02 keeps
// the coercivity term four times the interdomain one even at the worst |Man - M|
// a transient can produce, and `_slope` floors the denominator as well.
//
// So `coerce` at 0 is a hint of memory rather than none; `hyst` at 0 is what
// bypasses the model entirely, and it does not run at all there.
export const kOf = coerce => 0.02 + coerce * coerce * 0.3


export default class Hysteresis {
  constructor() {this.reset()}


  reset() {
    this.M = 0
    this.H = 0
  }


  // dM/dt at a point.  Split out because RK4 wants it four times a sample.
  _slope(M, H, dH, k, lut, dlut) {
    const He   = H + ALPHA * M
    const man  = readLut(lut, He)
    const dman = readLut(dlut, He)
    const diff = man - M

    const dMH = dH < 0 ? -1 : 1
    // Only the irreversible part is directional.  Moving away from the
    // anhysteretic is not a thing the material does, so that term drops out.
    const dMM = (0 < dH && 0 < diff) || (dH < 0 && diff < 0) ? 1 : 0

    // The interdomain term shears the loop, and must not overwhelm the
    // coercivity term it is a correction to: past half of it the denominator
    // changes sign and the solution runs away (see kOf).
    const base = (1 - C) * dMH * k
    const lo   = Math.max(EPS, Math.abs(base) * 0.5)
    let den    = base - ALPHA * diff
    if (Math.abs(den) < lo || (den < 0) != (base < 0))
      den = base < 0 ? -lo : lo

    let scale = 1 - ALPHA * C * dman
    if (Math.abs(scale) < EPS) scale = scale < 0 ? -EPS : EPS

    return dH * ((1 - C) * dMM * diff / den + C * dman) / scale
  }


  // One sample.  `H` is where the input has got to, `T` the step in seconds,
  // `lut`/`dlut` the authored curve and its slope (see Chebyshev.derive).
  step(H, T, k, lut, dlut) {
    const H0 = this.H
    const dH = (H - H0) / T
    const Hm = (H0 + H) * 0.5
    const M  = this.M

    const k1 = this._slope(M,                H0, dH, k, lut, dlut)
    const k2 = this._slope(M + T * k1 * 0.5, Hm, dH, k, lut, dlut)
    const k3 = this._slope(M + T * k2 * 0.5, Hm, dH, k, lut, dlut)
    const k4 = this._slope(M + T * k3,       H,  dH, k, lut, dlut)

    let out = M + T * (k1 + 2 * k2 + 2 * k3 + k4) / 6

    // The backstop.  A turning point at high coercivity can still throw a step
    // that lands outside anything the curve could produce; when it does, the
    // memory is abandoned and the anhysteretic value is taken instead.  Silent
    // by design -- warning once a sample would be worse than the glitch.
    if (!Number.isFinite(out) || 8 < Math.abs(out)) out = readLut(lut, H)

    this.M = out
    this.H = H

    return out
  }
}
