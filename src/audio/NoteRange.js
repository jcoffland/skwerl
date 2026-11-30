// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Passes only the voices whose note falls in [lo, hi], muting the rest -- for
// keyboard splits and stream routing.  Stays polyphonic (not a collapse): it
// just zeroes the gate on out-of-range voices so their instrument is silent.
import {NOTE, GATE, FREQ, freqToNote} from '../engine/note.js'

export default class NoteRange {
  static get config() {
    // Set on the face, not wired: the ratio element is their only control
    const bound = {type: 'scalar', port: false, min: 0, max: 127, step: 1}

    return {
      inputs: {
        note: {type: 'note'},
        lo: {...bound, default: 0, format: 'note'},
        hi: {...bound, default: 127, format: 'note'},
      },
      outputs: {note: {type: 'note'}},

    }
  }


  process(inputs, outputs, ctx) {
    const lo = Math.round(inputs.lo[0])
    const hi = Math.round(inputs.hi[0])

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const src = inputs.note[vo]
      const dst = outputs.note[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const n    = Math.round(freqToNote(src[FREQ][s]))
        const pass = lo <= n && n <= hi
        for (let l = 0; l < NOTE.length; l++)
          dst[l][s] = (l == GATE && !pass) ? 0 : src[l][s]
      }
    }
  }
}
