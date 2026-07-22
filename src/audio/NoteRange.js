// Passes only the voices whose note falls in [lo, hi], muting the rest -- for
// keyboard splits and stream routing.  Stays polyphonic (not a collapse): it
// just zeroes the gate on out-of-range voices so their instrument is silent.
import {NOTE, freqToNote} from '../engine/note.js'

export default class NoteRange {
  static get config() {
    return {
      name:   'Note Range',
      cat:    'note',
      width:  1,
      height: 1,
      inputs: {
        ...Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
        lo: {type: 'scalar', default: 0,   min: 0, max: 127, step: 1},
        hi: {type: 'scalar', default: 127, min: 0, max: 127, step: 1},
      },
      outputs: Object.fromEntries(NOTE.map(m => [m, {type: 'signal'}])),
      ui: [
        {ui: 'group', input: 'note',  ports: NOTE},
        {ui: 'group', output: 'note', ports: NOTE},
        {ui: 'ratio', numer: 'lo', denom: 'hi', format: 'note',
          fontSize: '8pt', l: 0.05, t: 0, w: 1.05},
      ],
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
