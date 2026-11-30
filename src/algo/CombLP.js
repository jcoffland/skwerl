// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FracDelay from './FracDelay.js'


// Schroeder-Moorer filtered-feedback comb: the loop carries a one-pole low
// pass, so each pass through it is darker than the last.  This is where a
// reverb tank stores its energy; Freeverb runs eight in parallel per channel.
export default class CombLP extends FracDelay {
  reset() {
    super.reset()
    this.lp = 0
  }


  // `damp` is the low-pass coefficient, 1 being no damping at all
  process(x, delay, fb, damp, slew) {
    return this.close(this.read(delay, slew), x, fb, damp)
  }


  // The same comb read through the allpass interpolator, for one whose delay is
  // a PITCH rather than a tank length.  The cubic's loss compounds every pass --
  // at half a sample it costs 27dB off the top tooth at feedback 0.9 -- so a
  // comb tuned to a frequency cannot use it, and a damping control cannot be an
  // exact bypass while it does.  See FracDelay.readAP.  Freeverb's tank keeps
  // the cubic, which is what it has always sounded like.
  tuned(x, delay, fb, damp, slew) {
    return this.close(this.readAP(delay, slew), x, fb, damp)
  }


  // Takes the loop's losses and writes it back.  `y` is what the read found.
  close(y, x, fb, damp) {
    this.lp += (y - this.lp) * damp
    this.write(x + this.lp * fb)

    return y
  }
}
