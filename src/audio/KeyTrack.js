// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Keyboard tracking: scales `signal` by how far the played note's `freq` sits
// from `root`.  A semitone difference *is* a frequency ratio, so nothing leaves
// the frequency domain -- out = signal * (freq / root) ^ amount.  `amount` is
// the tracking exponent: 0 ignores the note, 1 tracks it fully (an octave up
// doubles), negative inverts.  The Sampler pitches a sample the same way.
//
// `freq` is WIRED, like every other input in the app.  It used to fall back to
// the voice record's own note when nothing was patched, which is the one place
// anything read a note it had not been given: it made a filter track without
// a wire, and it made a patch that looks identical sound different depending on
// which pool the component landed in.  Unwired the port rests at 0, and a
// tracker with no note passes its signal through.
import {noteToFreq} from '../engine/note.js'


export default class KeyTrack {
  static get config() {
    return {
      inputs: {
        signal: {type: 'signal', bypass: 'signal'},
        freq:   {type: 'signal', note: 'freq'},
        root:   {type: 'scalar', min: 0, max: 127, step: 1, default: 60,
          format: 'note'},
        amount: {type: 'signal', min: -1, max: 2, default: 1,
          format: 'percent'},
      },
      outputs: {signal: {type: 'signal'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const signal = inputs.signal[vo]
      const freq   = inputs.freq[vo]
      const amount = inputs.amount[vo]
      const out    = outputs.signal[vo]
      const root   = noteToFreq(inputs.root[vo])

      // pow is dear and both operands hold steady while a note sustains
      let lastFreq = NaN, lastAmount = NaN, ratio = 1

      for (let s = 0; s < _BLOCK_; s++) {
        if (freq[s] != lastFreq || amount[s] != lastAmount) {
          lastFreq   = freq[s]
          lastAmount = amount[s]
          // No note -- a voice yet to sound, or an unwired port at rest --
          // tracks nothing
          ratio      = 0 < lastFreq ? Math.pow(lastFreq / root, lastAmount) : 1
        }

        out[s] = signal[s] * ratio
      }
    }
  }
}
