// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Routes a single note out of a note bundle, collapsed to one voice -- the
// drum-machine primitive.  Finds the most-recent active voice playing `match`
// and emits it on voice 0; `collapse: true` makes everything downstream mono
// (the triggered instrument + its effects run once, not per voice).
import {NOTE, FREQ, freqToNote, NOTE_MATCH_DELTA} from '../engine/note.js'

export default class NoteGate {
  static get config() {
    return {
      collapse: true,

      inputs: {
        note: {type: 'note'},
        match: {type: 'scalar', default: 60, min: 0, max: 127, step: 1,
          format: 'note'},
      },
      outputs: {note: {type: 'note'}},

    }
  }


  process(inputs, outputs, ctx) {
    const match = Math.round(inputs.match[0])

    for (let s = 0; s < _BLOCK_; s++) {
      // Most-recent active voice playing `match` (retrigger from newer hits)
      let best = -1, bestCount = -Infinity
      for (let vo = 0; vo < ctx.voices.length; vo++) {
        const voice = ctx.voices[vo]
        if (!voice.active || Math.abs(
          freqToNote(inputs.note[vo][FREQ][s]) - match) > NOTE_MATCH_DELTA)
          continue
        const count = voice.count ?? 0
        if (best < 0 || count >= bestCount) {best = vo; bestCount = count}
      }

      for (let l = 0; l < NOTE.length; l++)
        outputs.note[0][l][s] = best < 0 ? 0 : inputs.note[best][l][s]
    }
  }
}
