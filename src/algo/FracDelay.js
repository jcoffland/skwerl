// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FastResample   from './FastResample.js'
import {nextPowerOf2} from './util.js'

// The cubic reads floor(delay)-1 through floor(delay)+2 behind the write head,
// so 3 is the shortest delay that cannot reach the slot about to be written.
const MIN = 3


// A delay line read at a fractional, slew-limited position, so the delay time
// can be modulated per sample without stepping.  `read()` then `write()` closes
// a loop of exactly `delay` samples, which is what a comb or an allpass needs.
export default class FracDelay {
  constructor(maxDelay) {
    const size  = nextPowerOf2(maxDelay + 2)
    this.buf    = new Float32Array(size)
    this.resamp = new FastResample(size)
    this.mask   = size - 1
    this.reset()
  }


  reset() {
    this.buf.fill(0)
    this.wr = 0
    this.rd = -1        // Negative until the first read seeds it
    this.ap = 0         // Allpass interpolator state, for readAP
  }


  _slew(delay, slew) {
    if (delay < MIN) delay = MIN
    return this.rd = this.rd < 0 ? delay : this.rd + (delay - this.rd) * slew
  }


  // A read that leaves the slewed head where it is, for a second tap on one
  // line -- an early-reflection pattern off the pre-delay, say
  tap(delay) {
    if (delay < MIN) delay = MIN

    const p = this.wr - delay
    const i = Math.floor(p)

    return this.resamp.cubic(this.buf, (i & this.mask) + (p - i))
  }


  read(delay, slew) {return this.tap(this._slew(delay, slew))}


  // An allpass-interpolated read: unity magnitude at every frequency, where the
  // cubic is a lowpass -- at half a sample it passes nothing at all at Nyquist.
  // Feedforward that loss is inaudible; inside a feedback loop it compounds
  // every pass, into a decay far shorter than the one asked for and a tail that
  // is no longer a straight line on a dB scale.
  readAP(delay, slew) {
    const p = this.wr - this._slew(delay, slew)
    const i = Math.floor(p)

    return this.ap =
      this.resamp.allpass(this.buf, (i & this.mask) + (p - i), this.ap)
  }


  write(x) {
    this.buf[this.wr] = x + 1e-18   // Denormal protection
    this.wr = (this.wr + 1) & this.mask
  }


  // Add into the line `back` samples behind the write head, which is how an
  // excitation applied at a POINT reaches a string: the wave heading for the
  // near end comes back inverted a round trip of that much later.  Only slots
  // the read head has yet to reach may be written, so `back` must stay under
  // the delay in force, and it is whole samples -- where on the string is not
  // something a fraction of a sample says anything about.
  inject(x, back) {
    this.buf[(this.wr - Math.round(back)) & this.mask] += x
  }
}
