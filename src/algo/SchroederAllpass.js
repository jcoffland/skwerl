// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FracDelay from './FracDelay.js'


// A delay-based allpass -- the diffuser that smears an impulse into a burst
// without colouring it.  Distinct from AllpassFilter, which is a first-order
// phase allpass with no delay of its own.
export default class SchroederAllpass extends FracDelay {
  // True Schroeder allpass: flat magnitude, phase only
  process(x, delay, g, slew) {
    const d = this.read(delay, slew)
    const v = x + g * d
    this.write(v)

    return d - g * v
  }


  // Freeverb's variant, whose direct path is fixed at -1 rather than -g.  Not
  // flat -- it tilts the highs up -- but that tilt is part of what Freeverb
  // sounds like, so the tank uses this one.
  freeverb(x, delay, g, slew) {
    const d = this.read(delay, slew)
    this.write(x + d * g)

    return d - x
  }
}
