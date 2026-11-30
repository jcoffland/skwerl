// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FracDelay  from './FracDelay.js'
import StringLoop from './StringLoop.js'

const MIN = 3      // Shortest either section may be -- FracDelay's own floor

// The friction falls as 1/v past the break-away velocity, with NO floor under
// it, because it has to approach zero.  A floor turns the whole junction into a
// soft saturator -- with one, the coefficient was still 0.65 at twenty times
// the break-away velocity, and a bow that never lets go cannot make Helmholtz
// motion.  Measured, that floor cost 26 dB and every harmonic above the second.
//
// The exponent is 1 rather than 2 or 3 on measurement: over a grid of six
// break-away velocities it gave the widest span of tone from the force control
// and the best tuning, 1.2 cents worst across six pitches, and it is also the
// cheapest -- one divide.
const mu = (a, vc) => a <= vc ? 1 : vc / a


// A bowed string: two delay lines meeting at the bow, one carrying the round
// trip to the bridge and one the round trip to the nut, with a friction curve
// where they meet.  The bow needs the string's velocity AT THE BOW, which is
// the sum of the two waves arriving there -- that is why a plucked string's
// single folded loop cannot be bowed at all, and why this is its own class
// rather than a mode of StringLoop.
//
// The bridge line carries the string's losses, StringLoop's loss one-pole and
// dispersion cascade, applied once per round trip.  What comes out of it is
// what the bridge hears.
export default class BowedString {
  constructor(maxDelay) {
    this.bridge = new StringLoop(maxDelay)
    this.neck   = new FracDelay(maxDelay)
  }


  reset() {
    this.bridge.reset()
    this.neck.reset()
  }


  get env() {return this.bridge.env}


  // Reads both rails and takes the string's losses, leaving what arrives at the
  // bow in `bRefl` and `nRefl`, and what the bridge HEARS in `arr`.
  //
  // Returns the reflection, which is what a shared bridge has to be summed
  // from -- not `arr`.  The two differ by the loss filter and the dispersion,
  // and it matters: a junction that subtracts a share of the summed REFLECTIONS
  // is scaling the very signal it is modifying, so the in-phase mode comes out
  // at gain*(1 - symp) at every frequency and cannot grow.  Summed from `arr`
  // instead, the coupling term arrives through a different filter and at the
  // frequencies where the two phases oppose it ADDS -- measured, four strings
  // in unison grew 32 dB.
  //
  // Split from `drive` so several strings can share one bridge: every string's
  // contribution has to be known before any of them is written, or the one
  // written first would be answering a bridge the others had not reached yet.
  // A single string calls the two back to back.
  //
  // `total` is the whole round trip in samples and `beta` where along it the
  // bow sits.  The rest are the string's, as StringLoop takes them.
  read(total, beta, gain, damp, disp, slew) {
    if (total < 2 * MIN) total = 2 * MIN

    let db = total * beta
    if (db < MIN) db = MIN
    else if (total - MIN < db) db = total - MIN

    // Both ends invert, so the two of them leave the round trip in phase
    this.bRefl = -this.bridge.step(db, gain, damp, disp, slew)
    this.nRefl = -this.neck.readAP(total - db, slew)
    this.arr   = this.bridge.out

    return this.bRefl
  }


  // The friction, and the writes.  `force` is the bow's normal force IN UNITS
  // OF THE STRING'S WAVE IMPEDANCE -- the two only ever appear as a ratio, so
  // carrying the impedance separately would be carrying a constant -- and `vc`
  // is the break-away velocity.
  //
  // `taken` is a share of what every string on the bridge is reflecting, and it
  // is SUBTRACTED: the bridge takes energy out of whatever they are doing in
  // common and leaves what they do in opposition alone, which is what makes the
  // junction passive.  See `read` for why it has to be a share of the
  // reflections and not of what arrives.
  drive(bow, force, vc, taken) {
    const bRefl = this.bRefl - taken
    const nRefl = this.nRefl
    const dv    = bow - bRefl - nRefl

    // The friction balanced against the string's impedance, as PASP has it:
    //
    //   R_b(v) v = R_s [v+ - v]    ->    rho = r/(1 + r),  r = R_b/(4 R_s)
    //   R_b = force * mu(|v|) / |v|
    //
    // Cancelling |v| leaves rho = f*mu / (f*mu + 4|v|), and every good property
    // here comes out of that one line.  Sticking is |v| -> 0, and rho -> 1
    // there on its own rather than by being clamped there.  Lifting the bow is
    // force -> 0, and rho -> 0 there, so a released note rings on -- the
    // heuristic table this replaces could not do that at all, because its
    // coefficient at rest was 1 whatever the force was, and a coefficient of 1
    // is a rigid clamp.  And rho < 1 strictly, where the table sat exactly on
    // the passivity boundary.
    //
    // Past the break-away velocity rho falls as 1/v^2, so the injection peaks
    // and then drops away: a bow that is slipping cannot put in more energy by
    // slipping harder, which is what keeps this bounded with no clamp anywhere.
    //
    // The epsilon covers force and |v| both exactly zero -- a bow neither
    // touching the string nor moving.
    const a   = dv < 0 ? -dv : dv
    const fm  = force * mu(a, vc)
    const inj = dv * fm / (fm + 4 * a + 1e-30)

    // The wave passing the bow carries on to the far end and takes the
    // injection with it, which is what applying a velocity at a POINT means
    this.neck.write(bRefl + inj)
    this.bridge.write(nRefl + inj)

    return this.bridge.out
  }
}
