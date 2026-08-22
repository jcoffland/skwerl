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
    const y  = this.read(delay, slew)
    this.lp += (y - this.lp) * damp
    this.write(x + this.lp * fb)

    return y
  }
}
