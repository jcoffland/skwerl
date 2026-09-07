// Passes only the voices whose note falls in [lo, hi], muting the rest -- for
// keyboard splits and stream routing.  Stays polyphonic (not a collapse): it
// just zeroes the gate on out-of-range voices so their instrument is silent.
import {NOTE, freqToNote} from '../engine/note.js'

export default class NoteRange {
  static get config() {
    // Set on the face, not wired: the ratio element is their only control
    const bound = {type: 'scalar', port: false, min: 0, max: 127, step: 1}

    return {
      inputs: {
        ...Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
        lo: {...bound, default: 0, format: 'note'},
        hi: {...bound, default: 127, format: 'note'},
      },
      outputs: Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),

    }
  }


  process(inputs, outputs, ctx) {
    const lo = Math.round(inputs.lo[0])
    const hi = Math.round(inputs.hi[0])

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        const n    = Math.round(freqToNote(inputs.freq[vo][s]))
        const pass = lo <= n && n <= hi
        for (const m of NOTE)
          outputs[m][vo][s] = (m == 'gate' && !pass) ? 0 : inputs[m][vo][s]
      }
    }
  }
}
