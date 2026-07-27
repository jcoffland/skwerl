import Formatter from './Formatter.js'
import {UNISON} from '../audio/Wavetable.js'

// The unison knob selects a stack by index, so show the count it stands for
// rather than the index itself.
export default class UnisonFormat extends Formatter {
  _clamp(i) {return Math.max(0, Math.min(UNISON.length - 1, Math.round(i)))}


  format(value) {return String(UNISON[this._clamp(value)])}


  // Typing a count picks the nearest stack
  parse(s) {
    const want = parseInt(s, 10)
    if (isNaN(want)) return 0

    let best = 0
    for (let i = 1; i < UNISON.length; i++)
      if (Math.abs(UNISON[i] - want) < Math.abs(UNISON[best] - want)) best = i

    return best
  }


  valid(s) {return /^\s*\d+\s*$/.test(s)}
}
